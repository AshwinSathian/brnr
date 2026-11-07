import type {
  DeleteEnvelope,
  MessageEnvelope,
  SyncPayload,
} from '@brnr/contracts';
import { DELETE_TOKEN_HASH_ALGO } from '@brnr/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'node:crypto';
import { PUT_MESSAGE } from '../chat/lua';
import { AppLogger } from '../common/logger/logger.service';
import type { Env } from '../config/env.schema';
import { RedisService } from '../redis/redis.service';
import { chatKeys } from './redis-keys';

/** Sync sends at most this many envelopes; `ids` always lists every live one. */
export const SYNC_MAX_MESSAGES = 200;
/** A chat holds at most this many live messages (bounds Redis per chat). */
export const CHAT_MAX_MESSAGES = 500;

type SentRecord = Pick<
  MessageEnvelope,
  'messageId' | 'createdAt' | 'expiresAt'
>;

type StoredMessageRecord = Readonly<{
  envelope: MessageEnvelope;
  deleteTokenHash?: string;
  /** Its field in the chat's `sent` hash, removed with the message so deletes can't grow it. */
  sentField?: string;
}>;

/**
 * The chat ended (CHAT_ENDED), holds CHAT_MAX_MESSAGES already (CHAT_STORAGE_FULL), or has
 * one seat taken (NOT_READY).
 */
export class ChatClosedError extends Error {
  constructor(
    readonly code:
      'CHAT_ENDED' | 'CHAT_STORAGE_FULL' | 'NOT_READY' = 'CHAT_ENDED',
  ) {
    super(code === 'CHAT_ENDED' ? 'Chat is not open' : `Chat refused: ${code}`);
    this.name = 'ChatClosedError';
  }
}

export class DeleteForbiddenError extends Error {
  readonly code = 'FORBIDDEN' as const;
  constructor() {
    super('Delete forbidden');
    this.name = 'DeleteForbiddenError';
  }
}

export class DeleteCapabilityMissingError extends Error {
  readonly code = 'DELETE_CAPABILITY_MISSING' as const;
  constructor() {
    super('Delete capability missing');
    this.name = 'DeleteCapabilityMissingError';
  }
}

export class DeleteCapabilityInvalidError extends Error {
  readonly code = 'DELETE_CAPABILITY_INVALID' as const;
  constructor() {
    super('Delete capability invalid');
    this.name = 'DeleteCapabilityInvalidError';
  }
}

export type NewMessage = Omit<MessageEnvelope, 'createdAt' | 'expiresAt'>;

/**
 * Messages of one chat:
 * - `msg:{chatId}:{messageId}` → { envelope, deleteTokenHash? } JSON, expiring at the
 *   envelope's expiresAt;
 * - `chat:{chatId}:msgs` → ZSET of messageIds scored by server createdAt, expiring with the
 *   chat. It can name ids whose message already expired; reads skip and prune those.
 *
 * Timestamps are the server's (P-A6). Chat state lives in SeatsRepo; PUT_MESSAGE reads it
 * in the same script, so nothing is stored after a chat ends.
 */
