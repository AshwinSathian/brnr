import { MESSAGE_TTL_SEC } from '@brnr/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema';
import { RedisService } from '../redis/redis.service';
import { chatRecordKey } from './redis-keys';

/**
 * A chat's scalar, chat-level state — TTL option, wiped, frozen — collapsed
 * into one Redis key instead of three independently-expiring ones. See
 * docs/relaunch/03-engineering-architecture.md's note that BRNR has no
 * single canonical per-chat record.
 *
 * Message and tombstone storage (ZSETs) are intentionally NOT part of this
 * record — those are growing per-item collections, a single JSON blob is
 * the wrong shape for them. This repo only owns the three scalar flags that
 * used to live in chatTtlKey/chatWipeKey/chatFrozenKey.
 */
export type ChatRecord = Readonly<{
  /** 'session' or a stringified seconds value — same encoding the old chatTtlKey used. */
  ttlOption?: string;
  wiped: boolean;
  wipedAt?: string;
  frozen: boolean;
}>;

const EMPTY_RECORD: ChatRecord = { wiped: false, frozen: false };

@Injectable()
export class ChatRecordRepo {
  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private prefix(): string {
    return this.config.get('REDIS_KEY_PREFIX', { infer: true });
  }

  private key(chatId: string): string {
    return chatRecordKey(this.prefix(), chatId);
  }

  async get(chatId: string): Promise<ChatRecord | null> {
    return this.redis.getJson<ChatRecord>(this.key(chatId));
  }

  /** Remaining Redis-level TTL (seconds) on the record itself, or -1/-2 per ioredis TTL semantics if absent/no-expiry. */
  async getRemainingTtlSec(chatId: string): Promise<number> {
    return this.redis.ttl(this.key(chatId));
  }

  async setTtlOption(chatId: string, ttlOption: string): Promise<void> {
    const existing = (await this.get(chatId)) ?? EMPTY_RECORD;
    const next: ChatRecord = { ...existing, ttlOption };
    await this.redis.setJsonEx(this.key(chatId), MESSAGE_TTL_SEC, next);
  }

  async markWiped(chatId: string, wipedAt: string): Promise<void> {
    const existing = (await this.get(chatId)) ?? EMPTY_RECORD;
    const next: ChatRecord = { ...existing, wiped: true, wipedAt };
    await this.redis.setJsonEx(this.key(chatId), MESSAGE_TTL_SEC, next);
  }

  /**
   * Freezes the chat for the remainder of its own lifetime — the record's
   * own remaining Redis TTL (whatever it currently is) is preserved as the
   * re-applied EX, or MESSAGE_TTL_SEC if the record is missing/expired,
   * mirroring the pre-consolidation freezeChat behavior exactly.
   */
  async markFrozen(chatId: string): Promise<void> {
    const remainingTtlSec = await this.getRemainingTtlSec(chatId);
    const ttlSec = remainingTtlSec > 0 ? remainingTtlSec : MESSAGE_TTL_SEC;
    const existing = (await this.get(chatId)) ?? EMPTY_RECORD;
    const next: ChatRecord = { ...existing, frozen: true };
    await this.redis.setJsonEx(this.key(chatId), ttlSec, next);
  }
}
