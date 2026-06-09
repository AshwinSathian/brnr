import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { AppLogger } from '../common/logger/logger.service';
import { envSchema } from '../config/env.schema';
import { RedisService } from '../redis/redis.service';
import { MatchmakingService } from './matchmaking.service';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET ?? 'x'.repeat(32);
process.env.JWT_REFRESH_SECRET =
  process.env.JWT_REFRESH_SECRET ?? 'y'.repeat(32);
process.env.REDIS_URL = process.env.REDIS_URL ?? 'redis://unused';
process.env.REDIS_KEY_PREFIX = process.env.REDIS_KEY_PREFIX ?? 'brnr:';

type Bucket = { score: number; member: string };

class InMemoryRedisForMM {
  private readonly kv = new Map<string, { value: string; resetAt?: number }>();
  private readonly lists = new Map<string, string[]>();

  private isExpired(key: string): boolean {
    const entry = this.kv.get(key);
    if (!entry) return true;
    if (entry.resetAt == null) return false;
    return Date.now() > entry.resetAt;
  }

  get(key: string): Promise<string | null> {
    if (this.isExpired(key)) {
      this.kv.delete(key);
      return Promise.resolve(null);
    }
    return Promise.resolve(this.kv.get(key)?.value ?? null);
  }

  set(key: string, value: string, options?: { ex?: number }): Promise<void> {
    const resetAt =
      options?.ex != null ? Date.now() + options.ex * 1000 : undefined;
    this.kv.set(key, { value, resetAt });
    return Promise.resolve();
  }

  del(key: string): Promise<number> {
    const had = this.kv.has(key);
    this.kv.delete(key);
    return Promise.resolve(had ? 1 : 0);
  }

  getDel(key: string): Promise<string | null> {
    if (this.isExpired(key)) {
      this.kv.delete(key);
      return Promise.resolve(null);
    }
    const value = this.kv.get(key)?.value ?? null;
    this.kv.delete(key);
    return Promise.resolve(value);
  }

  rPush(key: string, value: string): Promise<number> {
    const list = this.lists.get(key) ?? [];
    list.push(value);
    this.lists.set(key, list);
    return Promise.resolve(list.length);
  }

  lPop(key: string): Promise<string | null> {
    const list = this.lists.get(key);
    if (!list || list.length === 0) return Promise.resolve(null);
    const item = list.shift()!;
    if (list.length === 0) this.lists.delete(key);
    return Promise.resolve(item);
  }

  lRem(key: string, _count: number, value: string): Promise<number> {
    const list = this.lists.get(key) ?? [];
    const before = list.length;
    const filtered = list.filter((v) => v !== value);
    if (filtered.length === 0) {
      this.lists.delete(key);
    } else {
      this.lists.set(key, filtered);
    }
    return Promise.resolve(before - filtered.length);
  }

  lLen(key: string): Promise<number> {
    return Promise.resolve(this.lists.get(key)?.length ?? 0);
  }

  /**
   * Naive Lua evaluator: runs the Lua script logic in JS for testing.
   * Only covers the TRY_MATCH_LUA semantics we care about.
   */
  async eval(
    _script: string,
    _keys: string[],
    args: string[],
  ): Promise<unknown> {
    const prefix = args[0];
    const incomingId = args[1];
    const entryTtlSec = Number(args[2]);

    const queueKey = `${prefix}randchat:queue`;
    const incomingQueuedKey = `${prefix}randchat:queued:${incomingId}`;

    const alreadyQueued = await this.get(incomingQueuedKey);
    if (alreadyQueued !== null) return 'ALREADY_IN_QUEUE';

    const candidateId = await this.lPop(queueKey);

    if (!candidateId || candidateId === incomingId) {
      await this.rPush(queueKey, incomingId);
      await this.set(incomingQueuedKey, '1', { ex: entryTtlSec });
      return 'QUEUED';
    }

    await this.del(`${prefix}randchat:queued:${candidateId}`);
    return candidateId;
  }
}

