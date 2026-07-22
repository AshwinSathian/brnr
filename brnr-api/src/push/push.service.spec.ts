import { DevicePlatform } from '@brnr/contracts';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import {
  PUSH_DATA_KEYS,
  PUSH_DATA_VALUES,
  PUSH_NOTIFICATION_STRINGS,
} from '../common/constants/push.constants';
import { AppLogger } from '../common/logger/logger.service';
import { envSchema } from '../config/env.schema';
import {
  DeviceRepo,
  type PushTargetRecord,
} from '../devices/repos/device.repo';
import type { ChatRosterEntry } from '../presence/chat-roster.repo';
import { ChatRosterRepo } from '../presence/chat-roster.repo';
import { PresenceRegistry } from '../presence/presence.registry';
import { ApnsProvider } from './providers/apns.provider';
import { FcmProvider } from './providers/fcm.provider';
import type { PushWakeMessage } from './providers/push.types';
import { PushService } from './push.service';

class InMemoryDeviceRepoForTest implements DeviceRepo {
  private readonly byKey = new Map<string, PushTargetRecord>();

  upsert(): Promise<void> {
    return Promise.resolve();
  }

  getByUserDevice(): ReturnType<DeviceRepo['getByUserDevice']> {
    return Promise.resolve(null);
  }

  setPushTarget(userId: string, deviceId: string, rec: PushTargetRecord): void {
    this.byKey.set(`${userId}:${deviceId}`, rec);
  }

  getPushTarget(
    userId: string,
    deviceId: string,
  ): Promise<PushTargetRecord | null> {
    return Promise.resolve(this.byKey.get(`${userId}:${deviceId}`) ?? null);
  }

  revoke(): Promise<void> {
    return Promise.resolve();
  }
}

/** In-memory roster that implements the async ChatRosterRepo interface without Redis. */
class InMemoryRosterRepo {
  private readonly store = new Map<string, ChatRosterEntry>();

  async upsert(chatId: string, entry: ChatRosterEntry): Promise<void> {
    this.store.set(`${chatId}:${entry.participantId}`, entry);
  }

  async getByParticipantId(
    chatId: string,
    participantId: string,
  ): Promise<ChatRosterEntry | null> {
    return this.store.get(`${chatId}:${participantId}`) ?? null;
  }

  async markOffline(
    chatId: string,
    participantId: string,
    lastSeenAt: number,
  ): Promise<void> {
    const key = `${chatId}:${participantId}`;
    const entry = this.store.get(key);
    if (entry) this.store.set(key, { ...entry, lastSeenAt });
  }

  async list(chatId: string): Promise<ChatRosterEntry[]> {
    return Array.from(this.store.entries())
      .filter(([k]) => k.startsWith(`${chatId}:`))
      .map(([, v]) => v);
  }

  async listPublic(chatId: string) {
    const entries = await this.list(chatId);
    return entries.map((e) => ({
      participantId: e.participantId,
      joinedAt: e.joinedAt,
      lastSeenAt: e.lastSeenAt,
      e2eeBundleAvailable: e.e2eeBundleAvailable,
    }));
  }
}

class FakeFcmProvider {
  calls: PushWakeMessage[] = [];
  send(msg: PushWakeMessage): Promise<void> {
    this.calls.push(msg);
    return Promise.resolve();
  }
}

class FakeApnsProvider {
  calls: PushWakeMessage[] = [];
  send(msg: PushWakeMessage): Promise<void> {
    this.calls.push(msg);
    return Promise.resolve();
  }
}

function baseEnv(): void {
  process.env.NODE_ENV = 'test';
  process.env.JWT_ACCESS_SECRET = 'x'.repeat(32);
  process.env.JWT_REFRESH_SECRET = 'y'.repeat(32);
  process.env.REDIS_URL = 'redis://unused';
  process.env.REDIS_KEY_PREFIX = 'brnr:';
  process.env.REPORT_BUNDLE_ENCRYPTION_KEY = 'a'.repeat(64);
}

