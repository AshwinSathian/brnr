import {
  OTP_POOL_MAX_AGE_MS,
  type OneTimePrekeyPublic,
  type ParticipantId,
} from '@brnr/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema';
import { RedisService } from '../redis/redis.service';

/** One pool entry: the OTP's public part plus when it was published. */
export type OneTimePrekeyEntry = OneTimePrekeyPublic & { at: number };

function otpPoolKey(
  prefix: string,
  chatId: string,
  participantId: string,
): string {
  return `${prefix}otp:${chatId}:${participantId}`;
}

function isEntry(v: unknown): v is OneTimePrekeyEntry {
  if (typeof v !== 'object' || v === null) return false;
  const e = v as Record<string, unknown>;
  return (
    typeof e.otpId === 'number' &&
    typeof e.pk === 'string' &&
    typeof e.at === 'number'
  );
}

/** Most OTPs one seat may hold. The client keeps ~20; the cap stops a seated client from filling Redis. */
export const OTP_POOL_CAP = 100;

/**
 * Redis-backed one-time-prekey pool per (chatId, participantId). Each list element is one
 * JSON `{ otpId, pk, at }`. LPOP is atomic, so popOne() never hands the same entry to two
 * callers. Entries older than OTP_POOL_MAX_AGE_MS are skipped and dropped: the publishing
 * device deletes the private key OTP_EXPIRY_MS after upload, and an OTP handed out after
 * that would make the handshake fail with E2EE_OTP_UNKNOWN.
 */
@Injectable()
export class OneTimePrekeyRepo {
  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private prefix(): string {
    return this.config.get('REDIS_KEY_PREFIX', { infer: true });
  }

  /**
   * Appends a batch and refreshes the pool TTL (OTP_POOL_MAX_AGE_MS, so a quiet chat's pool
   * outlives the 30-minute bundle TTL). Additive, so it never races a pop. An otpId already
   * published to this pool in the last 24 h is skipped (SETNX marker), so a duplicate publish
   * can never put one OTP in the pool twice.
   */
  async publish(
    chatId: string,
    participantId: ParticipantId,
    otps: ReadonlyArray<OneTimePrekeyPublic>,
    now = Date.now(),
  ): Promise<void> {
    if (otps.length === 0) return;
    const key = otpPoolKey(this.prefix(), chatId, participantId);
    const ttlSec = OTP_POOL_MAX_AGE_MS / 1000;
    // ponytail: count-then-push is not atomic; two concurrent publishes can
    // overshoot the cap by one batch. Bounded either way; Lua if it matters.
    let room = OTP_POOL_CAP - (await this.redis.lLen(key));
    for (const otp of otps) {
      if (room <= 0) break;
      const fresh = await this.redis.setNx(
        `${key}:id:${otp.otpId}`,
        '1',
        ttlSec,
      );
      if (!fresh) continue;
      const entry: OneTimePrekeyEntry = {
        otpId: otp.otpId,
        pk: otp.pk,
        at: now,
      };
      await this.redis.rPush(key, JSON.stringify(entry));
      room--;
    }
    await this.redis.expire(key, ttlSec);
  }

  /** Atomically pops the oldest entry that is still fresh, or null if none is left. */
  async popOne(
    chatId: string,
    participantId: ParticipantId,
    now = Date.now(),
  ): Promise<OneTimePrekeyPublic | null> {
    const key = otpPoolKey(this.prefix(), chatId, participantId);
    for (;;) {
      const raw = await this.redis.lPop(key);
      if (!raw) return null;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        continue;
      }
      if (!isEntry(parsed) || now - parsed.at > OTP_POOL_MAX_AGE_MS) continue;
      return { otpId: parsed.otpId, pk: parsed.pk };
    }
  }

  /** Drops the pool (Leave, chat end). The per-id markers just expire. */
  async deleteAll(chatId: string, participantId: ParticipantId): Promise<void> {
    await this.redis.del(otpPoolKey(this.prefix(), chatId, participantId));
  }

  async count(chatId: string, participantId: ParticipantId): Promise<number> {
    const key = otpPoolKey(this.prefix(), chatId, participantId);
    return this.redis.lLen(key);
  }
}
