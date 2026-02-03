import { DevicePlatform } from '@brnr/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppLogger } from '../../common/logger/logger.service';
import type { Env } from '../../config/env.schema';
import { RedisService } from '../../redis/redis.service';

export type DeviceRecord = {
  userId: string; // UUID
  deviceId: string; // UUID
  platform: DevicePlatform;
  /**
   * Optional (v1): users can deny push permissions.
   * Privacy: never log token, and never require it for identity binding.
   */
  token?: string;
  deviceName?: string;
  createdAt: Date;
  updatedAt: Date;
  lastSeenAt: Date;
};

export type PushTargetRecord = {
  platform: DevicePlatform;
  token: string; // never log
};

export abstract class DeviceRepo {
  abstract upsert(
    input: Omit<DeviceRecord, 'createdAt' | 'updatedAt' | 'lastSeenAt'>,
  ): Promise<void>;

  /**
   * Read-only lookup used for socket device binding.
   * Privacy: do not log or expose device token.
   */
  abstract getByUserDevice(
    userId: string,
    deviceId: string,
  ): Promise<DeviceRecord | null>;

  /**
   * Push delivery lookup (Epic 4).
   * Privacy: never log token.
   */
  abstract getPushTarget(
    userId: string,
    deviceId: string,
  ): Promise<PushTargetRecord | null>;
}

@Injectable()
export class InMemoryDeviceRepo implements DeviceRepo {
  private readonly byKey = new Map<string, DeviceRecord>();

  async upsert(
    input: Omit<DeviceRecord, 'createdAt' | 'updatedAt' | 'lastSeenAt'>,
  ): Promise<void> {
    const key = `${input.userId}:${input.deviceId}`;
    const now = new Date();

    const existing = this.byKey.get(key);
    if (!existing) {
      this.byKey.set(key, {
        ...input,
        createdAt: now,
        updatedAt: now,
        lastSeenAt: now,
      });
      return;
    }

    // If caller didn't provide a token, do not wipe an existing token.
    const nextToken =
      typeof input.token === 'string' ? input.token : existing.token;

    this.byKey.set(key, {
      ...existing,
      platform: input.platform,
      token: nextToken,
      deviceName: input.deviceName,
      updatedAt: now,
      lastSeenAt: now,
    });
  }

  async getByUserDevice(
    userId: string,
    deviceId: string,
  ): Promise<DeviceRecord | null> {
    const key = `${userId}:${deviceId}`;
    return this.byKey.get(key) ?? null;
  }

  async getPushTarget(
    userId: string,
    deviceId: string,
  ): Promise<PushTargetRecord | null> {
    const rec = await this.getByUserDevice(userId, deviceId);
    if (!rec?.token) return null;
    return { platform: rec.platform, token: rec.token };
  }
}

type StoredDeviceRecord = {
  userId: string;
  deviceId: string;
  platform: DevicePlatform;
  token?: string;
  deviceName?: string;
  createdAtMs: number;
  updatedAtMs: number;
  lastSeenAtMs: number;
};

function devKey(prefix: string, userId: string, deviceId: string): string {
  return `${prefix}:dev:${userId}:${deviceId}`;
}

@Injectable()
export class RedisDeviceRepo implements DeviceRepo {
  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
    private readonly logger: AppLogger,
  ) {}

  async upsert(
    input: Omit<DeviceRecord, 'createdAt' | 'updatedAt' | 'lastSeenAt'>,
  ): Promise<void> {
    const prefix = this.config.get('REDIS_KEY_PREFIX', { infer: true });
    const key = devKey(prefix, input.userId, input.deviceId);

    const nowMs = Date.now();

    const existing = await this.redis.getJson<StoredDeviceRecord>(key);

    const createdAtMs = existing?.createdAtMs ?? nowMs;
    const nextToken =
      typeof input.token === 'string' ? input.token : existing?.token;

    const stored: StoredDeviceRecord = {
      userId: input.userId,
      deviceId: input.deviceId,
      platform: input.platform,
      token: nextToken,
      deviceName: input.deviceName,
      createdAtMs,
      updatedAtMs: nowMs,
      lastSeenAtMs: nowMs,
    };

    // Keep device records around for at least refresh TTL (v1 pragmatic).
    const refreshTtl = this.config.get('JWT_REFRESH_TTL_SEC', { infer: true });
    const ttlSec = Math.max(86_400, refreshTtl); // min 1 day, typically 30d

    // Never log token.
    this.logger.debug('redis device upsert', {
      userId: input.userId,
      deviceId: input.deviceId,
      platform: input.platform,
      hasToken: Boolean(nextToken),
      ttlSec,
    });

    await this.redis.setJsonEx(key, ttlSec, stored);
  }

  async getByUserDevice(
    userId: string,
    deviceId: string,
  ): Promise<DeviceRecord | null> {
    const prefix = this.config.get('REDIS_KEY_PREFIX', { infer: true });
    const key = devKey(prefix, userId, deviceId);

    const stored = await this.redis.getJson<StoredDeviceRecord>(key);
    if (!stored) return null;

    return {
      userId: stored.userId,
      deviceId: stored.deviceId,
      platform: stored.platform,
      token: stored.token,
      deviceName: stored.deviceName,
      createdAt: new Date(stored.createdAtMs),
      updatedAt: new Date(stored.updatedAtMs),
      lastSeenAt: new Date(stored.lastSeenAtMs),
    };
  }

  async getPushTarget(
    userId: string,
    deviceId: string,
  ): Promise<PushTargetRecord | null> {
    const rec = await this.getByUserDevice(userId, deviceId);
    if (!rec?.token) return null;
    return { platform: rec.platform, token: rec.token };
  }
}

// TODO(Epic later): move to Postgres/Prisma if/when you want durable devices.
// For v1, Redis persistence is enough to survive restarts.
