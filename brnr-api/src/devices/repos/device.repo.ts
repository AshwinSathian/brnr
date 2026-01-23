import { DevicePlatform } from '@brnr/contracts';
import { Injectable } from '@nestjs/common';

export type DeviceRecord = {
  userId: string; // UUID
  deviceId: string; // UUID
  platform: DevicePlatform;
  token: string; // store carefully (never log)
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
  ): void;

  /**
   * Read-only lookup used for socket device binding.
   * Privacy: do not log or expose device token.
   */
  abstract getByUserDevice(
    userId: string,
    deviceId: string,
  ): DeviceRecord | null;

  /**
   * Push delivery lookup (Epic 4).
   * Privacy: never log token.
   */
  abstract getPushTarget(
    userId: string,
    deviceId: string,
  ): PushTargetRecord | null;
}

@Injectable()
export class InMemoryDeviceRepo implements DeviceRepo {
  private readonly byKey = new Map<string, DeviceRecord>();

  upsert(
    input: Omit<DeviceRecord, 'createdAt' | 'updatedAt' | 'lastSeenAt'>,
  ): void {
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

    this.byKey.set(key, {
      ...existing,
      platform: input.platform,
      token: input.token,
      deviceName: input.deviceName,
      updatedAt: now,
      lastSeenAt: now,
    });
  }

  getByUserDevice(userId: string, deviceId: string): DeviceRecord | null {
    const key = `${userId}:${deviceId}`;
    return this.byKey.get(key) ?? null;
  }

  getPushTarget(userId: string, deviceId: string): PushTargetRecord | null {
    const rec = this.getByUserDevice(userId, deviceId);
    if (!rec) return null;
    return { platform: rec.platform, token: rec.token };
  }
}

// TODO(Epic later): replace with Postgres/Prisma (unique on userId+deviceId, indexed lastSeenAt).
