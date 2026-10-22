import type { MessageEnvelope } from '@brnr/contracts';
import {
  DELETE_TOKEN_HASH_ALGO,
  MESSAGE_TTL_SEC,
  MessageBodyType,
  REDIS_PREFIX,
  getLenBucket,
} from '@brnr/contracts';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { createHash } from 'node:crypto';
import { AppLogger } from '../common/logger/logger.service';
import { envSchema } from '../config/env.schema';
import { RedisService } from '../redis/redis.service';
import { ChatRecordRepo } from './chat-record.repo';
import {
  ChatFrozenError,
  ChatWipedError,
  DeleteCapabilityInvalidError,
  DeleteCapabilityMissingError,
  MessageStoreService,
} from './message-store.service';
import {
  chatMsgsIndexKey,
  chatRecordKey,
  chatTombstoneKey,
  msgKey,
} from './redis-keys';

class InMemoryRedisService {
  public readonly calls: Array<{ op: string; args: unknown[] }> = [];
  private readonly kv = new Map<string, string>();
  private readonly ttlSec = new Map<string, number>();
  private readonly zsets = new Map<
    string,
    Array<{ score: number; member: string }>
  >();

  setJsonEx(key: string, ttlSec: number, value: unknown): Promise<void> {
    this.calls.push({ op: 'set', args: [key, ttlSec] });
    this.kv.set(key, JSON.stringify(value));
    this.ttlSec.set(key, ttlSec);

    return Promise.resolve();
  }

  getJson<T>(key: string): Promise<T | null> {
    const v = this.kv.get(key);
    return Promise.resolve(v ? (JSON.parse(v) as T) : null);
  }

  set(key: string, value: string, opts?: { ex?: number }): Promise<void> {
    this.calls.push({ op: 'set', args: [key, opts?.ex] });
    this.kv.set(key, value);
    if (opts?.ex != null) this.ttlSec.set(key, opts.ex);
    return Promise.resolve();
  }

  get(key: string): Promise<string | null> {
    return Promise.resolve(this.kv.get(key) ?? null);
  }

  del(key: string): Promise<number> {
    this.calls.push({ op: 'del', args: [key] });
    const existed = this.kv.delete(key);
    this.ttlSec.delete(key);
    this.zsets.delete(key);
    return Promise.resolve(existed ? 1 : 0);
  }

  zAdd(key: string, score: number, member: string): Promise<void> {
    this.calls.push({ op: 'zadd', args: [key, score, member] });
    const list = this.zsets.get(key) ?? [];
    list.push({ score, member });
    list.sort((a, b) => a.score - b.score);
    this.zsets.set(key, list);

    return Promise.resolve();
  }

  zRangeByScore(
    key: string,
    min: number,
    max: number,
    limit: number,
  ): Promise<string[]> {
    const list = this.zsets.get(key) ?? [];
    return Promise.resolve(
      list
        .filter((x) => x.score >= min && x.score <= max)
        .slice(0, limit)
        .map((x) => x.member),
    );
  }

  zRange(key: string, start: number, stop: number): Promise<string[]> {
    const list = this.zsets.get(key) ?? [];
    const normalizeIndex = (idx: number): number => {
      if (idx < 0) return Math.max(0, list.length + idx);
      return idx;
    };
    const startIdx = normalizeIndex(start);
    const stopIdx = normalizeIndex(stop);
    if (startIdx > stopIdx) return Promise.resolve([]);
    return Promise.resolve(
      list.slice(startIdx, stopIdx + 1).map((x) => x.member),
    );
  }

  zRem(key: string, member: string): Promise<void> {
    const list = this.zsets.get(key);
    if (list) {
      const filtered = list.filter((x) => x.member !== member);
      if (filtered.length === 0) {
        this.zsets.delete(key);
      } else {
        this.zsets.set(key, filtered);
      }
    }
    return Promise.resolve();
  }

  expire(key: string, ttlSec: number): Promise<void> {
    this.calls.push({ op: 'expire', args: [key, ttlSec] });
    this.ttlSec.set(key, ttlSec);

    return Promise.resolve();
  }

  ttl(key: string): Promise<number> {
    return Promise.resolve(this.ttlSec.get(key) ?? -2);
  }

