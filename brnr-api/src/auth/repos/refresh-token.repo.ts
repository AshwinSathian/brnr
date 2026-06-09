import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppLogger } from '../../common/logger/logger.service';
import type { Env } from '../../config/env.schema';
import { RedisService } from '../../redis/redis.service';

export type RefreshTokenRecord = {
  userId: string; // UUID
  tokenHash: string; // sha256 of raw refresh token
  jti: string; // UUID
  createdAt: Date;
  expiresAt: Date;
};

export abstract class RefreshTokenRepo {
  abstract upsert(record: RefreshTokenRecord): Promise<void>;
  abstract getByUserId(userId: string): Promise<RefreshTokenRecord | null>;
  abstract deleteByUserId(userId: string): Promise<void>;
  /** Mark a jti as consumed (already rotated) so later replay is detectable. */
  abstract markConsumed(
    userId: string,
    jti: string,
    ttlSec: number,
  ): Promise<void>;
  /** Returns true when the jti was previously consumed (issued but already rotated). */
  abstract isConsumed(userId: string, jti: string): Promise<boolean>;
}

@Injectable()
export class InMemoryRefreshTokenRepo implements RefreshTokenRepo {
  private readonly byUserId = new Map<string, RefreshTokenRecord>();
  private readonly consumed = new Map<string, number>();

  upsert(record: RefreshTokenRecord): Promise<void> {
    this.byUserId.set(record.userId, record);
    return Promise.resolve();
  }

  getByUserId(userId: string): Promise<RefreshTokenRecord | null> {
    return Promise.resolve(this.byUserId.get(userId) ?? null);
  }

  deleteByUserId(userId: string): Promise<void> {
    this.byUserId.delete(userId);
    return Promise.resolve();
  }

  markConsumed(userId: string, jti: string, ttlSec: number): Promise<void> {
    this.consumed.set(`${userId}:${jti}`, Date.now() + ttlSec * 1000);
    return Promise.resolve();
  }

  isConsumed(userId: string, jti: string): Promise<boolean> {
    const expiresAt = this.consumed.get(`${userId}:${jti}`);
    if (!expiresAt) return Promise.resolve(false);
    if (Date.now() > expiresAt) {
      this.consumed.delete(`${userId}:${jti}`);
      return Promise.resolve(false);
    }
    return Promise.resolve(true);
  }
}

type StoredRefreshToken = {
  userId: string;
  tokenHash: string;
  jti: string;
  createdAtMs: number;
  expiresAtMs: number;
};

function rtKey(prefix: string, userId: string): string {
  return `${prefix}:rt:${userId}`;
}

function rtConsumedKey(prefix: string, userId: string, jti: string): string {
  return `${prefix}:rt:consumed:${userId}:${jti}`;
}

@Injectable()
export class RedisRefreshTokenRepo implements RefreshTokenRepo {
  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
    private readonly logger: AppLogger,
  ) {}

  async upsert(record: RefreshTokenRecord): Promise<void> {
    const prefix = this.config.get('REDIS_KEY_PREFIX', { infer: true });
    const key = rtKey(prefix, record.userId);

    const createdAtMs = record.createdAt.getTime();
    const expiresAtMs = record.expiresAt.getTime();
    const ttlSec = Math.max(1, Math.floor((expiresAtMs - Date.now()) / 1000));

    const stored: StoredRefreshToken = {
      userId: record.userId,
      tokenHash: record.tokenHash,
      jti: record.jti,
      createdAtMs,
      expiresAtMs,
    };

    // Never log hashes or tokens
    this.logger.debug('redis refresh token upsert', {
      userId: record.userId,
      ttlSec,
    });

    await this.redis.setJsonEx(key, ttlSec, stored);
  }

  async getByUserId(userId: string): Promise<RefreshTokenRecord | null> {
    const prefix = this.config.get('REDIS_KEY_PREFIX', { infer: true });
    const key = rtKey(prefix, userId);

    const stored = await this.redis.getJson<StoredRefreshToken>(key);
    if (!stored) return null;

    const expiresAt = new Date(stored.expiresAtMs);
    if (expiresAt.getTime() <= Date.now()) {
      await this.redis.del(key);
      return null;
    }

    return {
      userId: stored.userId,
      tokenHash: stored.tokenHash,
      jti: stored.jti,
      createdAt: new Date(stored.createdAtMs),
      expiresAt,
    };
  }

  async deleteByUserId(userId: string): Promise<void> {
    const prefix = this.config.get('REDIS_KEY_PREFIX', { infer: true });
    const key = rtKey(prefix, userId);
    await this.redis.del(key);
  }

  async markConsumed(
    userId: string,
    jti: string,
    ttlSec: number,
  ): Promise<void> {
    const prefix = this.config.get('REDIS_KEY_PREFIX', { infer: true });
    const key = rtConsumedKey(prefix, userId, jti);
    await this.redis.set(key, '1', { ex: Math.max(1, ttlSec) });
  }

  async isConsumed(userId: string, jti: string): Promise<boolean> {
    const prefix = this.config.get('REDIS_KEY_PREFIX', { infer: true });
    const key = rtConsumedKey(prefix, userId, jti);
    return (await this.redis.get(key)) !== null;
  }
}