describe('Epic 4: Push wake-up only + presence offline detection', () => {
  it('invokes push when roster contains an offline target', async () => {
    baseEnv();
    process.env.PUSH_ENABLED = 'true';
    process.env.PUSH_TTL_SEC = '600';

    const mod = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: false,
          validate: (raw) => envSchema.parse(raw),
        }),
      ],
      providers: [
        AppLogger,
        PresenceRegistry,
        PushService,
        { provide: ChatRosterRepo, useClass: InMemoryRosterRepo },
        { provide: DeviceRepo, useClass: InMemoryDeviceRepoForTest },
        { provide: FcmProvider, useClass: FakeFcmProvider },
        { provide: ApnsProvider, useClass: FakeApnsProvider },
      ],
    }).compile();

    const presence = mod.get(PresenceRegistry);
    const roster = mod.get<InMemoryRosterRepo>(ChatRosterRepo);
    const devices = mod.get<InMemoryDeviceRepoForTest>(DeviceRepo);
    const push = mod.get(PushService);
    const fcm = mod.get<FakeFcmProvider>(FcmProvider);

    const chatId = '11111111-1111-1111-1111-111111111111';
    const senderParticipantId = 'senderParticipantId123';
    const recipientUserId = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
    const recipientDeviceId = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
    const recipientParticipantId = 'recipientParticipant123';

    devices.setPushTarget(recipientUserId, recipientDeviceId, {
      platform: DevicePlatform.Android,
      token: 'tok-recipient',
      wakeToken: 'wake-token-recipient',
    });

    await roster.upsert(chatId, {
      participantId: recipientParticipantId,
      joinedAt: Date.now(),
      e2eeBundleAvailable: false,
      userId: recipientUserId,
      deviceId: recipientDeviceId,
      platform: DevicePlatform.Android,
    });

    // Sender online, recipient offline
    presence.register({
      socketId: 'sock-sender',
      chatId,
      participantId: senderParticipantId,
    });

    const offlineTargets = await presence.getOfflineTargets(
      chatId,
      senderParticipantId,
    );
    expect(offlineTargets).toHaveLength(1);

    await push.wakeUpOfflineTargets(
      offlineTargets.map((t) => ({
        userId: t.userId,
        deviceId: t.deviceId,
        platform: t.platform,
      })),
    );

    expect(fcm.calls).toHaveLength(1);
    const msg = fcm.calls[0];

    expect(msg.notification.title).toBe(PUSH_NOTIFICATION_STRINGS.title);
    expect(msg.notification.body).toBe(PUSH_NOTIFICATION_STRINGS.body);

    expect(msg.data[PUSH_DATA_KEYS.type]).toBe(PUSH_DATA_VALUES.type);
    expect(msg.data[PUSH_DATA_KEYS.wakeToken]).toBe('wake-token-recipient');
    expect(Object.keys(msg.data).sort()).toEqual(
      [PUSH_DATA_KEYS.type, PUSH_DATA_KEYS.wakeToken].sort(),
    );

    // Must not include any message content / previews
    const serialized = JSON.stringify(msg);
    expect(serialized).not.toContain('ct');
    expect(serialized).not.toContain('cipher');
    expect(serialized).not.toContain(chatId);
    expect(serialized).not.toContain('messageId');
    expect(serialized).not.toContain('sender');
  });

  it('does not invoke push when target device is online', async () => {
    baseEnv();
    process.env.PUSH_ENABLED = 'true';

    const mod = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: false,
          validate: (raw) => envSchema.parse(raw),
        }),
      ],
      providers: [
        AppLogger,
        PresenceRegistry,
        PushService,
        { provide: ChatRosterRepo, useClass: InMemoryRosterRepo },
        { provide: DeviceRepo, useClass: InMemoryDeviceRepoForTest },
        { provide: FcmProvider, useClass: FakeFcmProvider },
        { provide: ApnsProvider, useClass: FakeApnsProvider },
      ],
    }).compile();

    const presence = mod.get(PresenceRegistry);
    const roster = mod.get<InMemoryRosterRepo>(ChatRosterRepo);
    const devices = mod.get<InMemoryDeviceRepoForTest>(DeviceRepo);
    const push = mod.get(PushService);
    const fcm = mod.get<FakeFcmProvider>(FcmProvider);

    const chatId = '11111111-1111-1111-1111-111111111111';
    const senderParticipantId = 'senderParticipantId123';
    const recipientUserId = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
    const recipientDeviceId = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
    const recipientParticipantId = 'recipientParticipant123';

    devices.setPushTarget(recipientUserId, recipientDeviceId, {
      platform: DevicePlatform.Android,
      token: 'tok-recipient',
      wakeToken: 'wake-token-recipient',
    });

    await roster.upsert(chatId, {
      participantId: recipientParticipantId,
      joinedAt: Date.now(),
      e2eeBundleAvailable: false,
      userId: recipientUserId,
      deviceId: recipientDeviceId,
      platform: DevicePlatform.Android,
    });

    // Both online
    presence.register({
      socketId: 'sock-sender',
      chatId,
      participantId: senderParticipantId,
    });
    presence.register({
      socketId: 'sock-recipient',
      chatId,
      participantId: recipientParticipantId,
    });

    const offlineTargets = await presence.getOfflineTargets(
      chatId,
      senderParticipantId,
    );
    expect(offlineTargets).toHaveLength(0);

    await push.wakeUpOfflineTargets(
      offlineTargets.map((t) => ({
        userId: t.userId,
        deviceId: t.deviceId,
        platform: t.platform,
      })),
    );

    expect(fcm.calls).toHaveLength(0);
  });

  it('when PUSH_ENABLED=false, push is a no-op', async () => {
    baseEnv();
    process.env.PUSH_ENABLED = 'false';
    process.env.PUSH_TTL_SEC = '600';

    const mod = await Test.createTestingModule({
      imports: [],
      providers: [
        AppLogger,
        PresenceRegistry,
        PushService,
        { provide: ChatRosterRepo, useClass: InMemoryRosterRepo },
        { provide: DeviceRepo, useClass: InMemoryDeviceRepoForTest },
        { provide: FcmProvider, useClass: FakeFcmProvider },
        { provide: ApnsProvider, useClass: FakeApnsProvider },
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) => {
              if (key === 'PUSH_ENABLED') return false;
              if (key === 'PUSH_TTL_SEC') return 600;
              return undefined;
            },
          },
        },
      ],
    }).compile();

    const presence = mod.get(PresenceRegistry);
    const roster = mod.get<InMemoryRosterRepo>(ChatRosterRepo);
    const devices = mod.get<InMemoryDeviceRepoForTest>(DeviceRepo);
    const push = mod.get(PushService);
    const fcm = mod.get<FakeFcmProvider>(FcmProvider);

    const chatId = '11111111-1111-1111-1111-111111111111';
    const senderParticipantId = 'senderParticipantId123';
    const recipientUserId = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
    const recipientDeviceId = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
    const recipientParticipantId = 'recipientParticipant123';

    devices.setPushTarget(recipientUserId, recipientDeviceId, {
      platform: DevicePlatform.Android,
      token: 'tok-recipient',
      wakeToken: 'wake-token-recipient',
    });

    await roster.upsert(chatId, {
      participantId: recipientParticipantId,
      joinedAt: Date.now(),
      e2eeBundleAvailable: false,
      userId: recipientUserId,
      deviceId: recipientDeviceId,
      platform: DevicePlatform.Android,
    });

    presence.register({
      socketId: 'sock-sender',
      chatId,
      participantId: senderParticipantId,
    });

    const offlineTargets = await presence.getOfflineTargets(
      chatId,
      senderParticipantId,
    );
    expect(offlineTargets).toHaveLength(1);

    await push.wakeUpOfflineTargets(
      offlineTargets.map((t) => ({
        userId: t.userId,
        deviceId: t.deviceId,
        platform: t.platform,
      })),
    );

    expect(fcm.calls).toHaveLength(0);
  });
});
