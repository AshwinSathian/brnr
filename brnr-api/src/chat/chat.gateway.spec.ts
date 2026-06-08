/* eslint-disable @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */
import { ChatEvents, DevicePlatform } from '@brnr/contracts';
import type { ChatRosterEntry } from '../presence/chat-roster.repo';
import { PresenceRegistry } from '../presence/presence.registry';
import { ChatGateway } from './chat.gateway';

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

describe('ChatGateway participant privacy', () => {
  function buildGateway() {
    const jwt = {
      verify: jest.fn().mockReturnValue({ sub: 'user-1' }),
    } as unknown as Mocked<{
      verify: (token: string, opts: unknown) => unknown;
    }>;

    const config = {
      get: jest.fn().mockReturnValue('secret'),
    } as unknown as Mocked<{ get: (key: string) => string }>;

    const devices = {
      getByUserDevice: jest
        .fn()
        .mockResolvedValue({ platform: DevicePlatform.Android }),
    } as unknown as Mocked<{
      getByUserDevice: (
        userId: string,
        deviceId: string,
      ) => Promise<{ platform: DevicePlatform }>;
    }>;

    const store = {
      ensureChatNotWiped: jest.fn().mockResolvedValue(undefined),
      sync: jest.fn().mockResolvedValue({ messages: [], tombstones: [] }),
    } as unknown as Mocked<{
      ensureChatNotWiped: (chatId: string) => Promise<void>;
      sync: (
        chatId: string,
        since: string | undefined,
        limit: number,
      ) => Promise<unknown>;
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

    const metrics = {
      wsConnectionsActive: { inc: jest.fn(), dec: jest.fn() },
      messagesSentTotal: { inc: jest.fn() },
      wipesTotal: { inc: jest.fn() },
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
      metrics as any,
    );

    return { gateway, roster, presence, prekeyRepo };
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
      v: 2,
      chatId: 'a1b2c3d4e5f6',
      participantId: 'publisherParticipant1',
      bundle: {
        v: 1,
        deviceId: '00000000-0000-4000-8000-000000000001',
        identitySignPkB64: 'A'.repeat(32),
        identityBoxPkB64: 'B'.repeat(32),
        signedPrekeyBoxPkB64: 'C'.repeat(32),
        signedPrekeySigB64: 'D'.repeat(32),
        createdAt: new Date().toISOString(),
        capabilities: { supportsE2EEv2: true },
      },
    });

    await gateway.onPrekeyBundleRequest(requester, {
      v: 2,
      chatId: 'a1b2c3d4e5f6',
      requesterParticipantId: 'requesterParticipant1',
      targetParticipantId: 'publisherParticipant1',
    });

    const responseCall = (requester.emit as jest.Mock).mock.calls.find(
      (call) => call[0] === ChatEvents.PrekeyBundleResponse,
    );
    expect(responseCall).toBeDefined();
    expect(responseCall?.[1]).toMatchObject({
      v: 2,
      chatId: 'a1b2c3d4e5f6',
      requesterParticipantId: 'requesterParticipant1',
      targetParticipantId: 'publisherParticipant1',
      found: true,
    });
  });
});
