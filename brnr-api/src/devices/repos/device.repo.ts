import { DevicePlatform } from '@brnr/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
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
  wakeToken?: string;
  deviceName?: string;
  /** Whether this user has opted in to random chat matching. Defaults to false. */
  randomChatAvailable?: boolean;
  /** L-1: once true, this device's ClientHellos are rejected (DEVICE_NOT_REGISTERED). */
  revoked?: boolean;
  revokedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  lastSeenAt: Date;
};

export type PushTargetRecord = {
  platform: DevicePlatform;
  token: string; // never log
  wakeToken: string; // never log
};

export abstract class DeviceRepo {
  abstract upsert(
    input: Omit<DeviceRecord, 'createdAt' | 'updatedAt' | 'lastSeenAt'>,
  ): Promise<void>;

  abstract getByUserDevice(
    userId: string,
    deviceId: string,
  ): Promise<DeviceRecord | null>;

  abstract getPushTarget(
    userId: string,
    deviceId: string,
  ): Promise<PushTargetRecord | null>;

  abstract setRandomChatAvailable(
    userId: string,
    deviceId: string,
    available: boolean,
  ): Promise<void>;

  /** L-1: marks a device revoked. Idempotent — revoking an already-revoked or unknown device is a no-op. */
  abstract revoke(userId: string, deviceId: string): Promise<void>;
}

function mintWakeToken(): string {
  return randomBytes(32).toString('base64url');
}

@Injectable()
export class InMemoryDeviceRepo implements DeviceRepo {
  private readonly byKey = new Map<string, DeviceRecord>();

  upsert(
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
      return Promise.resolve();
    }

    // If caller didn't provide a token/deviceName/wakeToken, keep prior values.
    const nextToken =
      typeof input.token === 'string' ? input.token : existing.token;
    const nextWakeToken =
      typeof input.wakeToken === 'string'
        ? input.wakeToken
        : existing.wakeToken;
    const nextDeviceName =
      typeof input.deviceName === 'string'
        ? input.deviceName
        : existing.deviceName;

    this.byKey.set(key, {
      ...existing,
      platform: input.platform,
      token: nextToken,
      wakeToken: nextWakeToken,
      deviceName: nextDeviceName,
      updatedAt: now,
      lastSeenAt: now,
    });

    return Promise.resolve();
  }

  getByUserDevice(
    userId: string,
    deviceId: string,
  ): Promise<DeviceRecord | null> {
    const key = `${userId}:${deviceId}`;
    return Promise.resolve(this.byKey.get(key) ?? null);
  }

  getPushTarget(
    userId: string,
    deviceId: string,
  ): Promise<PushTargetRecord | null> {
    const key = `${userId}:${deviceId}`;
    const rec = this.byKey.get(key);
    if (!rec?.token) return Promise.resolve(null);

    let wakeToken = rec.wakeToken;
    if (!wakeToken) {
      wakeToken = mintWakeToken();
      this.byKey.set(key, {
        ...rec,
        wakeToken,
        updatedAt: new Date(),
      });
    }

    return Promise.resolve({
      platform: rec.platform,
      token: rec.token,
      wakeToken,
    });
  }

  setRandomChatAvailable(
    userId: string,
    deviceId: string,
    available: boolean,
  ): Promise<void> {
    const key = `${userId}:${deviceId}`;
    const rec = this.byKey.get(key);
    if (!rec) return Promise.resolve();
    this.byKey.set(key, {
      ...rec,
      randomChatAvailable: available,
      updatedAt: new Date(),
    });
    return Promise.resolve();
  }

  revoke(userId: string, deviceId: string): Promise<void> {
    const key = `${userId}:${deviceId}`;
    const rec = this.byKey.get(key);
    if (!rec) return Promise.resolve();
    const now = new Date();
    this.byKey.set(key, {
      ...rec,
      revoked: true,
      revokedAt: now,
      updatedAt: now,
    });
    return Promise.resolve();
  }
}

type StoredDeviceRecord = {
  userId: string;
  deviceId: string;
  platform: DevicePlatform;
  token?: string;
  wakeToken?: string;
  deviceName?: string;
  randomChatAvailable?: boolean;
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
    const nextWakeToken =
      typeof input.wakeToken === 'string'
        ? input.wakeToken
        : existing?.wakeToken;
    const nextDeviceName =
      typeof input.deviceName === 'string'
        ? input.deviceName
        : existing?.deviceName;

    const nextRandomChatAvailable =
      typeof input.randomChatAvailable === 'boolean'
        ? input.randomChatAvailable
        : existing?.randomChatAvailable;
    const nextRevoked =
      typeof input.revoked === 'boolean' ? input.revoked : existing?.revoked;
    const nextRevokedAtMs = input.revokedAt
      ? input.revokedAt.getTime()
      : existing?.revokedAtMs;

    const stored: StoredDeviceRecord = {
      userId: input.userId,
      deviceId: input.deviceId,
      platform: input.platform,
      token: nextToken,
      wakeToken: nextWakeToken,
      deviceName: nextDeviceName,
      randomChatAvailable: nextRandomChatAvailable,
      revoked: nextRevoked,
      revokedAtMs: nextRevokedAtMs,
      createdAtMs,
      updatedAtMs: nowMs,
      lastSeenAtMs: nowMs,
    };

    const refreshTtl = this.config.get('JWT_REFRESH_TTL_SEC', { infer: true });
    const ttlSec = Math.max(86_400, refreshTtl); // min 1 day

    this.logger.debug('redis device upsert', {
      userId: input.userId,
      deviceId: input.deviceId,
      platform: input.platform,
      hasToken: Boolean(nextToken),
      hasWakeToken: Boolean(nextWakeToken),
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
      wakeToken: stored.wakeToken,
      deviceName: stored.deviceName,
      randomChatAvailable: stored.randomChatAvailable,
      revoked: stored.revoked,
      revokedAt: stored.revokedAtMs ? new Date(stored.revokedAtMs) : undefined,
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

    let wakeToken = rec.wakeToken;
    if (!wakeToken) {
      wakeToken = mintWakeToken();
      await this.upsert({
        userId,
        deviceId,
        platform: rec.platform,
        token: rec.token,
        wakeToken,
        deviceName: rec.deviceName,
      });
    }

    return {
      platform: rec.platform,
      token: rec.token,
      wakeToken,
    };
  }

  async setRandomChatAvailable(
    userId: string,
    deviceId: string,
    available: boolean,
  ): Promise<void> {
    const rec = await this.getByUserDevice(userId, deviceId);
    if (!rec) return;

    await this.upsert({
      userId,
      deviceId,
      platform: rec.platform,
      token: rec.token,
      wakeToken: rec.wakeToken,
      deviceName: rec.deviceName,
      randomChatAvailable: available,
    });
  }

  async revoke(userId: string, deviceId: string): Promise<void> {
    const rec = await this.getByUserDevice(userId, deviceId);
    if (!rec) return;

    this.logger.log('device revoked', { userId, deviceId });

    await this.upsert({
      userId,
      deviceId,
      platform: rec.platform,
      token: rec.token,
      wakeToken: rec.wakeToken,
      deviceName: rec.deviceName,
      randomChatAvailable: rec.randomChatAvailable,
      revoked: true,
      revokedAt: new Date(),
    });
  }
}
