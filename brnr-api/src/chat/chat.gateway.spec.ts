/* eslint-disable @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return */
import {
  ChatEvents,
  DevicePlatform,
  MAX_E2EE_BODY_BYTES,
} from '@brnr/contracts';
import { createE2ee, LIMITS, SUITES } from '@brnr/e2ee';
import { Writable } from 'node:stream';
import { AppLogger } from '../common/logger/logger.service';
import { InMemoryDeviceRepo } from '../devices/repos/device.repo';
import { ChatFrozenError } from '../messages/message-store.service';
import type { ChatRosterEntry } from '../presence/chat-roster.repo';
import { PresenceRegistry } from '../presence/presence.registry';
import { ChatGateway } from './chat.gateway';

const lib = createE2ee();
const CHAT = 'a1b2c3d4e5f6';
const DEV_A = '00000000-0000-4000-8000-000000000001';
const DEV_B = '00000000-0000-4000-8000-000000000002';

function makeDevice(deviceId: string) {
  const device = lib.generateDeviceIdentity(deviceId);
  const spk = lib.generateSignedPrekey(device, 1);
  return { device, spk, bundle: lib.buildDeviceBundle({ device, spk }) };
}

/** A canonical v2 message from DEV_A to DEV_B in CHAT, as the client sends it. */
function makeE2eeBody(senderDeviceId = DEV_A): string {
  const a = lib.generateDeviceIdentity(senderDeviceId);
  const b = makeDevice(DEV_B);
  const state = lib.initiateSession({
    conversationId: CHAT,
    self: a,
    peerBundle: b.bundle,
  });
  const { message } = lib.encrypt({
    state,
    plaintext: new TextEncoder().encode('hi'),
    ad: { conversationId: CHAT, senderDeviceId, suite: SUITES[0], v: 2 },
  });
  return lib.canonicalJson(message);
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
    once: jest.fn(),
    to: jest.fn().mockReturnValue({ emit: jest.fn() }),
    ...(overrides ?? {}),
  };
}

/** Counts rate-limit hits the way the INCR + PEXPIRE script does (no expiry). */
function createFakeRedis() {
  const counts = new Map<string, number>();
  return {
    eval: jest.fn(async (_script: string, keys: string[]) => {
      const n = (counts.get(keys[0]) ?? 0) + 1;
      counts.set(keys[0], n);
      return n;
    }),
    _counts: counts,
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
    listPublic: jest.fn().mockImplementation(async (_chatId: string) => {
      const entries = Array.from(store.values());
      return entries.map((e) => ({
        participantId: e.participantId,
        joinedAt: e.joinedAt,
        lastSeenAt: e.lastSeenAt,
        e2eeBundleAvailable: e.e2eeBundleAvailable,
      }));
    }),
    markOffline: jest.fn().mockResolvedValue(undefined),
    setNickname: jest
      .fn()
      .mockImplementation(
        async (chatId: string, participantId: string, nickname: string) => {
          const k = `${chatId}:${participantId}`;
          const existing = store.get(k);
          if (!existing) return;
          store.set(k, { ...existing, nickname });
        },
      ),
    _store: store,
  };
}

/** Minimal in-memory prekey repo that satisfies the async PrekeyBundleRepo interface. */
function createMockPrekeyRepo() {
  const store = new Map<string, { bundle: unknown; createdAtMs: number }>();
  const waiters = new Map<string, string>();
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
    markWaiting: jest
      .fn()
      .mockImplementation(
        async (chatId: string, target: string, requester: string) => {
          waiters.set(`${chatId}:${target}`, requester);
        },
      ),
    takeWaiting: jest
      .fn()
      .mockImplementation(async (chatId: string, target: string) => {
        const key = `${chatId}:${target}`;
        const requester = waiters.get(key) ?? null;
        waiters.delete(key);
        return requester;
      }),
  };
}

