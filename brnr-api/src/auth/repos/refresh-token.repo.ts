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
}

@Injectable()
export class InMemoryRefreshTokenRepo implements RefreshTokenRepo {
  private readonly byUserId = new Map<string, RefreshTokenRecord>();

  async upsert(record: RefreshTokenRecord): Promise<void> {
    this.byUserId.set(record.userId, record);
  }

  async getByUserId(userId: string): Promise<RefreshTokenRecord | null> {
    return this.byUserId.get(userId) ?? null;
  }

  async deleteByUserId(userId: string): Promise<void> {
    this.byUserId.delete(userId);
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
      // Safety cleanup if TTL drifted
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
}

// NOTE: still ephemeral by design; this just survives API restarts.
// TODO(Epic later): token “family” + reuse detection (rotate chain, revoke on reuse).