@Injectable()
export class MessageStoreService {
  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
    private readonly logger: AppLogger,
  ) {}

  private keys(chatId: string) {
    return chatKeys(
      this.config.get('REDIS_KEY_PREFIX', { infer: true }),
      chatId,
    );
  }

  private hashDeleteToken(token: string): string {
    return createHash(DELETE_TOKEN_HASH_ALGO)
      .update(token, 'utf8')
      .digest('hex');
  }

  hashEquals(storedHash: string, token: string): boolean {
    const expected = Buffer.from(this.hashDeleteToken(token), 'hex');
    const stored = Buffer.from(storedHash, 'hex');
    return (
      stored.length === expected.length &&
      stored.length > 0 &&
      timingSafeEqual(stored, expected)
    );
  }

  /**
   * Stamps createdAt = now and expiresAt = min(now + ttlSec, chatEndsAt) (D6; ttlSec 0 means
   * the chat's end), and stores the message if the chat is still open. A resend with a
   * clientMessageId this sender already used stores nothing and returns the first copy's ids
   * with `duplicate` (COR-7).
   */
  async putMessage(
    message: NewMessage,
    chat: Readonly<{ ttlSec: number; chatEndsAt: number }>,
    opts?: Readonly<{ deleteTokenHash?: string }>,
    now = Date.now(),
  ): Promise<MessageEnvelope & { duplicate?: true }> {
    const expiresAtMs =
      chat.ttlSec > 0
        ? Math.min(now + chat.ttlSec * 1000, chat.chatEndsAt)
        : chat.chatEndsAt;
    const envelope: MessageEnvelope = {
      ...message,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(expiresAtMs).toISOString(),
    };
    const sentField = message.clientMessageId
      ? `${message.senderDeviceId}:${message.clientMessageId}`
      : '';
    const stored: StoredMessageRecord = {
      envelope,
      deleteTokenHash: opts?.deleteTokenHash,
      ...(sentField ? { sentField } : {}),
    };
    const k = this.keys(message.chatId);
    const sent: SentRecord = {
      messageId: envelope.messageId,
      createdAt: envelope.createdAt,
      expiresAt: envelope.expiresAt,
    };
    const ok = await this.redis.eval(
      PUT_MESSAGE,
      [k.record, k.msgs, k.msg(message.messageId), k.sent, k.seats],
      [
        JSON.stringify(stored),
        String(now),
        String(expiresAtMs),
        message.messageId,
        String(now),
        String(CHAT_MAX_MESSAGES),
        String(chat.ttlSec * 1000),
        sentField,
        JSON.stringify(sent),
      ],
    );
    if (typeof ok === 'string')
      return {
        ...envelope,
        ...(JSON.parse(ok) as SentRecord),
        duplicate: true,
      };
    if (Number(ok) === -1) throw new ChatClosedError('CHAT_STORAGE_FULL');
    if (Number(ok) === -2) throw new ChatClosedError('NOT_READY');
    if (Number(ok) !== 1) throw new ChatClosedError();
    return envelope;
  }

  private async getStored(
    chatId: string,
    messageId: string,
  ): Promise<StoredMessageRecord | null> {
    return this.redis.getJson<StoredMessageRecord>(
      this.keys(chatId).msg(messageId),
    );
  }

  async getMessage(
    chatId: string,
    messageId: string,
  ): Promise<MessageEnvelope | null> {
    return (await this.getStored(chatId, messageId))?.envelope ?? null;
  }

  private async remove(
    chatId: string,
    messageId: string,
    sentField?: string,
  ): Promise<void> {
    const k = this.keys(chatId);
    const tx = this.redis.raw
      .multi()
      .del(k.msg(messageId))
      .zRem(k.msgs, messageId);
    if (sentField) tx.hDel(k.sent, sentField);
    await tx.exec();
  }

  /** The sender (by delete token, or by device when it sent none) deletes for both. */
  async deleteMessage(
    chatId: string,
    messageId: string,
    auth: Readonly<{ deleteToken?: string; requesterDeviceId: string }>,
  ): Promise<DeleteEnvelope> {
    const stored = await this.getStored(chatId, messageId);
    if (!stored) throw new DeleteForbiddenError();
    if (auth.deleteToken) {
      if (!stored.deleteTokenHash) throw new DeleteCapabilityMissingError();
      if (!this.hashEquals(stored.deleteTokenHash, auth.deleteToken))
        throw new DeleteCapabilityInvalidError();
    } else if (stored.envelope.senderDeviceId !== auth.requesterDeviceId) {
      throw new DeleteForbiddenError();
    }
    await this.remove(chatId, messageId, stored.sentField);
    return {
      chatId,
      messageId,
      requesterDeviceId: auth.requesterDeviceId,
      deletedAt: new Date().toISOString(),
    };
  }

  /** View once: the recipient deletes a message flagged for it. Null if there is nothing to burn. */
  async burnMessage(
    chatId: string,
    messageId: string,
    requesterDeviceId: string,
  ): Promise<DeleteEnvelope | null> {
    const stored = await this.getStored(chatId, messageId);
    if (
      !stored?.envelope.burnAfterReading ||
      stored.envelope.senderDeviceId === requesterDeviceId
    )
      return null;
    await this.remove(chatId, messageId, stored.sentField);
    return {
      chatId,
      messageId,
      requesterDeviceId,
      deletedAt: new Date().toISOString(),
    };
  }

  /**
   * Every live id, plus the newest SYNC_MAX_MESSAGES envelopes, oldest first (P-A5). Ids
   * whose message expired are pruned from the index on the way.
   */
  async sync(chatId: string, now = Date.now()): Promise<SyncPayload> {
    const k = this.keys(chatId);
    const indexed = await this.redis.zRange(k.msgs, 0, -1);
    const raws = indexed.length
      ? await this.redis.raw.mGet(indexed.map((id) => k.msg(id)))
      : [];
    const live: MessageEnvelope[] = [];
    const dead: string[] = [];
    raws.forEach((raw, i) => {
      const env = raw
        ? (JSON.parse(raw) as StoredMessageRecord).envelope
        : null;
      if (env && Date.parse(env.expiresAt) > now) live.push(env);
      else dead.push(indexed[i]);
    });
    if (dead.length) await this.redis.raw.zRem(k.msgs, dead);
    this.logger.debug('redis sync', {
      chatId,
      live: live.length,
      pruned: dead.length,
    });
    return {
      ids: live.map((m) => m.messageId),
      messages: live.slice(-SYNC_MAX_MESSAGES),
      serverNow: now,
    };
  }
}