/** Minimal in-memory OTP repo that satisfies the async OneTimePrekeyRepo interface. */
function createMockOtpRepo() {
  const store = new Map<string, Array<{ otpId: number; pk: string }>>();
  return {
    publish: jest
      .fn()
      .mockImplementation(
        async (
          chatId: string,
          participantId: string,
          otps: Array<{ otpId: number; pk: string }>,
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
  function buildGateway(overrides?: {
    devices?: unknown;
    roster?: ReturnType<typeof createMockRoster>;
    jwtSub?: string;
    redis?: unknown;
    logger?: unknown;
  }) {
    const jwt = {
      verify: jest.fn().mockReturnValue({ sub: overrides?.jwtSub ?? 'user-1' }),
    } as unknown as Mocked<{
      verify: (token: string, opts: unknown) => unknown;
    }>;

    const config = {
      get: jest.fn().mockReturnValue('secret'),
    } as unknown as Mocked<{ get: (key: string) => string }>;

    const devices = overrides?.devices ?? {
      getByUserDevice: jest
        .fn()
        .mockResolvedValue({ platform: DevicePlatform.Android }),
    };

    const store = {
      ensureChatNotWiped: jest.fn().mockResolvedValue(undefined),
      isChatFrozen: jest.fn().mockResolvedValue(false),
      sync: jest.fn().mockResolvedValue({ messages: [], tombstones: [] }),
      putMessage: jest.fn().mockResolvedValue({ ttlSec: 3600 }),
      getChatTtlOption: jest.fn().mockResolvedValue('1h'),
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

    const logger = overrides?.logger ?? {
      log: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    };

    const roster = overrides?.roster ?? createMockRoster();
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
      (overrides?.redis ?? createFakeRedis()) as any,
    );

    return { gateway, roster, presence, prekeyRepo, otpRepo, metrics, store };
  }

  describe('WS rate limits by real client IP', () => {
    const fromIp = (ip: string, id: string) =>
      createFakeSocket({
        id,
        handshake: {
          address: '127.0.0.1',
          headers: { 'cf-connecting-ip': ip },
        },
      });

    it('refuses the 21st hello from one IP across 21 new sockets', async () => {
      const { gateway } = buildGateway();
      const reasons: unknown[] = [];
      for (let i = 0; i < 21; i++) {
        const sock = fromIp('1.1.1.1', `s${i}`);
        await gateway.onClientHello(sock, {});
        gateway.handleDisconnect(sock); // no eviction on disconnect
        reasons.push(sock.data.disconnectReason);
      }
      expect(reasons.slice(0, 20)).not.toContain('hello_rate_limited');
      expect(reasons[20]).toBe('hello_rate_limited');

      const other = fromIp('2.2.2.2', 'other');
      await gateway.onClientHello(other, {});
      expect(other.data.disconnectReason).not.toBe('hello_rate_limited');
    });

    it('refuses the 31st socket connection from one IP within a minute', async () => {
      jest.useFakeTimers(); // handleConnection arms a 10 s hello timeout
      const { gateway } = buildGateway();
      const socks = Array.from({ length: 31 }, (_, i) =>
        fromIp('1.1.1.1', `c${i}`),
      );
      for (const sock of socks) await gateway.handleConnection(sock);
      expect(socks[29].disconnect).not.toHaveBeenCalled();
      expect(socks[30].data.disconnectReason).toBe('connect_rate_limited');
      jest.useRealTimers();
    });

    it('fails open quickly when Redis hangs, with the hello timeout armed', async () => {
      jest.useFakeTimers();
      const { gateway } = buildGateway({
        redis: { eval: jest.fn(() => new Promise(() => {})) },
      });
      const sock = fromIp('1.1.1.1', 'hang');
      const done = gateway.handleConnection(sock);
      await jest.advanceTimersByTimeAsync(300);
      await done;
      expect(sock.disconnect).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(10_000);
      expect(sock.data.disconnectReason).toBe('hello_timeout');
      jest.useRealTimers();
    });

    it('keeps limiting in-process when Redis is unavailable', async () => {
      jest.useFakeTimers();
      const { gateway } = buildGateway({
        redis: { eval: jest.fn().mockRejectedValue(new Error('down')) },
      });
      const socks = Array.from({ length: 31 }, (_, i) =>
        fromIp('3.3.3.3', `d${i}`),
      );
      for (const sock of socks) await gateway.handleConnection(sock);
      expect(socks[29].disconnect).not.toHaveBeenCalled();
      expect(socks[30].data.disconnectReason).toBe('connect_rate_limited');
      jest.useRealTimers();
    });
  });

  it('never writes a chat code to the logs during a hello', async () => {
    let out = '';
    const sink = new Writable({
      write(chunk: Buffer, _enc, cb) {
        out += chunk.toString();
        cb();
      },
    });
    const { gateway } = buildGateway({ logger: new AppLogger(sink) });
    const client = createFakeSocket();
    await gateway.onClientHello(client, {
      accessToken: 'token',
      e2eeProtocol: 2,
      deviceId: DEV_A,
      chatId: CHAT,
      participantId: 'pAbCdEfGhIjKlMn1',
    });
    gateway.handleDisconnect(client);
    await new Promise((r) => setImmediate(r));

    expect(out).toContain('ws_disconnected');
    expect(out).toContain('"cid":');
    expect(out).not.toContain(CHAT);
  });

  describe('panic wipe', () => {
    function wired() {
      const built = buildGateway();
      const order: string[] = [];
      const peer = { disconnect: jest.fn(() => order.push('disconnect')) };
      (built.gateway as any).server = {
        to: () => ({ emit: (ev: string) => order.push(`emit:${ev}`) }),
        in: () => ({ fetchSockets: async () => [peer] }),
      };
      let wiped = false;
      Object.assign(built.store, {
        isChatWiped: jest.fn(async () => wiped),
        panicWipe: jest.fn(async () => {
          wiped = true;
        }),
      });
      const client = createFakeSocket({
        data: { chatId: CHAT, deviceId: DEV_A, participantId: 'p1' },
      });
      const ack = jest.fn((x: unknown) =>
        order.push(`ack:${JSON.stringify(x)}`),
      );
      return { ...built, order, client, ack };
    }

    it('acks before telling the room and disconnecting it', async () => {
      const { gateway, order, client, ack } = wired();
      await gateway.onPanicWipe(client, ack);
      expect(order).toEqual([
        'ack:{"ok":true}',
        `emit:${ChatEvents.ChatWiped}`,
        'disconnect',
      ]);
    });

    it('is idempotent: a second wipe acks ok without wiping again', async () => {
      const { gateway, store, client, ack, order } = wired();
      await gateway.onPanicWipe(client, ack);
      await gateway.onPanicWipe(client, ack);
      expect(ack).toHaveBeenLastCalledWith({ ok: true });
      expect((store as any).panicWipe).toHaveBeenCalledTimes(1);
      // The retry still tells the room, in case the first attempt died early.
      expect(
        order.filter((e) => e === `emit:${ChatEvents.ChatWiped}`),
      ).toHaveLength(2);
    });
  });

  it('emits server hello roster without stable identity fields', async () => {
    const { gateway } = buildGateway();
    const client = createFakeSocket();

    await gateway.onClientHello(client, {
      accessToken: 'token',
      e2eeProtocol: 2,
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

  const publisherSocket = () =>
    createFakeSocket({
      data: {
        chatId: CHAT,
        participantId: 'publisherParticipant1',
        deviceId: DEV_A,
      },
    });
  const requesterSocket = () =>
    createFakeSocket({
      id: 'sock-2',
      data: {
        chatId: CHAT,
        participantId: 'requesterParticipant1',
        deviceId: DEV_B,
      },
    });
  const lastEmit = (sock: any, event: string) =>
    (sock.emit as jest.Mock).mock.calls
      .filter((c) => c[0] === event)
      .at(-1)?.[1];

  it('responds to prekey bundle requests with the verified v2 bundle and a popped OTP', async () => {
    const { gateway } = buildGateway();
    const publisher = publisherSocket();
    const requester = requesterSocket();
    const { bundle } = makeDevice(DEV_A);
    const [otp] = lib.generateOneTimePrekeys(1, 1);

    await gateway.onPrekeyBundlePublish(publisher, {
      v: 2,
      chatId: CHAT,
      participantId: 'publisherParticipant1',
      bundle,
    });
    await gateway.onOneTimePrekeysPublish(publisher, {
      v: 2,
      chatId: CHAT,
      participantId: 'publisherParticipant1',
      otps: [{ otpId: otp.otpId, pk: otp.pk }],
    });
    await gateway.onPrekeyBundleRequest(requester, {
      v: 1,
      chatId: CHAT,
      requesterParticipantId: 'requesterParticipant1',
      targetParticipantId: 'publisherParticipant1',
    });

    expect(lastEmit(requester, ChatEvents.PrekeyBundleResponse)).toEqual({
      v: 2,
      chatId: CHAT,
      requesterParticipantId: 'requesterParticipant1',
      targetParticipantId: 'publisherParticipant1',
      found: true,
      bundle: { ...bundle, otp: { otpId: otp.otpId, pk: otp.pk } },
      remainingOtpCount: 0,
    });
    // The served bundle still verifies; the OTP is unsigned by design (SPEC §5.4).
    const served = lastEmit(requester, ChatEvents.PrekeyBundleResponse).bundle;
    expect(() => lib.verifyDeviceBundle(lib.parseBundle(served))).not.toThrow();
  });

  describe('a bundle requested before it was published', () => {
    // The chat creator asks for the joiner's bundle the moment the joiner arrives, which is
    // before the joiner has published one. The server must deliver it once it lands.
    function setup() {
      const built = buildGateway();
      const pushed = jest.fn();
      (built.gateway as unknown as { server: unknown }).server = {
        to: jest.fn().mockImplementation((socketId: string) => ({
          emit: (event: string, payload: unknown) =>
            pushed(socketId, event, payload),
        })),
      };
      built.presence.register({
        socketId: 'sock-2',
        chatId: CHAT,
        participantId: 'requesterParticipant1',
      });
      return { ...built, pushed };
    }
    const request = (gateway: ChatGateway, sock: unknown) =>
      gateway.onPrekeyBundleRequest(sock as any, {
        v: 1,
        chatId: CHAT,
        requesterParticipantId: 'requesterParticipant1',
        targetParticipantId: 'publisherParticipant1',
      });
    const responsesTo = (pushed: jest.Mock, socketId: string) =>
      pushed.mock.calls
        .filter(
          (c) => c[0] === socketId && c[1] === ChatEvents.PrekeyBundleResponse,
        )
        .map((c) => c[2]);

    it('pushes the bundle, with an OTP, once the target publishes', async () => {
      const { gateway, pushed } = setup();
      const publisher = publisherSocket();
      const requester = requesterSocket();
      const { bundle } = makeDevice(DEV_A);
      const [otp] = lib.generateOneTimePrekeys(1, 1);

      await request(gateway, requester);
      expect(
        lastEmit(requester, ChatEvents.PrekeyBundleResponse),
      ).toMatchObject({
        found: false,
      });

      await gateway.onPrekeyBundlePublish(publisher, {
        v: 2,
        chatId: CHAT,
        participantId: 'publisherParticipant1',
        bundle,
      });
      // No OTPs yet: hold off so the waiter gets a 4-DH bundle.
      expect(responsesTo(pushed, 'sock-2')).toHaveLength(0);

      await gateway.onOneTimePrekeysPublish(publisher, {
        v: 2,
        chatId: CHAT,
        participantId: 'publisherParticipant1',
        otps: [{ otpId: otp.otpId, pk: otp.pk }],
      });
      expect(responsesTo(pushed, 'sock-2')).toEqual([
        {
          v: 2,
          chatId: CHAT,
          requesterParticipantId: 'requesterParticipant1',
          targetParticipantId: 'publisherParticipant1',
          found: true,
          bundle: { ...bundle, otp: { otpId: otp.otpId, pk: otp.pk } },
          remainingOtpCount: 0,
        },
      ]);

      // Delivered once: a later OTP top-up pushes nothing more.
      const [otp2] = lib.generateOneTimePrekeys(2, 1);
      await gateway.onOneTimePrekeysPublish(publisher, {
        v: 2,
        chatId: CHAT,
        participantId: 'publisherParticipant1',
        otps: [{ otpId: otp2.otpId, pk: otp2.pk }],
      });
      expect(responsesTo(pushed, 'sock-2')).toHaveLength(1);
    });

    it('pushes on the bundle publish when OTPs are already there', async () => {
      const { gateway, pushed } = setup();
      const publisher = publisherSocket();
      const { bundle } = makeDevice(DEV_A);
      const [otp] = lib.generateOneTimePrekeys(1, 1);

      await gateway.onOneTimePrekeysPublish(publisher, {
        v: 2,
        chatId: CHAT,
        participantId: 'publisherParticipant1',
        otps: [{ otpId: otp.otpId, pk: otp.pk }],
      });
      await request(gateway, requesterSocket());
      await gateway.onPrekeyBundlePublish(publisher, {
        v: 2,
        chatId: CHAT,
        participantId: 'publisherParticipant1',
        bundle,
      });
      expect(responsesTo(pushed, 'sock-2')).toMatchObject([
        { found: true, bundle: { otp: { otpId: otp.otpId } } },
      ]);
    });

    it('pushes nothing when nobody was waiting', async () => {
      const { gateway, pushed } = setup();
      const publisher = publisherSocket();
      await gateway.onPrekeyBundlePublish(publisher, {
        v: 2,
        chatId: CHAT,
        participantId: 'publisherParticipant1',
        bundle: makeDevice(DEV_A).bundle,
      });
      const [otp] = lib.generateOneTimePrekeys(1, 1);
      await gateway.onOneTimePrekeysPublish(publisher, {
        v: 2,
        chatId: CHAT,
        participantId: 'publisherParticipant1',
        otps: [{ otpId: otp.otpId, pk: otp.pk }],
      });
      expect(responsesTo(pushed, 'sock-2')).toHaveLength(0);
    });
  });

  it('M-1: rejects a bundle with an invalid signature before it reaches PrekeyBundleRepo.upsert', async () => {
    const { gateway, prekeyRepo } = buildGateway();
    const publisher = publisherSocket();
    const { bundle } = makeDevice(DEV_A);
    const other = makeDevice(DEV_A).bundle;

    await gateway.onPrekeyBundlePublish(publisher, {
      v: 2,
      chatId: CHAT,
      participantId: 'publisherParticipant1',
      bundle: { ...bundle, spkPk: other.spkPk },
    });

    expect(prekeyRepo.upsert).not.toHaveBeenCalled();
    expect(lastEmit(publisher, ChatEvents.Error)).toMatchObject({
      code: 'BAD_PAYLOAD',
    });
  });

  it('rejects a published bundle for another device, with an OTP attached, or in v1 shape', async () => {
    const { gateway, prekeyRepo } = buildGateway();
    const publisher = publisherSocket();
    const foreign = makeDevice(DEV_B).bundle;
    const own = makeDevice(DEV_A).bundle;
    const [otp] = lib.generateOneTimePrekeys(1, 1);
    for (const [v, bundle] of [
      [2, foreign],
      [2, { ...own, otp: { otpId: 1, pk: otp.pk } }],
      [1, own],
      [2, { ...own, extra: 1 }],
    ] as const) {
      await gateway.onPrekeyBundlePublish(publisher, {
        v,
        chatId: CHAT,
        participantId: 'publisherParticipant1',
        bundle,
      });
    }
    expect(prekeyRepo.upsert).not.toHaveBeenCalled();
  });

  it('rejects OTP batches with bad keys, out-of-range or duplicate ids, or v1 shape', async () => {
    const { gateway, otpRepo } = buildGateway();
    const publisher = publisherSocket();
    const [a, b] = lib.generateOneTimePrekeys(1, 2);
    const bad = [
      {
        v: 2,
        otps: [
          { otpId: 1, pk: a.pk },
          { otpId: 1, pk: b.pk },
        ],
      },
      { v: 2, otps: [{ otpId: 0, pk: a.pk }] },
      { v: 2, otps: [{ otpId: 2 ** 31, pk: a.pk }] },
      { v: 2, otps: [{ otpId: 1, pk: `${a.pk.slice(0, 42)}B` }] },
      { v: 2, otps: [{ otpId: 1, pk: 'A'.repeat(44) }] },
      { v: 1, otpPubKeysB64: [a.pk] },
    ];
    for (const p of bad)
      await gateway.onOneTimePrekeysPublish(publisher, {
        chatId: CHAT,
        participantId: 'publisherParticipant1',
        ...p,
      });
    expect(otpRepo.publish).not.toHaveBeenCalled();

    await gateway.onOneTimePrekeysPublish(publisher, {
      v: 2,
      chatId: CHAT,
      participantId: 'publisherParticipant1',
      otps: [
        { otpId: 1, pk: a.pk },
        { otpId: 2, pk: b.pk },
      ],
    });
    expect(otpRepo.publish).toHaveBeenCalledWith(
      CHAT,
      'publisherParticipant1',
      [
        { otpId: 1, pk: a.pk },
        { otpId: 2, pk: b.pk },
      ],
    );
  });

  it('refuses a v1 hello with an error string the v1 clients render, and disconnects', async () => {
    const { gateway } = buildGateway();
    const client = createFakeSocket();
    await gateway.onClientHello(client, {
      accessToken: 'token',
      deviceId: DEV_A,
      chatId: CHAT,
      participantId: 'pAbCdEfGhIjKlMn1',
    });
    expect(lastEmit(client, ChatEvents.Error)).toEqual({
      code: 'DEVICE_NOT_REGISTERED',
      message:
        'This version of BRNR is no longer supported. Please update the app.',
    });
    expect(client.disconnect).toHaveBeenCalled();
    expect(lastEmit(client, ChatEvents.ServerHello)).toBeUndefined();
  });

  it('refuses a hello whose bundle is invalid or names another device', async () => {
    for (const bundle of [makeDevice(DEV_B).bundle, { v: 2 }]) {
      const { gateway } = buildGateway();
      const client = createFakeSocket();
      await gateway.onClientHello(client, {
        accessToken: 'token',
        e2eeProtocol: 2,
        deviceId: DEV_A,
        chatId: CHAT,
        participantId: 'pAbCdEfGhIjKlMn1',
        e2eeDeviceBundle: bundle,
      });
      expect(lastEmit(client, ChatEvents.Error)).toMatchObject({
        code: 'BAD_PAYLOAD',
      });
      expect(lastEmit(client, ChatEvents.ServerHello)).toBeUndefined();
    }
  });

  it('accepts a hello with a valid own bundle', async () => {
    const { gateway } = buildGateway();
    const client = createFakeSocket();
    await gateway.onClientHello(client, {
      accessToken: 'token',
      e2eeProtocol: 2,
      deviceId: DEV_A,
      chatId: CHAT,
      participantId: 'pAbCdEfGhIjKlMn1',
      e2eeDeviceBundle: makeDevice(DEV_A).bundle,
    });
    expect(lastEmit(client, ChatEvents.ServerHello)).toMatchObject({
      self: { e2eeBundleAvailable: true },
    });
  });

  describe('E2EE message bodies (SPEC §19.9)', () => {
    const sender = () =>
      createFakeSocket({
        data: {
          userId: 'user-1',
          deviceId: DEV_A,
          participantId: 'pAbCdEfGhIjKlMn1',
          chatId: CHAT,
        },
      });
    const send = async (body: string, bodyType = 'e2ee') => {
      const { gateway, store } = buildGateway();
      const ack = jest.fn();
      await gateway.onSendMessage(
        sender(),
        { chatId: CHAT, createdAt: new Date().toISOString(), bodyType, body },
        ack,
      );
      return {
        stored: store.putMessage.mock.calls.length > 0,
        ack: ack.mock.calls[0]?.[0],
      };
    };

    it('the cap equals the library MAX_WIRE_BYTES', () => {
      expect(MAX_E2EE_BODY_BYTES).toBe(LIMITS.MAX_WIRE_BYTES);
    });

    it('accepts the canonical JSON of a v2 message from the sending device', async () => {
      expect((await send(makeE2eeBody())).stored).toBe(true);
    });

    it('rejects non-canonical JSON, another sender, v1 bodies and oversize bodies', async () => {
      const ok = makeE2eeBody();
      for (const body of [
        JSON.stringify(JSON.parse(ok), null, 1),
        makeE2eeBody(DEV_B),
        JSON.stringify({ v: 1, suite: 'double_ratchet', sessionId: 'x' }),
        ok + ' '.repeat(MAX_E2EE_BODY_BYTES),
        'not json',
      ]) {
        const r = await send(body);
        expect(r.stored).toBe(false);
        expect(r.ack).toMatchObject({ code: 'BAD_PAYLOAD' });
      }
    });

    it('refuses plaintext bodies: v2 is E2EE only', async () => {
      expect((await send('hello', 'plaintext')).stored).toBe(false);
      expect((await send('hello', undefined as unknown as string)).stored).toBe(
        false,
      );
    });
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
      e2eeProtocol: 2,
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
      e2eeProtocol: 2,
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
      e2eeProtocol: 2,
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

  it('allows a same-device rejoin under a fresh burner userId (device-ID fix)', async () => {
    // Simulates a browser restart: userId churns (a fresh burner session),
    // deviceId is unchanged (IndexedDB-persisted). The roster entry from the
    // first session still has the stale userId recorded against it.
    const deviceId = '00000000-0000-4000-8000-000000000001';
    const roster = createMockRoster();
    const devices = {
      getByUserDevice: jest
        .fn()
        .mockResolvedValue({ platform: DevicePlatform.Android }),
    };

    const { gateway: firstSession } = buildGateway({
      roster,
      devices,
      jwtSub: 'user-session-1',
    });
    const firstClient = createFakeSocket({ id: 'sock-first' });
    await firstSession.onClientHello(firstClient, {
      accessToken: 'token',
      e2eeProtocol: 2,
      deviceId,
      chatId: 'a1b2c3d4e5f6',
      participantId: 'pAbCdEfGhIjKlMn1',
    });
    expect(
      (firstClient.emit as jest.Mock).mock.calls.some(
        (call) => call[0] === ChatEvents.ServerHello,
      ),
    ).toBe(true);

    const { gateway: secondSession } = buildGateway({
      roster,
      devices,
      jwtSub: 'user-session-2',
    });
    const secondClient = createFakeSocket({ id: 'sock-second' });
    await secondSession.onClientHello(secondClient, {
      accessToken: 'token',
      e2eeProtocol: 2,
      deviceId,
      chatId: 'a1b2c3d4e5f6',
      participantId: 'pAbCdEfGhIjKlMn1',
    });

    const errorCall = (secondClient.emit as jest.Mock).mock.calls.find(
      (call) => call[0] === ChatEvents.Error,
    );
    expect(errorCall).toBeUndefined();
    expect(
      (secondClient.emit as jest.Mock).mock.calls.some(
        (call) => call[0] === ChatEvents.ServerHello,
      ),
    ).toBe(true);
  });

  it('still rejects a genuine deviceId mismatch for the same participantId', async () => {
    const roster = createMockRoster();
    const devices = {
      getByUserDevice: jest
        .fn()
        .mockResolvedValue({ platform: DevicePlatform.Android }),
    };

    const { gateway: firstSession } = buildGateway({
      roster,
      devices,
      jwtSub: 'user-1',
    });
    const firstClient = createFakeSocket({ id: 'sock-first' });
    await firstSession.onClientHello(firstClient, {
      accessToken: 'token',
      e2eeProtocol: 2,
      deviceId: '00000000-0000-4000-8000-000000000001',
      chatId: 'a1b2c3d4e5f6',
      participantId: 'pAbCdEfGhIjKlMn1',
    });

    const { gateway: secondSession } = buildGateway({
      roster,
      devices,
      jwtSub: 'user-1',
    });
    const secondClient = createFakeSocket({ id: 'sock-second' });
    await secondSession.onClientHello(secondClient, {
      accessToken: 'token',
      e2eeProtocol: 2,
      deviceId: '00000000-0000-4000-8000-000000000002',
      chatId: 'a1b2c3d4e5f6',
      participantId: 'pAbCdEfGhIjKlMn1',
    });

    const errorCall = (secondClient.emit as jest.Mock).mock.calls.find(
      (call) => call[0] === ChatEvents.Error,
    );
    expect(errorCall).toBeDefined();
    expect(errorCall?.[1]).toMatchObject({ code: 'BAD_PAYLOAD' });
    expect(secondClient.disconnect).toHaveBeenCalled();
  });

  it('SetNickname updates the roster and broadcasts NicknameUpdated to the whole room, including the sender', async () => {
    const { gateway, roster } = buildGateway();
    const client = createFakeSocket({
      data: {
        chatId: 'a1b2c3d4e5f6',
        participantId: 'pAbCdEfGhIjKlMn1',
      },
    });

    // A participant must already be in the roster (set by a prior
    // ClientHello) before a nickname can attach to their entry.
    await roster.upsert('a1b2c3d4e5f6', {
      participantId: 'pAbCdEfGhIjKlMn1',
      joinedAt: Date.now(),
      e2eeBundleAvailable: false,
      userId: 'user-1',
      deviceId: '00000000-0000-4000-8000-000000000001',
      platform: DevicePlatform.Web,
    });

    const roomEmit = jest.fn();
    (gateway as unknown as { server: unknown }).server = {
      to: jest.fn().mockReturnValue({ emit: roomEmit }),
    };

    await gateway.onSetNickname(client, {
      chatId: 'a1b2c3d4e5f6',
      participantId: 'pAbCdEfGhIjKlMn1',
      nickname: 'Nightowl',
    });

    const entry = await roster.getByParticipantId(
      'a1b2c3d4e5f6',
      'pAbCdEfGhIjKlMn1',
    );
    expect(entry?.nickname).toBe('Nightowl');

    expect(
      (gateway as unknown as { server: { to: jest.Mock } }).server.to.mock
        .calls[0][0],
    ).toBe('chat:a1b2c3d4e5f6');
    expect(roomEmit).toHaveBeenCalledWith(ChatEvents.NicknameUpdated, {
      chatId: 'a1b2c3d4e5f6',
      participantId: 'pAbCdEfGhIjKlMn1',
      nickname: 'Nightowl',
    });
  });

  it('rejects SetNickname when the payload chatId/participantId does not match the authenticated socket', async () => {
    const { gateway, roster } = buildGateway();
    const client = createFakeSocket({
      data: {
        chatId: 'a1b2c3d4e5f6',
        participantId: 'pAbCdEfGhIjKlMn1',
      },
    });

    await gateway.onSetNickname(client, {
      chatId: 'a1b2c3d4e5f6',
      participantId: 'someone-elses-participant-id-00',
      nickname: 'Nightowl',
    });

    const errorCall = (client.emit as jest.Mock).mock.calls.find(
      (call) => call[0] === ChatEvents.Error,
    );
    expect(errorCall).toBeDefined();
    expect(errorCall?.[1]).toMatchObject({ code: 'BAD_PAYLOAD' });
    expect(roster.setNickname).not.toHaveBeenCalled();
  });

  it('rejects ClientHello on a frozen (blocked) chat with CHAT_FROZEN and disconnects', async () => {
    const { gateway, store } = buildGateway();
    store.isChatFrozen.mockResolvedValue(true);
    const client = createFakeSocket();

    await gateway.onClientHello(client, {
      accessToken: 'token',
      e2eeProtocol: 2,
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
        bodyType: 'e2ee',
        body: makeE2eeBody(),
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
