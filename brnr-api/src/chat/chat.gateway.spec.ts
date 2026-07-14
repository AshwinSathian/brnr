/* eslint-disable @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */
import {
  ChatEvents,
  DevicePlatform,
  DEVICE_BUNDLE_SIG_PAYLOAD_TAG,
} from '@brnr/contracts';
import type { DeviceKeyBundleV1 } from '@brnr/contracts';
import { signDeviceBundlePayload } from '@brnr/crypto';
import nacl from 'tweetnacl';
import * as naclUtil from 'tweetnacl-util';
import { InMemoryDeviceRepo } from '../devices/repos/device.repo';
import { ChatFrozenError } from '../messages/message-store.service';
import type { ChatRosterEntry } from '../presence/chat-roster.repo';
import { PresenceRegistry } from '../presence/presence.registry';
import { ChatGateway } from './chat.gateway';

function b64(bytes: Uint8Array): string {
  return naclUtil.encodeBase64(bytes);
}

function makeSignedBundle(deviceId: string): DeviceKeyBundleV1 {
  const signKp = nacl.sign.keyPair();
  const fields = {
    v: 1 as const,
    deviceId,
    identitySignPkB64: b64(signKp.publicKey),
    identityBoxPkB64: b64(nacl.box.keyPair().publicKey),
    signedPrekeyBoxPkB64: b64(nacl.box.keyPair().publicKey),
    createdAt: new Date().toISOString(),
  };
  const sig = signDeviceBundlePayload(fields, b64(signKp.secretKey));
  return {
    ...fields,
    bundleSigPayloadV: DEVICE_BUNDLE_SIG_PAYLOAD_TAG,
    signedPrekeySigB64: sig,
  };
}

type Mocked<T> = {
  [K in keyof T]: jest.Mock;
};

function createFakeSocket(overrides?: Partial<Record<string, unknown>>): any {
  return {
    id: 'sock-1',
    nsp: { name: '/chat' },
    handshake: { address: '127.0.0.1' },
    data: {},
    emit: jest.fn(),
    join: jest.fn().mockResolvedValue(undefined),
    disconnect: jest.fn(),
    to: jest.fn().mockReturnValue({ emit: jest.fn() }),
    ...(overrides ?? {}),
  };
}

/** Minimal in-memory roster that satisfies the async ChatRosterRepo interface. */
function createMockRoster() {
  const store = new Map<string, ChatRosterEntry>();

  return {
    upsert: jest
      .fn()
      .mockImplementation(async (chatId: string, entry: ChatRosterEntry) => {
        store.set(`${chatId}:${entry.participantId}`, entry);
      }),
    getByParticipantId: jest
      .fn()
      .mockImplementation(
        async (chatId: string, participantId: string) =>
          store.get(`${chatId}:${participantId}`) ?? null,
      ),
    list: jest
      .fn()
      .mockImplementation(async (chatId: string) =>
        Array.from(store.values()).filter(
          (e) => e.participantId.startsWith('p') || chatId,
        ),
      ),
    listPublic: jest.fn().mockImplementation(async (chatId: string) => {
      const entries = Array.from(store.values());
      return entries.map((e) => ({
        participantId: e.participantId,
        joinedAt: e.joinedAt,
        lastSeenAt: e.lastSeenAt,
        e2eeBundleAvailable: e.e2eeBundleAvailable,
      }));
    }),
    markOffline: jest.fn().mockResolvedValue(undefined),
    _store: store,
  };
}

/** Minimal in-memory prekey repo that satisfies the async PrekeyBundleRepo interface. */
function createMockPrekeyRepo() {
  const store = new Map<string, { bundle: unknown; createdAtMs: number }>();
  return {
    upsert: jest
      .fn()
      .mockImplementation(
        async (chatId: string, participantId: string, bundle: unknown) => {
          store.set(`${chatId}:${participantId}`, {
            bundle,
            createdAtMs: Date.now(),
          });
        },
      ),
    get: jest
      .fn()
      .mockImplementation(
        async (chatId: string, participantId: string) =>
          store.get(`${chatId}:${participantId}`) ?? null,
      ),
    delete: jest.fn().mockResolvedValue(undefined),
  };
}