  get raw() {
    return {
      multi: () => {
        const commands: Array<() => Promise<unknown>> = [];
        const multiObj = {
          del: (key: string) => {
            commands.push(() => this.del(key));
            return multiObj;
          },
          set: (key: string, value: string, opts?: { EX?: number }) => {
            const ttl = opts?.EX ?? MESSAGE_TTL_SEC;
            commands.push(() => this.setJsonEx(key, ttl, JSON.parse(value)));
            return multiObj;
          },
          exec: () => Promise.all(commands.map((fn) => fn())),
        };
        return multiObj;
      },
    };
  }
}

// Baseline required env vars (JWT secrets, REDIS_URL, REPORT_BUNDLE_ENCRYPTION_KEY)
// are set by test/env-setup.ts (jest `setupFiles`), which runs before this file.

function hashDeleteToken(token: string): string {
  return createHash(DELETE_TOKEN_HASH_ALGO).update(token, 'utf8').digest('hex');
}

describe('MessageStoreService (Epic 2 storage primitives)', () => {
  let store: MessageStoreService;
  let redis: InMemoryRedisService;

  beforeEach(async () => {
    process.env.REDIS_URL = 'redis://localhost:6379';
    process.env.REDIS_KEY_PREFIX = REDIS_PREFIX;

    const mod = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          validate: (raw) => envSchema.parse(raw),
        }),
      ],
      providers: [
        MessageStoreService,
        ChatRecordRepo,
        AppLogger,
        { provide: RedisService, useClass: InMemoryRedisService },
      ],
    }).compile();

    store = mod.get(MessageStoreService);
    redis = mod.get(RedisService);
  });

  it('putMessage sets strict TTL (EX=24h) and writes index', async () => {
    const env: MessageEnvelope = {
      messageId: 'm1',
      chatId: 'c1',
      senderDeviceId: 'd1',
      createdAt: new Date('2026-01-01T00:00:00.000Z').toISOString(),
      ttlSec: 1, // should be overridden to strict contracts default
      bodyType: MessageBodyType.Plaintext,
      body: 'a',
    };

    await store.putMessage(env);

    const prefix = REDIS_PREFIX;
    const kMsg = msgKey(prefix, env.chatId, env.messageId);
    const kIdx = chatMsgsIndexKey(prefix, env.chatId);

    expect(redis.calls.some((c) => c.op === 'set' && c.args[0] === kMsg)).toBe(
      true,
    );
    expect(
      redis.calls.some((c) => c.op === 'expire' && c.args[0] === kIdx),
    ).toBe(true);

    // TTL should be strict 24h, not the input ttlSec.
    expect(await redis.ttl(kMsg)).toBe(MESSAGE_TTL_SEC);

    const stored = await store.getMessage(env.chatId, env.messageId);
    expect(stored?.ttlSec).toBe(MESSAGE_TTL_SEC);
    expect(stored?.body).toBe('a');
    expect(stored?.bodyType).toBe(MessageBodyType.Plaintext);
  });

  it('preserves bucketed plaintext length metadata', async () => {
    const env: MessageEnvelope = {
      messageId: 'm-bucket',
      chatId: 'c1',
      senderDeviceId: 'd1',
      createdAt: new Date('2026-01-01T00:00:00.000Z').toISOString(),
      ttlSec: MESSAGE_TTL_SEC,
      bodyType: MessageBodyType.E2EE,
      body: 'ciphertext',
      plaintextLenBucket: getLenBucket(123),
    };

    await store.putMessage(env);

    const stored = await store.getMessage(env.chatId, env.messageId);
    expect(stored?.plaintextLenBucket).toBe(getLenBucket(123));
  });

  it('deleteMessage deletes message key and emits tombstone', async () => {
    const env: MessageEnvelope = {
      messageId: 'm2',
      chatId: 'c2',
      senderDeviceId: 'd2',
      createdAt: new Date().toISOString(),
      ttlSec: MESSAGE_TTL_SEC,
      bodyType: MessageBodyType.Plaintext,
      body: 'b',
    };

    await store.putMessage(env);

    // Must delete from the sender device.
    const tomb = await store.deleteMessage(env.chatId, env.messageId, {
      requesterDeviceId: env.senderDeviceId,
    });

    const prefix = REDIS_PREFIX;
    const kMsg = msgKey(prefix, env.chatId, env.messageId);
    const kTomb = chatTombstoneKey(prefix, env.chatId);

    const shouldBeGone = await redis.getJson<MessageEnvelope>(kMsg);
    expect(shouldBeGone).toBeNull();

    const tombMembers = await redis.zRangeByScore(
      kTomb,
      0,
      Number.POSITIVE_INFINITY,
      50,
    );
    expect(tombMembers.length).toBe(1);
    expect(JSON.parse(tombMembers[0])).toMatchObject({
      chatId: env.chatId,
      messageId: env.messageId,
      requesterDeviceId: env.senderDeviceId,
    });

    expect(tomb).toMatchObject({
      chatId: env.chatId,
      messageId: env.messageId,
      requesterDeviceId: env.senderDeviceId,
    });
  });

  it('sync returns both live messages and tombstones (basic)', async () => {
    const base = new Date('2026-01-01T00:00:00.000Z');
    const m1: MessageEnvelope = {
      messageId: 'm1',
      chatId: 'c3',
      senderDeviceId: 'd1',
      createdAt: new Date(base.getTime() + 1).toISOString(),
      ttlSec: MESSAGE_TTL_SEC,
      bodyType: MessageBodyType.Plaintext,
      body: '1',
    };
    const m2: MessageEnvelope = {
      messageId: 'm2',
      chatId: 'c3',
      senderDeviceId: 'd1',
      createdAt: new Date(base.getTime() + 2).toISOString(),
      ttlSec: MESSAGE_TTL_SEC,
      bodyType: MessageBodyType.Plaintext,
      body: '2',
    };

    await store.putMessage(m1);
    await store.putMessage(m2);

    // Must delete from the sender device (d1), otherwise forbidden.
    await store.deleteMessage('c3', 'm1', { requesterDeviceId: 'd1' });

    const res = await store.sync('c3', base.toISOString(), 50);

    expect(res.messages.map((m) => m.messageId).sort()).toEqual(['m2']);
    expect(res.messages[0]?.body).toBe('2');
    expect(res.messages[0]?.bodyType).toBe(MessageBodyType.Plaintext);
    expect(res.tombstones.length).toBe(1);
    expect(res.tombstones[0]).toMatchObject({ chatId: 'c3', messageId: 'm1' });
  });

  it('panicWipe removes messages and marks chat as wiped', async () => {
    const chatId = 'wipe-chat';
    const env: MessageEnvelope = {
      messageId: 'mw',
      chatId,
      senderDeviceId: 'd-wipe',
      createdAt: new Date().toISOString(),
      ttlSec: MESSAGE_TTL_SEC,
      bodyType: MessageBodyType.Plaintext,
      body: 'wipe',
    };

    await store.putMessage(env);
    await store.panicWipe(chatId);

    const prefix = REDIS_PREFIX;
    const kIdx = chatMsgsIndexKey(prefix, chatId);
    const kTomb = chatTombstoneKey(prefix, chatId);
    const kRecord = chatRecordKey(prefix, chatId);

    const wipedMsg = await store.getMessage(chatId, env.messageId);
    expect(wipedMsg).toBeNull();
    expect(await redis.zRange(kIdx, 0, -1)).toEqual([]);
    expect(
      await redis.zRangeByScore(kTomb, 0, Number.POSITIVE_INFINITY, 50),
    ).toEqual([]);
    expect(await redis.ttl(kRecord)).toBe(MESSAGE_TTL_SEC);
    expect(await store.isChatWiped(chatId)).toBe(true);
  });

  it('ensureChatNotWiped throws after panic wipe', async () => {
    const chatId = 'panic-chat';
    await store.panicWipe(chatId);

    await expect(store.ensureChatNotWiped(chatId)).rejects.toBeInstanceOf(
      ChatWipedError,
    );
  });

  it('delete with valid capability token succeeds', async () => {
    const deleteToken = 'capability-token-v1';
    const env: MessageEnvelope = {
      messageId: 'm-cap-ok',
      chatId: 'c-cap',
      senderDeviceId: 'd-cap',
      createdAt: new Date().toISOString(),
      ttlSec: MESSAGE_TTL_SEC,
      bodyType: MessageBodyType.Plaintext,
      body: 'hi',
    };

    const deleteTokenHash = hashDeleteToken(deleteToken);
    await store.putMessage(env, { deleteTokenHash });

    const rawStored = await redis.getJson<Record<string, unknown>>(
      msgKey(REDIS_PREFIX, env.chatId, env.messageId),
    );
    expect(rawStored?.deleteTokenHash).toBe(deleteTokenHash);
    expect(rawStored?.deleteToken).toBeUndefined();

    const tomb = await store.deleteMessage(env.chatId, env.messageId, {
      deleteToken,
      requesterDeviceId: 'different-device',
    });
    expect(tomb.messageId).toBe(env.messageId);
    expect(await store.getMessage(env.chatId, env.messageId)).toBeNull();
  });

  it('delete with wrong capability token fails', async () => {
    const env: MessageEnvelope = {
      messageId: 'm-cap-bad',
      chatId: 'c-cap',
      senderDeviceId: 'd-cap',
      createdAt: new Date().toISOString(),
      ttlSec: MESSAGE_TTL_SEC,
      bodyType: MessageBodyType.Plaintext,
      body: 'hi',
    };

    await store.putMessage(env, {
      deleteTokenHash: hashDeleteToken('right-token'),
    });

    await expect(
      store.deleteMessage(env.chatId, env.messageId, {
        deleteToken: 'wrong-token',
        requesterDeviceId: env.senderDeviceId,
      }),
    ).rejects.toBeInstanceOf(DeleteCapabilityInvalidError);
  });

  it('delete with token but no stored hash fails as capability missing', async () => {
    const env: MessageEnvelope = {
      messageId: 'm-cap-missing',
      chatId: 'c-cap',
      senderDeviceId: 'd-cap',
      createdAt: new Date().toISOString(),
      ttlSec: MESSAGE_TTL_SEC,
      bodyType: MessageBodyType.Plaintext,
      body: 'hi',
    };

    await store.putMessage(env);

    await expect(
      store.deleteMessage(env.chatId, env.messageId, {
        deleteToken: 'token-present',
        requesterDeviceId: env.senderDeviceId,
      }),
    ).rejects.toBeInstanceOf(DeleteCapabilityMissingError);
  });

  it('legacy delete path still works without capability token', async () => {
    const env: MessageEnvelope = {
      messageId: 'm-legacy',
      chatId: 'c-legacy',
      senderDeviceId: 'd-legacy',
      createdAt: new Date().toISOString(),
      ttlSec: MESSAGE_TTL_SEC,
      bodyType: MessageBodyType.Plaintext,
      body: 'legacy',
    };

    await store.putMessage(env);

    await expect(
      store.deleteMessage(env.chatId, env.messageId, {
        requesterDeviceId: 'not-sender',
      }),
    ).rejects.toThrow();

    await expect(
      store.deleteMessage(env.chatId, env.messageId, {
        requesterDeviceId: env.senderDeviceId,
      }),
    ).resolves.toMatchObject({ messageId: env.messageId });
  });

  it('reports the timer chosen at creation, and 24h when none was set', async () => {
    for (const ttl of ['1h', '4h', '24h', 'session'] as const) {
      await store.setChatTtl(`c-ttl-${ttl}`, ttl);
      await expect(store.getChatTtlOption(`c-ttl-${ttl}`)).resolves.toBe(ttl);
    }
    await expect(store.getChatTtlOption('c-ttl-none')).resolves.toBe('24h');
  });

  describe('freezeChat / block', () => {
    it('is not frozen by default', async () => {
      await expect(store.isChatFrozen('c-fresh')).resolves.toBe(false);
      await expect(
        store.ensureChatNotFrozen('c-fresh'),
      ).resolves.toBeUndefined();
    });

    it('freezeChat marks the chat frozen and putMessage then rejects with ChatFrozenError', async () => {
      const chatId = 'c-block';
      await store.setChatTtl(chatId, '1h');

      await store.freezeChat(chatId);

      await expect(store.isChatFrozen(chatId)).resolves.toBe(true);
      await expect(store.ensureChatNotFrozen(chatId)).rejects.toThrow(
        ChatFrozenError,
      );

      const env: MessageEnvelope = {
        messageId: 'm-frozen',
        chatId,
        senderDeviceId: 'd1',
        createdAt: new Date().toISOString(),
        ttlSec: 0,
        bodyType: MessageBodyType.Plaintext,
        body: 'blocked',
      };

      await expect(store.putMessage(env)).rejects.toThrow(ChatFrozenError);
    });

    it('freezeChat falls back to MESSAGE_TTL_SEC when no chat record exists yet', async () => {
      const chatId = 'c-block-no-ttl';

      await store.freezeChat(chatId);

      expect(
        redis.calls.some(
          (c) =>
            c.op === 'set' &&
            typeof c.args[0] === 'string' &&
            c.args[0].endsWith(`${chatId}:record`) &&
            c.args[1] === MESSAGE_TTL_SEC,
        ),
      ).toBe(true);
    });
  });
});
