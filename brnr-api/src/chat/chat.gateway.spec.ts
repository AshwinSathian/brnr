import { ChatEvents, DevicePlatform } from '@brnr/contracts';
import { ChatGateway } from './chat.gateway';
import { ChatRosterRepo } from '../presence/chat-roster.repo';
import { PresenceRegistry } from '../presence/presence.registry';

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

describe('ChatGateway participant privacy', () => {
  function buildGateway() {
    const jwt = {
      verify: jest.fn().mockReturnValue({ sub: 'user-1' }),
    } as unknown as Mocked<{ verify: (token: string, opts: unknown) => unknown }>;

    const config = {
      get: jest.fn().mockReturnValue('secret'),
    } as unknown as Mocked<{ get: (key: string) => string }>;

    const devices = {
      getByUserDevice: jest
        .fn()
        .mockResolvedValue({ platform: DevicePlatform.Android }),
    } as unknown as Mocked<{
      getByUserDevice: (userId: string, deviceId: string) => Promise<{ platform: DevicePlatform }>;
    }>;

    const store = {
      ensureChatNotWiped: jest.fn().mockResolvedValue(undefined),
      sync: jest.fn().mockResolvedValue({ messages: [], tombstones: [] }),
    } as unknown as Mocked<{
      ensureChatNotWiped: (chatId: string) => Promise<void>;
      sync: (chatId: string, since: string | undefined, limit: number) => Promise<unknown>;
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

    const roster = new ChatRosterRepo();
    const presence = new PresenceRegistry(roster);

    const push = {
      wakeUpOfflineTargets: jest.fn().mockResolvedValue(undefined),
    } as unknown as Mocked<{
      wakeUpOfflineTargets: (payload: unknown, targets: unknown[]) => Promise<void>;
    }>;

    const gateway = new ChatGateway(
      jwt as any,
      config as any,
      devices as any,
      store as any,
      logger as any,
      presence,
      roster,
      push as any,
    );

    return {
      gateway,
      roster,
      presence,
    };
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

  it('routes keyshare only to recipient participant sockets', async () => {
    const { gateway, presence } = buildGateway();
    const serverEmit = jest.fn();
    const serverTo = jest.fn().mockReturnValue({ emit: serverEmit });
    gateway.server = { to: serverTo } as any;

    presence.register({
      socketId: 'sock-recipient-1',
      chatId: 'a1b2c3d4e5f6',
      participantId: 'recipientParticipant1',
    });
    presence.register({
      socketId: 'sock-recipient-2',
      chatId: 'a1b2c3d4e5f6',
      participantId: 'recipientParticipant1',
    });

    const client = createFakeSocket({
      data: {
        chatId: 'a1b2c3d4e5f6',
        participantId: 'senderParticipant123',
      },
    });

    await gateway.onKeyShare(client, {
      v: 1,
      chatId: 'a1b2c3d4e5f6',
      fromParticipantId: 'senderParticipant123',
      toParticipantId: 'recipientParticipant1',
      senderIdentityBoxPkB64: 'A'.repeat(32),
      recipientSignedPrekeyBoxPkB64: 'B'.repeat(32),
      createdAt: new Date().toISOString(),
      items: [
        {
          chatEpoch: 1,
          senderDeviceId: '00000000-0000-4000-8000-000000000001',
          senderKeyId: 'sender-key-1',
          nonceB64: 'N'.repeat(16),
          ciphertextB64: 'C'.repeat(16),
        },
      ],
    });

    expect(serverTo).toHaveBeenCalledWith('sock-recipient-1');
    expect(serverTo).toHaveBeenCalledWith('sock-recipient-2');
    expect(serverEmit).toHaveBeenCalledTimes(2);
    for (const call of serverEmit.mock.calls) {
      expect(call[0]).toBe(ChatEvents.KeyShare);
      expect(call[1]).toMatchObject({
        fromParticipantId: 'senderParticipant123',
        toParticipantId: 'recipientParticipant1',
      });
    }
  });
});
