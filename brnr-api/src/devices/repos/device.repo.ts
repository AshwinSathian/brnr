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
  /** L-1: once true, this device's ClientHellos are rejected (DEVICE_NOT_REGISTERED). */
  revoked?: boolean;
  revokedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  lastSeenAt: Date;
};

type DeviceInput = Omit<DeviceRecord, 'createdAt' | 'updatedAt' | 'lastSeenAt'>;

export abstract class DeviceRepo {
  abstract upsert(input: DeviceInput): Promise<void>;

  abstract getByUserDevice(
    userId: string,
    deviceId: string,
  ): Promise<DeviceRecord | null>;

  /** L-1: marks a device revoked. Idempotent — revoking an already-revoked or unknown device is a no-op. */
  abstract revoke(userId: string, deviceId: string): Promise<void>;
}

/** Tests only. */
@Injectable()
export class InMemoryDeviceRepo implements DeviceRepo {
  private readonly byKey = new Map<string, DeviceRecord>();

  upsert(input: DeviceInput): Promise<void> {
    const key = `${input.userId}:${input.deviceId}`;
    const now = new Date();
    const existing = this.byKey.get(key);
    this.byKey.set(key, {
      ...existing,
      ...input,
      revoked: input.revoked ?? existing?.revoked,
      revokedAt: input.revokedAt ?? existing?.revokedAt,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      lastSeenAt: now,
    });
    return Promise.resolve();
  }

  getByUserDevice(
    userId: string,
    deviceId: string,
  ): Promise<DeviceRecord | null> {
    return Promise.resolve(this.byKey.get(`${userId}:${deviceId}`) ?? null);
  }

  revoke(userId: string, deviceId: string): Promise<void> {
    const rec = this.byKey.get(`${userId}:${deviceId}`);
    if (!rec) return Promise.resolve();
    return this.upsert({ ...rec, revoked: true, revokedAt: new Date() });
  }
}

type StoredDeviceRecord = {
  userId: string;
  deviceId: string;
  platform: DevicePlatform;
  revoked?: boolean;
  revokedAtMs?: number;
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

  private key(userId: string, deviceId: string): string {
    return devKey(
      this.config.get('REDIS_KEY_PREFIX', { infer: true }),
      userId,
      deviceId,
    );
  }

  async upsert(input: DeviceInput): Promise<void> {
    const key = this.key(input.userId, input.deviceId);
    const nowMs = Date.now();
    const existing = await this.redis.getJson<StoredDeviceRecord>(key);

    const stored: StoredDeviceRecord = {
      userId: input.userId,
      deviceId: input.deviceId,
      platform: input.platform,
      revoked: input.revoked ?? existing?.revoked,
      revokedAtMs: input.revokedAt?.getTime() ?? existing?.revokedAtMs,
      createdAtMs: existing?.createdAtMs ?? nowMs,
      updatedAtMs: nowMs,
      lastSeenAtMs: nowMs,
    };

    // Web devices are chat-scoped (D3), and no chat outlives 24 h.
    const ttlSec = 86_400;
    this.logger.debug('redis device upsert', {
      userId: input.userId,
      deviceId: input.deviceId,
      platform: input.platform,
      ttlSec,
    });
    await this.redis.setJsonEx(key, ttlSec, stored);
  }

  async getByUserDevice(
    userId: string,
    deviceId: string,
  ): Promise<DeviceRecord | null> {
    const stored = await this.redis.getJson<StoredDeviceRecord>(
      this.key(userId, deviceId),
    );
    if (!stored) return null;
    return {
      userId: stored.userId,
      deviceId: stored.deviceId,
      platform: stored.platform,
      revoked: stored.revoked,
      revokedAt: stored.revokedAtMs ? new Date(stored.revokedAtMs) : undefined,
      createdAt: new Date(stored.createdAtMs),
      updatedAt: new Date(stored.updatedAtMs),
      lastSeenAt: new Date(stored.lastSeenAtMs),
    };
  }

  async revoke(userId: string, deviceId: string): Promise<void> {
    const rec = await this.getByUserDevice(userId, deviceId);
    if (!rec) return;
    this.logger.log('device revoked', { userId, deviceId });
    await this.upsert({
      userId,
      deviceId,
      platform: rec.platform,
      revoked: true,
      revokedAt: new Date(),
    });
  }
}
