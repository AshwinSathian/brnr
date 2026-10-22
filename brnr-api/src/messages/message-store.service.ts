import type {
  ChatTtlOption,
  DeleteEnvelope,
  MessageEnvelope,
} from '@brnr/contracts';
import {
  CHAT_TTL_SEC,
  DELETE_TOKEN_HASH_ALGO,
  MESSAGE_TTL_SEC,
  REDIS_PREFIX,
} from '@brnr/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'node:crypto';
import { AppLogger } from '../common/logger/logger.service';
import type { Env } from '../config/env.schema';
import { RedisService } from '../redis/redis.service';
import { ChatRecordRepo } from './chat-record.repo';
import { chatMsgsIndexKey, chatTombstoneKey, msgKey } from './redis-keys';

type SyncResult = Readonly<{
  messages: MessageEnvelope[];
  tombstones: DeleteEnvelope[];
}>;

type StoredMessageRecord = Readonly<{
  envelope: MessageEnvelope;
  deleteTokenHash?: string;
}>;

export class ChatWipedError extends Error {
  public readonly code = 'CHAT_WIPED' as const;
  public readonly chatId: string;

  constructor(chatId: string) {
    super('Chat has been wiped');
    this.name = 'ChatWipedError';
    this.message = 'Chat has been wiped';
    this.chatId = chatId;
  }
}

export class DeleteForbiddenError extends Error {
  public readonly code = 'FORBIDDEN' as const;
  public readonly chatId: string;
  public readonly messageId: string;

  constructor(chatId: string, messageId: string) {
    super('Delete forbidden');
    this.name = 'DeleteForbiddenError';
    this.message = 'Delete forbidden';
    this.chatId = chatId;
    this.messageId = messageId;
  }
}

export class DeleteCapabilityMissingError extends Error {
  public readonly code = 'DELETE_CAPABILITY_MISSING' as const;
  public readonly chatId: string;
  public readonly messageId: string;

  constructor(chatId: string, messageId: string) {
    super('Delete capability missing');
    this.name = 'DeleteCapabilityMissingError';
    this.message = 'Delete capability missing';
    this.chatId = chatId;
    this.messageId = messageId;
  }
}

export class ChatFrozenError extends Error {
  public readonly code = 'CHAT_FROZEN' as const;
  public readonly chatId: string;

  constructor(chatId: string) {
    super('Chat has been blocked');
    this.name = 'ChatFrozenError';
    this.message = 'Chat has been blocked';
    this.chatId = chatId;
  }
}

export class DeleteCapabilityInvalidError extends Error {
  public readonly code = 'DELETE_CAPABILITY_INVALID' as const;
  public readonly chatId: string;
  public readonly messageId: string;

  constructor(chatId: string, messageId: string) {
    super('Delete capability invalid');
    this.name = 'DeleteCapabilityInvalidError';
    this.message = 'Delete capability invalid';
    this.chatId = chatId;
    this.messageId = messageId;
  }
}

/**
 * Storage design (v1-minimal):
 * - Message payload: brnr:msg:{chatId}:{messageId} => { envelope, deleteTokenHash? } JSON with strict EX=24h
 * - Chat message index: brnr:chat:{chatId}:msgs => ZSET(messageId as member, createdAt_ms as score)
 * - Tombstones: brnr:chat:{chatId}:tomb => ZSET(DeleteEnvelope JSON as member, deletedAt_ms as score)
 *
 * Justification for ZSET:
 * - Keeps "since" viable without rework: range-by-score using timestamps.
 * - Still minimal primitives, no DB, no cron. (Redis auto-expiry for message keys.)
 */
