import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import type { ChatId } from '@brnr/contracts';
import type { Env } from '../config/env.schema';
import { AppLogger } from '../common/logger/logger.service';
import {
  MATCHMAKING_KEYS,
  MATCHMAKING_LIMITS,
  normalizeRedisPrefix,
} from '../common/constants/redis.constants';
import { RedisService } from '../redis/redis.service';

/**
 * Atomic Lua script: dequeue a waiter and pair with the incoming user, or enqueue.
 *
 * Returns:
 *   'ALREADY_IN_QUEUE' — incoming user is already queued
 *   'QUEUED'           — queue was empty, incoming user has been added
 *   <userId string>    — matched userId (the waiter who was dequeued)
 */
const TRY_MATCH_LUA = `
local prefix       = ARGV[1]
local incomingId   = ARGV[2]
local entryTtl     = ARGV[3]

local queueKey       = prefix .. 'randchat:queue'
local incomingQueued = prefix .. 'randchat:queued:' .. incomingId

if redis.call('EXISTS', incomingQueued) == 1 then
  return 'ALREADY_IN_QUEUE'
end

local candidateId = redis.call('LPOP', queueKey)

if not candidateId or candidateId == false then
  redis.call('RPUSH', queueKey, incomingId)
  redis.call('SET', incomingQueued, '1', 'EX', tonumber(entryTtl))
  return 'QUEUED'
end

if candidateId == incomingId then
  redis.call('RPUSH', queueKey, incomingId)
  redis.call('SET', incomingQueued, '1', 'EX', tonumber(entryTtl))
  return 'QUEUED'
end

redis.call('DEL', prefix .. 'randchat:queued:' .. candidateId)
return candidateId
`;

export type MatchResult =
  | { status: 'matched'; matchedUserId: string }
  | { status: 'queued' }
  | { status: 'already_in_queue' };

export type PendingMatchRecord = {
  chatId: ChatId;
  participantId: string;
  role: 'initiator' | 'joiner';
};

@Injectable()
export class MatchmakingService {
  private readonly prefix: string;

  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
    private readonly logger: AppLogger,
  ) {
    this.prefix = normalizeRedisPrefix(
      this.config.get('REDIS_KEY_PREFIX', { infer: true }),
    );
  }

  async tryMatchOrEnqueue(userId: string): Promise<MatchResult> {
    const result = await this.redis.eval(
      TRY_MATCH_LUA,
      [],
      [this.prefix, userId, String(MATCHMAKING_LIMITS.QUEUE_ENTRY_TTL_SEC)],
    );

    const resultStr = String(result);

    if (resultStr === 'ALREADY_IN_QUEUE') {
      this.logger.debug('mm_already_in_queue', { userId });
      return { status: 'already_in_queue' };
    }

    if (resultStr === 'QUEUED') {
      this.logger.debug('mm_queued', { userId });
      return { status: 'queued' };
    }

    this.logger.debug('mm_matched', { userId, matchedUserId: resultStr });
    return { status: 'matched', matchedUserId: resultStr };
  }

  async leaveQueue(userId: string): Promise<void> {
    const queueKey = `${this.prefix}${MATCHMAKING_KEYS.QUEUE}`;
    const queuedKey = `${this.prefix}${MATCHMAKING_KEYS.QUEUED}:${userId}`;
    await Promise.all([
      this.redis.lRem(queueKey, 1, userId),
      this.redis.del(queuedKey),
    ]);
    this.logger.debug('mm_left_queue', { userId });
  }

  async getQueueDepth(): Promise<number> {
    const queueKey = `${this.prefix}${MATCHMAKING_KEYS.QUEUE}`;
    return this.redis.lLen(queueKey);
  }

  async isAvailable(userId: string): Promise<boolean> {
    const key = `${this.prefix}${MATCHMAKING_KEYS.AVAIL}:${userId}`;
    const val = await this.redis.get(key);
    return val !== null;
  }

  /** Store a short-lived pending match so an offline user can claim it on reconnect. */
  async setPendingMatch(
    userId: string,
    record: PendingMatchRecord,
  ): Promise<void> {
    const key = `${this.prefix}${MATCHMAKING_KEYS.PENDING}:${userId}`;
    await this.redis.set(key, JSON.stringify(record), {
      ex: MATCHMAKING_LIMITS.PENDING_MATCH_TTL_SEC,
    });
  }

  /** Consume (read-and-delete) a pending match for a reconnecting user. Atomic GETDEL prevents double-claim. */
  async consumePendingMatch(
    userId: string,
  ): Promise<PendingMatchRecord | null> {
    const key = `${this.prefix}${MATCHMAKING_KEYS.PENDING}:${userId}`;
    const val = await this.redis.getDel(key);
    if (!val) return null;
    return JSON.parse(val) as PendingMatchRecord;
  }

  generateChatId(): ChatId {
    // 6 random bytes → 12 lowercase hex chars — satisfies CHAT_ID_REGEX
    return randomBytes(6).toString('hex');
  }

  /** 32 hex chars — satisfies PARTICIPANT_ID_REGEX /^[A-Za-z0-9_-]{16,64}$/ */
  generateParticipantId(): string {
    return randomBytes(16).toString('hex');
  }
}