describe('MatchmakingService', () => {
  let service: MatchmakingService;
  let redis: InMemoryRedisForMM;

  beforeEach(async () => {
    process.env.REDIS_KEY_PREFIX = 'brnr:';

    const mod = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: false,
          validate: (raw) => envSchema.parse(raw),
        }),
      ],
      providers: [
        AppLogger,
        MatchmakingService,
        { provide: RedisService, useClass: InMemoryRedisForMM },
      ],
    }).compile();

    service = mod.get(MatchmakingService);
    redis = mod.get<InMemoryRedisForMM>(RedisService);
  });

  describe('tryMatchOrEnqueue', () => {
    it('enqueues the first user when queue is empty', async () => {
      const result = await service.tryMatchOrEnqueue('user-a');
      expect(result.status).toBe('queued');
    });

    it('matches two different users', async () => {
      await service.tryMatchOrEnqueue('user-a'); // enqueues
      const result = await service.tryMatchOrEnqueue('user-b');
      expect(result.status).toBe('matched');
      if (result.status === 'matched') {
        expect(result.matchedUserId).toBe('user-a');
      }
    });

    it('returns ALREADY_IN_QUEUE for a user who rejoins', async () => {
      await service.tryMatchOrEnqueue('user-a');
      const result = await service.tryMatchOrEnqueue('user-a');
      expect(result.status).toBe('already_in_queue');
    });

    it('does not self-match when same user is only entry', async () => {
      await service.tryMatchOrEnqueue('user-a');
      // Remove user-a's queued flag to simulate TTL expiry, but keep them in list
      await redis.del('brnr:randchat:queued:user-a');
      // Now user-a tries to join again — should re-enqueue
      const result = await service.tryMatchOrEnqueue('user-a');
      expect(result.status).toBe('queued');
    });

    it('handles FIFO ordering — first waiter matched first', async () => {
      // user-a waits, user-b waits, user-c arrives and picks the first waiter
      await service.tryMatchOrEnqueue('user-a'); // queued
      // Simulate user-b bypassing the queue (manually set queued flag without going through service)
      // Instead test simpler: a third user after two waiters picks user-a first
      await service.leaveQueue('user-a'); // clean up
      await redis.rPush('brnr:randchat:queue', 'user-a');
      await redis.rPush('brnr:randchat:queue', 'user-b');
      await redis.set('brnr:randchat:queued:user-a', '1');
      await redis.set('brnr:randchat:queued:user-b', '1');

      const result = await service.tryMatchOrEnqueue('user-c');
      expect(result.status).toBe('matched');
      if (result.status === 'matched') {
        expect(result.matchedUserId).toBe('user-a'); // FIFO
      }
    });
  });

  describe('leaveQueue', () => {
    it('removes user from queue and clears queued flag', async () => {
      await service.tryMatchOrEnqueue('user-a');
      await service.leaveQueue('user-a');
      // After leaving, user-a should be able to re-join (not ALREADY_IN_QUEUE)
      const result = await service.tryMatchOrEnqueue('user-a');
      expect(result.status).toBe('queued');
    });

    it('is a no-op for a user not in queue', async () => {
      await expect(service.leaveQueue('not-queued')).resolves.not.toThrow();
    });
  });

  describe('isAvailable', () => {
    it('returns false when no availability key set', async () => {
      expect(await service.isAvailable('user-a')).toBe(false);
    });

    it('returns true when availability key is set', async () => {
      await redis.set('brnr:randchat:avail:user-a', '1');
      expect(await service.isAvailable('user-a')).toBe(true);
    });

    it('returns false after key is deleted', async () => {
      await redis.set('brnr:randchat:avail:user-a', '1');
      await redis.del('brnr:randchat:avail:user-a');
      expect(await service.isAvailable('user-a')).toBe(false);
    });
  });

  describe('pending match', () => {
    it('stores and consumes a pending match', async () => {
      await service.setPendingMatch('user-a', {
        chatId: 'abcdefabcdef',
        participantId: 'participant-id-123',
        role: 'initiator',
      });

      const result = await service.consumePendingMatch('user-a');
      expect(result).toMatchObject({
        chatId: 'abcdefabcdef',
        participantId: 'participant-id-123',
        role: 'initiator',
      });
    });

    it('returns null when no pending match', async () => {
      const result = await service.consumePendingMatch('no-pending-user');
      expect(result).toBeNull();
    });

    it('consumes exactly once (idempotent delete)', async () => {
      await service.setPendingMatch('user-a', {
        chatId: 'abcdefabcdef',
        participantId: 'participant-id-123',
        role: 'joiner',
      });
      await service.consumePendingMatch('user-a'); // first consume
      const second = await service.consumePendingMatch('user-a');
      expect(second).toBeNull();
    });
  });

  describe('generateChatId', () => {
    it('returns a 12-char lowercase hex string', () => {
      const id = service.generateChatId();
      expect(id).toMatch(/^[a-f0-9]{12}$/);
    });

    it('returns unique values on repeated calls', () => {
      const ids = new Set(
        Array.from({ length: 100 }, () => service.generateChatId()),
      );
      expect(ids.size).toBe(100);
    });
  });

  describe('generateParticipantId', () => {
    it('returns a 32-char hex string satisfying PARTICIPANT_ID_REGEX', () => {
      const id = service.generateParticipantId();
      expect(id).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
      expect(id).toHaveLength(32);
    });
  });
});