@Injectable()
export class MessageStoreService {
  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
    private readonly logger: AppLogger,
    private readonly chatRecord: ChatRecordRepo,
  ) {}

  private keyPrefix(): string {
    // Default to contracts prefix; allow env override.
    return this.config.get('REDIS_KEY_PREFIX', { infer: true }) ?? REDIS_PREFIX;
  }

  private hashDeleteToken(token: string): string {
    return createHash(DELETE_TOKEN_HASH_ALGO)
      .update(token, 'utf8')
      .digest('hex');
  }

  async setChatTtl(chatId: string, ttl: ChatTtlOption): Promise<void> {
    const value = ttl === 'session' ? 'session' : String(CHAT_TTL_SEC[ttl]);
    await this.chatRecord.setTtlOption(chatId, value);
  }

  async getChatTtlSec(chatId: string): Promise<number> {
    const record = await this.chatRecord.get(chatId);
    const raw = record?.ttlOption;
    if (!raw || raw === 'session') return MESSAGE_TTL_SEC;
    const parsed = parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : MESSAGE_TTL_SEC;
  }

  /** The chat's timer option, as shown to clients. Chats without one burn at 24 h. */
  async getChatTtlOption(chatId: string): Promise<ChatTtlOption> {
    const raw = (await this.chatRecord.get(chatId))?.ttlOption;
    if (raw === 'session') return 'session';
    const sec = Number(raw);
    const match = (
      Object.entries(CHAT_TTL_SEC) as Array<[ChatTtlOption, number]>
    ).find(([, s]) => s === sec);
    return match?.[0] ?? '24h';
  }

  async isChatSessionTtl(chatId: string): Promise<boolean> {
    const record = await this.chatRecord.get(chatId);
    return record?.ttlOption === 'session';
  }

  async sessionExpire(chatId: string): Promise<void> {
    const prefix = this.keyPrefix();
    const kIdx = chatMsgsIndexKey(prefix, chatId);
    const messageIds = await this.redis.zRange(kIdx, 0, -1);
    const multi = this.redis.raw.multi();
    for (const messageId of messageIds) {
      multi.del(msgKey(prefix, chatId, messageId));
    }
    multi.del(kIdx);
    await multi.exec();
    this.logger.log('redis session_expire', {
      chatId,
      messageCount: messageIds.length,
    });
  }

  hashEquals(storedHash: string, token: string): boolean {
    try {
      const expectedHash = this.hashDeleteToken(token);
      const expectedBuffer = Buffer.from(expectedHash, 'hex');
      const storedBuffer = Buffer.from(storedHash, 'hex');
      if (expectedBuffer.length === 0 || storedBuffer.length === 0) {
        return false;
      }
      if (expectedBuffer.length !== storedBuffer.length) {
        return false;
      }
      return timingSafeEqual(storedBuffer, expectedBuffer);
    } catch {
      return false;
    }
  }

  private async getStoredMessage(
    chatId: string,
    messageId: string,
  ): Promise<StoredMessageRecord | null> {
    const prefix = this.keyPrefix();
    const kMsg = msgKey(prefix, chatId, messageId);
    const raw = await this.redis.getJson<StoredMessageRecord | MessageEnvelope>(
      kMsg,
    );
    if (!raw) return null;
    if ('envelope' in raw && typeof raw.envelope === 'object') {
      return raw;
    }
    return { envelope: raw as MessageEnvelope };
  }

  async putMessage(
    envelope: MessageEnvelope,
    opts?: Readonly<{ deleteTokenHash?: string }>,
  ): Promise<{ ttlSec: number }> {
    await this.ensureChatNotWiped(envelope.chatId);
    await this.ensureChatNotFrozen(envelope.chatId);

    const ttlSec = await this.getChatTtlSec(envelope.chatId);

    const normalized: MessageEnvelope = {
      ...envelope,
      ttlSec,
    };

    const prefix = this.keyPrefix();
    const kMsg = msgKey(prefix, envelope.chatId, envelope.messageId);
    const kIdx = chatMsgsIndexKey(prefix, envelope.chatId);

    const createdAtMs = Date.parse(envelope.createdAt);
    const score = Number.isFinite(createdAtMs) ? createdAtMs : Date.now();

    // Never log ciphertext bundle. Metadata only.
    this.logger.debug('redis putMessage', {
      chatId: envelope.chatId,
      messageId: envelope.messageId,
      senderDeviceId: envelope.senderDeviceId,
      ttlSec,
      hasDeleteTokenHash: Boolean(opts?.deleteTokenHash),
    });

    const storedRecord: StoredMessageRecord = {
      envelope: normalized,
      deleteTokenHash: opts?.deleteTokenHash,
    };

    await this.redis.setJsonEx(kMsg, ttlSec, storedRecord);
    await this.redis.zAdd(kIdx, score, envelope.messageId);

    // Keep indexes bounded by TTL window; reset on write.
    await this.redis.expire(kIdx, ttlSec);

    return { ttlSec };
  }

  async getMessage(
    chatId: string,
    messageId: string,
  ): Promise<MessageEnvelope | null> {
    const stored = await this.getStoredMessage(chatId, messageId);
    return stored?.envelope ?? null;
  }

  async isChatWiped(chatId: string): Promise<boolean> {
    const record = await this.chatRecord.get(chatId);
    return record?.wiped === true;
  }

  async ensureChatNotWiped(chatId: string): Promise<void> {
    if (await this.isChatWiped(chatId)) {
      throw new ChatWipedError(chatId);
    }
  }

  async isChatFrozen(chatId: string): Promise<boolean> {
    const record = await this.chatRecord.get(chatId);
    return record?.frozen === true;
  }

  async ensureChatNotFrozen(chatId: string): Promise<void> {
    if (await this.isChatFrozen(chatId)) {
      throw new ChatFrozenError(chatId);
    }
  }

  /**
   * Freezes a chat's rendezvous so it can never be rejoined, for the
   * remainder of the chat's own lifetime — no separate "unblock" ever
   * needed, since the freeze expires exactly when the chat itself would
   * have. TTL is read off the chat record's own remaining Redis TTL rather
   * than a fixed new duration; if the record is missing (chat abandoned
   * pre-hello) or already expired, fall back to the standard message TTL so
   * the freeze still has a bounded, sane lifetime instead of living forever.
   */
  async freezeChat(chatId: string): Promise<void> {
    await this.chatRecord.markFrozen(chatId);
    this.logger.log('redis chat_frozen', { chatId });
  }

  /**
   * Message/index/tombstone deletion is still one atomic multi/exec; marking
   * the chat record wiped happens as a separate read-modify-write
   * immediately after (ChatRecordRepo owns that key, not this multi). A
   * message read landing in the narrow gap between the two would see zero
   * messages and wiped:false rather than wiped:true — still never exposes
   * stale content, just a momentarily stale wiped flag.
   */
  async panicWipe(chatId: string): Promise<void> {
    const prefix = this.keyPrefix();
    const kIdx = chatMsgsIndexKey(prefix, chatId);
    const kTomb = chatTombstoneKey(prefix, chatId);

    const messageIds = await this.redis.zRange(kIdx, 0, -1);
    const wipedAt = new Date().toISOString();
    const multi = this.redis.raw.multi();

    for (const messageId of messageIds) {
      const kMsg = msgKey(prefix, chatId, messageId);
      multi.del(kMsg);
    }

    multi.del(kIdx);
    multi.del(kTomb);

    await multi.exec();
    await this.chatRecord.markWiped(chatId, wipedAt);

    this.logger.log('redis panic_wipe', {
      chatId,
      messageCount: messageIds.length,
    });
  }

  async deleteMessage(
    chatId: string,
    messageId: string,
    auth: Readonly<{ deleteToken?: string; requesterDeviceId?: string }>,
  ): Promise<DeleteEnvelope> {
    await this.ensureChatNotWiped(chatId);

    // If the payload has already expired, we treat it as non-deletable (it's gone anyway).
    const stored = await this.getStoredMessage(chatId, messageId);
    if (!stored) {
      throw new DeleteForbiddenError(chatId, messageId);
    }

    const msg = stored.envelope;
    if (auth.deleteToken) {
      if (!stored.deleteTokenHash) {
        throw new DeleteCapabilityMissingError(chatId, messageId);
      }
      if (!this.hashEquals(stored.deleteTokenHash, auth.deleteToken)) {
        throw new DeleteCapabilityInvalidError(chatId, messageId);
      }
    } else if (
      !auth.requesterDeviceId ||
      msg.senderDeviceId !== auth.requesterDeviceId
    ) {
      // Legacy compatibility path: allow senderDeviceId-based authorization only when no capability is presented.
      throw new DeleteForbiddenError(chatId, messageId);
    }

    const ttlSec = await this.getChatTtlSec(chatId);
    const prefix = this.keyPrefix();

    const kMsg = msgKey(prefix, chatId, messageId);
    const kIdx = chatMsgsIndexKey(prefix, chatId);
    const kTomb = chatTombstoneKey(prefix, chatId);

    const tombstone: DeleteEnvelope = {
      chatId,
      messageId,
      requesterDeviceId: auth.requesterDeviceId ?? msg.senderDeviceId,
      deletedAt: new Date().toISOString(),
    };

    this.logger.debug('redis deleteMessage', {
      chatId,
      messageId,
      requesterDeviceId: tombstone.requesterDeviceId,
      usedDeleteCapability: Boolean(auth.deleteToken),
    });

    // Delete message payload and remove from chat index.
    await this.redis.del(kMsg);
    await this.redis.zRem(kIdx, messageId);

    // Record tombstone (member = JSON). Score enables future since-based sync.
    const deletedAtMs = Date.parse(tombstone.deletedAt);
    const score = Number.isFinite(deletedAtMs) ? deletedAtMs : Date.now();
    await this.redis.zAdd(kTomb, score, JSON.stringify(tombstone));

    // Bound tombstones to the same TTL window; reset on write.
    await this.redis.expire(kTomb, ttlSec);

    return tombstone;
  }

  /**
   * Burn-after-reading tombstone: any participant may burn a message flagged `burnAfterReading`.
   * Authorization is intentionally lighter than deleteMessage — no delete-token required.
   */
  async burnMessage(
    chatId: string,
    messageId: string,
  ): Promise<DeleteEnvelope | null> {
    await this.ensureChatNotWiped(chatId);

    const stored = await this.getStoredMessage(chatId, messageId);
    if (!stored) return null; // already expired or double-burn: no-op

    if (!stored.envelope.burnAfterReading) return null; // not marked for burn

    const ttlSec = await this.getChatTtlSec(chatId);
    const prefix = this.keyPrefix();
    const kMsg = msgKey(prefix, chatId, messageId);
    const kIdx = chatMsgsIndexKey(prefix, chatId);
    const kTomb = chatTombstoneKey(prefix, chatId);

    const tombstone: DeleteEnvelope = {
      chatId,
      messageId,
      requesterDeviceId: stored.envelope.senderDeviceId,
      deletedAt: new Date().toISOString(),
    };

    this.logger.debug('redis burnMessage', { chatId, messageId });

    await this.redis.del(kMsg);
    await this.redis.zRem(kIdx, messageId);

    const deletedAtMs = Date.parse(tombstone.deletedAt);
    const score = Number.isFinite(deletedAtMs) ? deletedAtMs : Date.now();
    await this.redis.zAdd(kTomb, score, JSON.stringify(tombstone));
    await this.redis.expire(kTomb, ttlSec);

    return tombstone;
  }

  async sync(
    chatId: string,
    sinceISO?: string,
    limit = 50,
  ): Promise<SyncResult> {
    const prefix = this.keyPrefix();
    if (await this.isChatWiped(chatId)) {
      this.logger.debug('redis sync (wiped chat)', { chatId });
      return { messages: [], tombstones: [] };
    }
    const kIdx = chatMsgsIndexKey(prefix, chatId);
    const kTomb = chatTombstoneKey(prefix, chatId);

    // v1 behavior: since is accepted and used as best-effort timestamp lower bound.
    // Limitation: message index can include ids whose payload expired; those are filtered out.
    const sinceMs =
      sinceISO && Number.isFinite(Date.parse(sinceISO))
        ? Date.parse(sinceISO)
        : 0;

    const messageIds = await this.redis.zRangeByScore(
      kIdx,
      sinceMs,
      Number.POSITIVE_INFINITY,
      limit,
    );

    const messages: MessageEnvelope[] = [];
    for (const messageId of messageIds) {
      const stored = await this.getStoredMessage(chatId, messageId);
      if (stored?.envelope) messages.push(stored.envelope);
    }

    const tombMembers = await this.redis.zRangeByScore(
      kTomb,
      sinceMs,
      Number.POSITIVE_INFINITY,
      limit,
    );

    const tombstones: DeleteEnvelope[] = tombMembers
      .map((s) => {
        try {
          return JSON.parse(s) as DeleteEnvelope;
        } catch {
          return null;
        }
      })
      .filter((x): x is DeleteEnvelope => Boolean(x));

    this.logger.debug('redis sync', {
      chatId,
      sinceISO: sinceISO ?? null,
      limit,
      messageCount: messages.length,
      tombstoneCount: tombstones.length,
    });

    return { messages, tombstones };
  }
}
