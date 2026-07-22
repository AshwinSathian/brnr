import type { ParticipantId } from '@brnr/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema';
import { RedisService } from '../redis/redis.service';
import { PREKEY_TTL_SEC } from './prekey-bundle.repo';

export type OneTimePrekeyEntry = {
  otpKeyId: string;
  otpPubKeyB64: string;
};

function otpPoolKey(
  prefix: string,
  chatId: string,
  participantId: string,
): string {
  return `${prefix}otp:${chatId}:${participantId}`;
}

/**
 * Redis-backed one-time-prekey pool per (chatId, participantId), used to
 * upgrade the v3 handshake from 3-DH to true one-time-prekey-backed 4-DH
 * X3DH. Backed by a Redis list: each element is one JSON-encoded
 * `OneTimePrekeyEntry`. LPOP is a single atomic Redis command, so popOne()
 * can never hand the same entry to two concurrent callers — no read-then-
 * delete race, no Lua script needed.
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
   * Appends a fresh batch of one-time prekeys to the participant's pool and
   * refreshes the pool's TTL. Publishing is additive (not replace-in-place)
   * so a client topping up its pool never races with, or clobbers, entries
   * an in-flight handshake is about to pop.
   */
  async publish(
    chatId: string,
    participantId: ParticipantId,
    otps: ReadonlyArray<OneTimePrekeyEntry>,
  ): Promise<void> {
    if (otps.length === 0) return;
    const key = otpPoolKey(this.prefix(), chatId, participantId);
    for (const otp of otps) {
      await this.redis.rPush(key, JSON.stringify(otp));
    }
    await this.redis.expire(key, PREKEY_TTL_SEC);
  }

  /**
   * Atomically pops and returns one entry from the pool, or null if empty.
   * Backed by LPOP, which is atomic in Redis — under N concurrent popOne()
   * calls against a pool of N distinct entries, each call is guaranteed to
   * return a distinct entry (or null once exhausted), never a duplicate.
   */
  async popOne(
    chatId: string,
    participantId: ParticipantId,
  ): Promise<OneTimePrekeyEntry | null> {
    const key = otpPoolKey(this.prefix(), chatId, participantId);
    const raw = await this.redis.lPop(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as OneTimePrekeyEntry;
    } catch {
      return null;
    }
  }

  async count(chatId: string, participantId: ParticipantId): Promise<number> {
    const key = otpPoolKey(this.prefix(), chatId, participantId);
    return this.redis.lLen(key);
  }
}

/**
 * Derives the id used to reference a one-time prekey (in both the
 * PrekeyBundleResponse and the v3 handshake's `recipientOtpKeyId`).
 *
 * Deliberately the public key itself, not a server-minted random id: the
 * publish wire shape (OneTimePrekeysPublishPayload) only carries
 * `otpPubKeysB64`, with no server->client acknowledgement of assigned ids,
 * so the responding client has no channel to learn a server-generated id
 * for its own locally-stored key. Using the pubkey as the id needs no
 * coordination — both the server (here) and each client (when generating
 * and storing its own OTP keypairs) derive the identical value
 * independently, so a responder can always resolve `recipientOtpKeyId`
 * back to the matching local private key.
 */
export function otpKeyIdFor(otpPubKeyB64: string): string {
  return otpPubKeyB64;
}