/** Minimal in-memory OTP repo that satisfies the async OneTimePrekeyRepo interface. */
function createMockOtpRepo() {
  const store = new Map<
    string,
    Array<{ otpKeyId: string; otpPubKeyB64: string }>
  >();
  return {
    publish: jest
      .fn()
      .mockImplementation(
        async (
          chatId: string,
          participantId: string,
          otps: Array<{ otpKeyId: string; otpPubKeyB64: string }>,
        ) => {
          const key = `${chatId}:${participantId}`;
          store.set(key, [...(store.get(key) ?? []), ...otps]);
        },
      ),
    popOne: jest
      .fn()
      .mockImplementation(async (chatId: string, participantId: string) => {
        const key = `${chatId}:${participantId}`;
        const list = store.get(key) ?? [];
        const next = list.shift() ?? null;
        store.set(key, list);
        return next;
      }),
    count: jest
      .fn()
      .mockImplementation(
        async (chatId: string, participantId: string) =>
          (store.get(`${chatId}:${participantId}`) ?? []).length,
      ),
    _store: store,
  };
}

describe('ChatGateway participant privacy', () => {
  function buildGateway(overrides?: { devices?: unknown }) {
    const jwt = {
      verify: jest.fn().mockReturnValue({ sub: 'user-1' }),
    } as unknown as Mocked<{
      verify: (token: string, opts: unknown) => unknown;
    }>;

    const config = {
      get: jest.fn().mockReturnValue('secret'),
    } as unknown as Mocked<{ get: (key: string) => string }>;

    const devices =
      overrides?.devices ??
      ({
        getByUserDevice: jest
          .fn()
          .mockResolvedValue({ platform: DevicePlatform.Android }),
      } as unknown as Mocked<{
        getByUserDevice: (
          userId: string,
          deviceId: string,
        ) => Promise<{ platform: DevicePlatform }>;
      }>);

    const store = {
      ensureChatNotWiped: jest.fn().mockResolvedValue(undefined),
      isChatFrozen: jest.fn().mockResolvedValue(false),
      sync: jest.fn().mockResolvedValue({ messages: [], tombstones: [] }),
      putMessage: jest.fn().mockResolvedValue({ ttlSec: 3600 }),
    } as unknown as Mocked<{
      ensureChatNotWiped: (chatId: string) => Promise<void>;
      isChatFrozen: (chatId: string) => Promise<boolean>;
      sync: (
        chatId: string,
        since: string | undefined,
        limit: number,
      ) => Promise<unknown>;
      putMessage: (envelope: unknown, opts?: unknown) => Promise<unknown>;
    }>;

    const logger = {
      log: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    } as unknown as Mocked<{
      log: (...args: unknown[]) => void;
      warn: (...args: unknown[]) => void;
      error: (...args: unknown[]) => void;
      debug: (...args: unknown[]) => void;
    }>;

    const roster = createMockRoster();
    const presence = new PresenceRegistry(roster as any);

    const push = {
      wakeUpOfflineTargets: jest.fn().mockResolvedValue(undefined),
    } as unknown as Mocked<{
      wakeUpOfflineTargets: (targets: unknown[]) => Promise<void>;
    }>;

    const prekeyRepo = createMockPrekeyRepo();
    const otpRepo = createMockOtpRepo();

    const metrics = {
      wsConnectionsActive: { inc: jest.fn(), dec: jest.fn() },
      messagesSentTotal: { inc: jest.fn() },
      wipesTotal: { inc: jest.fn() },
      e2eeOpkMissingTotal: { inc: jest.fn() },
    };

    const gateway = new ChatGateway(
      jwt as any,
      config as any,
      devices as any,
      store as any,
      logger as any,
      presence,
      roster as any,
      push as any,
      prekeyRepo as any,
      otpRepo as any,
      metrics as any,
      {} as any, // redis — unused by the flows exercised in this suite
    );

    return { gateway, roster, presence, prekeyRepo, otpRepo, metrics, store };
  }

  it('emits server hello roster without stable identity fields', async () => {
    const { gateway } = buildGateway();
    const client = createFakeSocket();

    await gateway.onClientHello(client, {
      accessToken: 'token',
      deviceId: '00000000-0000-4000-8000-000000000001',
      chatId: 'a1b2c3d4e5f6',
      participantId: 'pAbCdEfGhIjKlMn1',
    });

    const helloCall = (client.emit as jest.Mock).mock.calls.find(
      (call) => call[0] === ChatEvents.ServerHello,
    );

    expect(helloCall).toBeDefined();
    const payload = helloCall?.[1] as Record<string, unknown>;
    const roster = payload.roster as Array<Record<string, unknown>>;

    expect(payload.self).toMatchObject({
      participantId: 'pAbCdEfGhIjKlMn1',
      e2eeBundleAvailable: false,
    });
    expect(Array.isArray(roster)).toBe(true);
    expect(roster).toHaveLength(1);
    expect(roster[0]).toMatchObject({ participantId: 'pAbCdEfGhIjKlMn1' });
    expect(roster[0]).not.toHaveProperty('userId');
    expect(roster[0]).not.toHaveProperty('deviceId');
    expect(roster[0]).not.toHaveProperty('platform');
    expect(roster[0]).not.toHaveProperty('e2eeDeviceBundle');
  });

  it('responds to prekey bundle requests from Redis-backed relay cache', async () => {
    const { gateway } = buildGateway();
    const publisher = createFakeSocket({
      data: {
        chatId: 'a1b2c3d4e5f6',
        participantId: 'publisherParticipant1',
      },
    });
    const requester = createFakeSocket({
      id: 'sock-2',
      data: {
        chatId: 'a1b2c3d4e5f6',
        participantId: 'requesterParticipant1',
      },
    });

    await gateway.onPrekeyBundlePublish(publisher, {
      v: 1,
      chatId: 'a1b2c3d4e5f6',
      participantId: 'publisherParticipant1',
      bundle: makeSignedBundle('00000000-0000-4000-8000-000000000001'),
    });

    await gateway.onPrekeyBundleRequest(requester, {
      v: 1,
      chatId: 'a1b2c3d4e5f6',
      requesterParticipantId: 'requesterParticipant1',
      targetParticipantId: 'publisherParticipant1',
    });

    const responseCall = (requester.emit as jest.Mock).mock.calls.find(
      (call) => call[0] === ChatEvents.PrekeyBundleResponse,
    );
    expect(responseCall).toBeDefined();
    expect(responseCall?.[1]).toMatchObject({
      v: 1,
      chatId: 'a1b2c3d4e5f6',
      requesterParticipantId: 'requesterParticipant1',
      targetParticipantId: 'publisherParticipant1',
      found: true,
    });
  });

  it('M-1: rejects a prekey bundle with an invalid signature before it ever reaches PrekeyBundleRepo.upsert', async () => {
    const { gateway, prekeyRepo } = buildGateway();
    const publisher = createFakeSocket({
      data: {
        chatId: 'a1b2c3d4e5f6',
        participantId: 'publisherParticipant1',
      },
    });

    const validBundle = makeSignedBundle(
      '00000000-0000-4000-8000-000000000002',
    );
    const tamperedBundle: DeviceKeyBundleV1 = {
      ...validBundle,
      // Swap in a different signed-prekey after the signature was computed
      // — the signature no longer matches the bundle's own fields.
      signedPrekeyBoxPkB64: b64(nacl.box.keyPair().publicKey),
    };

    await gateway.onPrekeyBundlePublish(publisher, {
      v: 1,
      chatId: 'a1b2c3d4e5f6',
      participantId: 'publisherParticipant1',
      bundle: tamperedBundle,
    });

    expect(prekeyRepo.upsert).not.toHaveBeenCalled();
    const errorCall = (publisher.emit as jest.Mock).mock.calls.find(
      (call) => call[0] === ChatEvents.Error,
    );
    expect(errorCall).toBeDefined();
    expect(errorCall?.[1]).toMatchObject({ code: 'BAD_PAYLOAD' });
  });

  it('L-1: a revoked device is rejected with DEVICE_NOT_REGISTERED even though it was previously registered', async () => {
    const deviceRepo = new InMemoryDeviceRepo();
    await deviceRepo.upsert({
      userId: 'user-1',
      deviceId: '00000000-0000-4000-8000-000000000001',
      platform: DevicePlatform.Android,
    });
    await deviceRepo.upsert({
      userId: 'user-1',
      deviceId: '00000000-0000-4000-8000-000000000002',
      platform: DevicePlatform.Ios,
    });

    // Sanity check: both devices work before revocation.
    const { gateway: gatewayBefore } = buildGateway({ devices: deviceRepo });
    const clientBefore = createFakeSocket();
    await gatewayBefore.onClientHello(clientBefore, {
      accessToken: 'token',
      deviceId: '00000000-0000-4000-8000-000000000001',
      chatId: 'a1b2c3d4e5f6',
      participantId: 'pAbCdEfGhIjKlMn1',
    });
    expect(
      (clientBefore.emit as jest.Mock).mock.calls.some(
        (call) => call[0] === ChatEvents.ServerHello,
      ),
    ).toBe(true);

    await deviceRepo.revoke('user-1', '00000000-0000-4000-8000-000000000001');

    const { gateway } = buildGateway({ devices: deviceRepo });
    const client = createFakeSocket();
    await gateway.onClientHello(client, {
      accessToken: 'token',
      deviceId: '00000000-0000-4000-8000-000000000001',
      chatId: 'a1b2c3d4e5f6',
      participantId: 'pAbCdEfGhIjKlMn1',
    });

    const errorCall = (client.emit as jest.Mock).mock.calls.find(
      (call) => call[0] === ChatEvents.Error,
    );
    expect(errorCall).toBeDefined();
    expect(errorCall?.[1]).toMatchObject({ code: 'DEVICE_NOT_REGISTERED' });
    expect(client.disconnect).toHaveBeenCalled();

    // The other (non-revoked) device on the same account is unaffected.
    const { gateway: gatewayOther } = buildGateway({ devices: deviceRepo });
    const clientOther = createFakeSocket({ id: 'sock-other' });
    await gatewayOther.onClientHello(clientOther, {
      accessToken: 'token',
      deviceId: '00000000-0000-4000-8000-000000000002',
      chatId: 'a1b2c3d4e5f6',
      participantId: 'pAbCdEfGhIjKlMn2',
    });
    expect(
      (clientOther.emit as jest.Mock).mock.calls.some(
        (call) => call[0] === ChatEvents.ServerHello,
      ),
    ).toBe(true);
  });

  it('rejects ClientHello on a frozen (blocked) chat with CHAT_FROZEN and disconnects', async () => {
    const { gateway, store } = buildGateway();
    store.isChatFrozen.mockResolvedValue(true);
    const client = createFakeSocket();

    await gateway.onClientHello(client, {
      accessToken: 'token',
      deviceId: '00000000-0000-4000-8000-000000000001',
      chatId: 'a1b2c3d4e5f6',
      participantId: 'pAbCdEfGhIjKlMn1',
    });

    const errorCall = (client.emit as jest.Mock).mock.calls.find(
      (call) => call[0] === ChatEvents.Error,
    );
    expect(errorCall).toBeDefined();
    expect(errorCall?.[1]).toMatchObject({ code: 'CHAT_FROZEN' });
    expect(client.disconnect).toHaveBeenCalled();

    const helloCall = (client.emit as jest.Mock).mock.calls.find(
      (call) => call[0] === ChatEvents.ServerHello,
    );
    expect(helloCall).toBeUndefined();
  });

  it('rejects SendMessage on a frozen (blocked) chat with CHAT_FROZEN', async () => {
    const { gateway, store } = buildGateway();
    const client = createFakeSocket({
      data: {
        userId: 'user-1',
        deviceId: '00000000-0000-4000-8000-000000000001',
        participantId: 'pAbCdEfGhIjKlMn1',
        chatId: 'a1b2c3d4e5f6',
      },
    });

    store.putMessage.mockRejectedValue(new ChatFrozenError('a1b2c3d4e5f6'));

    const ack = jest.fn();
    await gateway.onSendMessage(
      client,
      {
        chatId: 'a1b2c3d4e5f6',
        createdAt: new Date().toISOString(),
        body: 'hello',
      },
      ack,
    );

    expect(ack).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'CHAT_FROZEN' }),
    );
    const errorCall = (client.emit as jest.Mock).mock.calls.find(
      (call) => call[0] === ChatEvents.Error,
    );
    expect(errorCall).toBeDefined();
    expect(errorCall?.[1]).toMatchObject({ code: 'CHAT_FROZEN' });
  });
});
