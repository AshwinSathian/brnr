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

export abstract class DeviceRepo {
  abstract upsert(
    input: Omit<DeviceRecord, 'createdAt' | 'updatedAt' | 'lastSeenAt'>,
  ): void;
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
}

// TODO(Epic later): replace with Postgres/Prisma (unique on userId+deviceId, indexed lastSeenAt).
