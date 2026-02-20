import type { DeleteEnvelope, MessageEnvelope } from '@brnr/contracts';
import { MESSAGE_TTL_SEC, REDIS_PREFIX } from '@brnr/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppLogger } from '../common/logger/logger.service';
import type { Env } from '../config/env.schema';
import { RedisService } from '../redis/redis.service';
import {
  chatMsgsIndexKey,
  chatTombstoneKey,
  chatWipeKey,
  msgKey,
} from './redis-keys';

type SyncResult = Readonly<{
  messages: MessageEnvelope[];
  tombstones: DeleteEnvelope[];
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

/**
 * Storage design (v1-minimal):
 * - Message payload: brnr:msg:{chatId}:{messageId} => MessageEnvelope JSON (includes ciphertext bundle), with strict EX=24h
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
  ) {}

  private keyPrefix(): string {
    // Default to contracts prefix; allow env override.
    return this.config.get('REDIS_KEY_PREFIX', { infer: true }) ?? REDIS_PREFIX;
  }

  async putMessage(envelope: MessageEnvelope): Promise<void> {
    await this.ensureChatNotWiped(envelope.chatId);

    const ttlSec = MESSAGE_TTL_SEC;

    const normalized: MessageEnvelope = {
      ...envelope,
      ttlSec,
      plaintextLen:
        envelope.plaintextLenBucket === undefined
          ? envelope.plaintextLen
          : undefined,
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
    });

    await this.redis.setJsonEx(kMsg, ttlSec, normalized);
    await this.redis.zAdd(kIdx, score, envelope.messageId);

    // Keep indexes bounded by TTL window; reset on write.
    await this.redis.expire(kIdx, ttlSec);
  }

  async getMessage(
    chatId: string,
    messageId: string,
  ): Promise<MessageEnvelope | null> {
    const prefix = this.keyPrefix();
    const kMsg = msgKey(prefix, chatId, messageId);
    return this.redis.getJson<MessageEnvelope>(kMsg);
  }

  async isChatWiped(chatId: string): Promise<boolean> {
    const prefix = this.keyPrefix();
    const kWipe = chatWipeKey(prefix, chatId);
    const entry = await this.redis.getJson<unknown>(kWipe);
    return Boolean(entry);
  }

  async ensureChatNotWiped(chatId: string): Promise<void> {
    if (await this.isChatWiped(chatId)) {
      throw new ChatWipedError(chatId);
    }
  }

  async panicWipe(chatId: string): Promise<void> {
    const prefix = this.keyPrefix();
    const kIdx = chatMsgsIndexKey(prefix, chatId);
    const kTomb = chatTombstoneKey(prefix, chatId);
    const kWipe = chatWipeKey(prefix, chatId);

    const messageIds = await this.redis.zRange(kIdx, 0, -1);
    const wipedAt = new Date().toISOString();
    const multi = this.redis.raw.multi();

    for (const messageId of messageIds) {
      const kMsg = msgKey(prefix, chatId, messageId);
      multi.del(kMsg);
    }

    multi.del(kIdx);
    multi.del(kTomb);
    multi.set(kWipe, JSON.stringify({ wipedAt }), {
      EX: MESSAGE_TTL_SEC,
    });

    await multi.exec();

    this.logger.log('redis panic_wipe', {
      chatId,
      messageCount: messageIds.length,
    });
  }

  async deleteMessage(
    chatId: string,
    messageId: string,
    requesterDeviceId: string,
  ): Promise<DeleteEnvelope> {
    await this.ensureChatNotWiped(chatId);

    // Enforce v1 invariant: only the sender can delete their message.
    // If the payload has already expired, we treat it as non-deletable (it's gone anyway).
    const msg = await this.getMessage(chatId, messageId);
    if (!msg || msg.senderDeviceId !== requesterDeviceId) {
      throw new DeleteForbiddenError(chatId, messageId);
    }

    const ttlSec = MESSAGE_TTL_SEC;
    const prefix = this.keyPrefix();

    const kMsg = msgKey(prefix, chatId, messageId);
    const kTomb = chatTombstoneKey(prefix, chatId);

    const tombstone: DeleteEnvelope = {
      chatId,
      messageId,
      requesterDeviceId,
      deletedAt: new Date().toISOString(),
    };

    this.logger.debug('redis deleteMessage', {
      chatId,
      messageId,
      requesterDeviceId,
    });

    // Delete message payload early (sender-delete)
    await this.redis.del(kMsg);

    // Record tombstone (member = JSON). Score enables future since-based sync.
    const deletedAtMs = Date.parse(tombstone.deletedAt);
    const score = Number.isFinite(deletedAtMs) ? deletedAtMs : Date.now();
    await this.redis.zAdd(kTomb, score, JSON.stringify(tombstone));

    // Bound tombstones to the same TTL window; reset on write.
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
      const kMsg = msgKey(prefix, chatId, messageId);
      const msg = await this.redis.getJson<MessageEnvelope>(kMsg);
      if (msg) messages.push(msg);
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
