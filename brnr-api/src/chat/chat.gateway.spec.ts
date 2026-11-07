/* eslint-disable @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call */
import {
  ChatEvents,
  DevicePlatform,
  MAX_E2EE_BODY_BYTES,
} from '@brnr/contracts';
import { createE2ee, LIMITS } from 'brnr-e2ee';
import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { AppLogger } from '../common/logger/logger.service';
import { InMemoryDeviceRepo } from '../devices/repos/device.repo';
import {
  CHAT_MAX_MESSAGES,
  MessageStoreService,
} from '../messages/message-store.service';
import { PresenceRegistry } from '../presence/presence.registry';
import { realRedis } from '../test/real-redis';
import { ChatGateway, STORE_BUDGET_BYTES_PER_DAY } from './chat.gateway';
import { OneTimePrekeyRepo } from './one-time-prekey.repo';
import { PrekeyBundleRepo } from './prekey-bundle.repo';
import { hashSeatSecret, newChatCode, SeatsRepo } from './seats.repo';

const lib = createE2ee();

type Member = ReturnType<typeof member>;

/** A browser in one chat: its chat-scoped identity (D3) and seat secret (D1). */
function member() {
  const deviceId = crypto.randomUUID();
  const device = lib.generateDeviceIdentity(deviceId);
  const spk = lib.generateSignedPrekey(device, 1);
  return {
    deviceId,
    device,
    bundle: lib.buildDeviceBundle({ device, spk }),
    secret: randomBytes(32).toString('base64url'),
  };
}

/** A canonical v2 message from `from` in `chatId`, as the client sends it. */
function e2eeBody(
  chatId: string,
  from: Member,
  to: Member,
  plaintext: Uint8Array = new TextEncoder().encode('hi'),
): string {
  const state = lib.initiateSession({
    conversationId: chatId,
    self: from.device,
    peerBundle: to.bundle,
  });
  const { message } = lib.encrypt({
    state,
    plaintext,
    ad: {
      conversationId: chatId,
      senderDeviceId: from.deviceId,
      recipientDeviceId: to.deviceId,
      suite: 'x25519-xchacha20poly1305-sha256-v2' as const,
      v: 2,
    },
  });
  return lib.canonicalJson(message);
}

const counter = () => ({ inc: jest.fn(), dec: jest.fn() });

async function harness(env: { SESSION_GRACE_SEC?: number } = {}) {
  const ctx = await realRedis({
    JWT_ACCESS_SECRET: 'x'.repeat(32),
    SESSION_GRACE_SEC: env.SESSION_GRACE_SEC ?? 600,
  });
  const seats = new SeatsRepo(ctx.redis, ctx.config);
  const store = new MessageStoreService(ctx.redis, ctx.config, ctx.logger);
  const devices = new InMemoryDeviceRepo();
  const presence = new PresenceRegistry();
  const metrics = {
    wsConnectionsActive: counter(),
    messagesSentTotal: counter(),
    wipesTotal: counter(),
    e2eeOpkMissingTotal: counter(),
    seatClaimTotal: counter(),
    chatEndTotal: counter(),
  };
  // The access token is the userId: enough to stand in for a verified JWT.
  const jwt = {
    verify: (t: string) => {
      if (t === 'bad') throw new Error('bad token');
      return { sub: t };
    },
  };
  const gateway = new ChatGateway(
    jwt as any,
    ctx.config,
    devices,
    store,
    seats,
    ctx.logger,
    presence,
    new PrekeyBundleRepo(ctx.redis, ctx.config),
    new OneTimePrekeyRepo(ctx.redis, ctx.config),
    metrics as any,
    ctx.redis,
  );

  // A fake /chat namespace: rooms and sockets, enough for to/in/fetchSockets.
  const rooms = new Map<string, Set<any>>();
  const sockets = new Map<string, any>();
  const emitTo = (target: string, except: any, ev: string, p: unknown) => {
    const sock = sockets.get(target);
    if (sock) return sock.received.push([ev, p]);
    for (const s of rooms.get(target) ?? [])
      if (s !== except) s.received.push([ev, p]);
  };
  (gateway as any).server = {
    sockets,
    to: (t: string) => ({
      emit: (ev: string, p: unknown) => emitTo(t, null, ev, p),
    }),
    in: (t: string) => ({
      fetchSockets: async () => [...(rooms.get(t) ?? [])],
    }),
  };

  let n = 0;
  function socket(ip = '1.1.1.1') {
    const id = `s${++n}`;
    const sock: any = {
      id,
      nsp: { name: '/chat' },
      handshake: { address: '127.0.0.1', headers: { 'cf-connecting-ip': ip } },
      data: {},
      received: [] as Array<[string, unknown]>,
      connected: true,
      emit: (ev: string, p: unknown) => sock.received.push([ev, p]),
      join: async (room: string) => {
        rooms.set(room, (rooms.get(room) ?? new Set()).add(sock));
      },
      leave: async (room: string) => rooms.get(room)?.delete(sock),
      to: (room: string) => ({
        emit: (ev: string, p: unknown) => emitTo(room, sock, ev, p),
      }),
      once: () => undefined,
      disconnect: jest.fn(() => {
        if (!sock.connected) return;
        sock.connected = false;
        for (const r of rooms.values()) r.delete(sock);
        sockets.delete(id);
        gateway.handleDisconnect(sock);
      }),
      events: (ev: string) =>
        sock.received
          .filter((r: [string]) => r[0] === ev)
          .map((r: any) => r[1]),
    };
    sockets.set(id, sock);
    return sock;
  }

  async function hello(
    sock: any,
    chatId: string,
    m: Member,
    intent: 'claim' | 'rejoin' = 'rejoin',
    userId = `user-${m.deviceId}`,
  ) {
    await devices.upsert({
      userId,
      deviceId: m.deviceId,
      platform: DevicePlatform.Web,
    });
    let ack: any;
    await gateway.onClientHello(
      sock,
      {
        accessToken: userId,
        chatId,
        intent,
        seatSecret: m.secret,
        e2eeProtocol: 2,
        e2eeDeviceBundle: m.bundle,
      },
      (r) => (ack = r),
    );
    return ack;
  }

  async function createChat(ttl: '1h' | 'session' = '1h') {
    const chatId = newChatCode();
    const creator = member();
    await seats.create(chatId, ttl, {
      participantId: creator.deviceId,
      deviceId: creator.deviceId,
      signPk: creator.bundle.deviceSignPk,
      secretHash: hashSeatSecret(creator.secret),
    });
    return { chatId, creator };
  }

  /** A chat with both seats taken and both sockets connected. */
  async function pairedChat(ttl: '1h' | 'session' = '1h') {
    const { chatId, creator } = await createChat(ttl);
    const joiner = member();
    const a = socket();
    const b = socket();
    expect((await hello(a, chatId, creator)).ok).toBe(true);
    expect((await hello(b, chatId, joiner, 'claim')).ok).toBe(true);
    return { chatId, creator, joiner, a, b };
  }

  return {
    ...ctx,
    gateway,
    seats,
    store,
    devices,
    presence,
    metrics,
    socket,
    hello,
    createChat,
    pairedChat,
  };
}

describe('ChatGateway (real Redis)', () => {
  let h: Awaited<ReturnType<typeof harness>>;
  /** Waits for Redis calls already sent (one connection answers in order). */
  const settle = async () => {
    for (let i = 0; i < 3; i++) await h.redis.raw.ping();
  };
  afterEach(async () => {
    jest.useRealTimers();
    h.gateway.onModuleDestroy();
    await h.cleanup();
  });

  describe('hello', () => {
    beforeEach(async () => {
      h = await harness();
    });

    it('refuses an unknown code with CHAT_NOT_FOUND and writes no chat key', async () => {
      const code = newChatCode();
      const ack = await h.hello(h.socket(), code, member(), 'claim');
      expect(ack).toEqual({ ok: false, code: 'CHAT_NOT_FOUND' });
      expect((await h.keys()).filter((k) => k.includes(code))).toEqual([]);
    });

    it('refuses an ended chat with CHAT_ENDED and its reason', async () => {
      const { chatId, creator } = await h.createChat();
      await h.seats.end(chatId, 'wiped', creator.deviceId);
      expect(await h.hello(h.socket(), chatId, creator)).toEqual({
        ok: false,
        code: 'CHAT_ENDED',
        reason: 'wiped',
        by: creator.deviceId,
      });
    });

    it('acks with self, roster, sync, timer and end time', async () => {
      const { chatId, creator } = await h.createChat();
      const ack = await h.hello(h.socket(), chatId, creator);
      expect(ack).toMatchObject({
        ok: true,
        self: {
          participantId: creator.deviceId,
          state: 'active',
          online: true,
        },
        roster: [{ participantId: creator.deviceId }],
        sync: { ids: [], messages: [] },
        chatTtl: '1h',
      });
      expect(ack.chatEndsAt).toBeGreaterThan(Date.now());
    });

    it('tells the creator once when the joiner claims, and only presence on a rejoin', async () => {
      const { chatId, creator, joiner, a, b } = await h.pairedChat();
      expect(a.events(ChatEvents.ParticipantJoined)).toHaveLength(1);
      b.disconnect();
      expect(a.events(ChatEvents.Presence)).toEqual([
        { participantId: joiner.deviceId, online: false },
      ]);
      const b2 = h.socket();
      expect((await h.hello(b2, chatId, joiner)).ok).toBe(true);
      expect(a.events(ChatEvents.ParticipantJoined)).toHaveLength(1);
      expect(a.events(ChatEvents.Presence).at(-1)).toEqual({
        participantId: joiner.deviceId,
        online: true,
      });
      expect(creator).toBeDefined();
    });

    it('lets a seat rejoin under a new burner (a refresh 401 mints one): seats ignore userId', async () => {
      const { chatId, joiner, b } = await h.pairedChat();
      b.disconnect();
      const ack = await h.hello(
        h.socket(),
        chatId,
        joiner,
        'rejoin',
        'brand-new-burner',
      );
      expect(ack.ok).toBe(true);
    });

    it('never registers presence for a socket that left mid-hello', async () => {
      const { chatId, creator } = await h.createChat('session');
      const sock = h.socket();
      sock.join = async () => sock.disconnect(); // gone while the hello awaited
      await h.hello(sock, chatId, creator);
      expect(h.presence.chatSocketCount(chatId)).toBe(0);
      expect(h.presence.isOnline(chatId, creator.deviceId)).toBe(false);
    });

    it('refuses a third person with CHAT_FULL', async () => {
      const { chatId } = await h.pairedChat();
      expect(await h.hello(h.socket(), chatId, member(), 'claim')).toEqual({
        ok: false,
        code: 'CHAT_FULL',
      });
    });

    it('refuses a stranger who asks to rejoin, and a seat with another signing key', async () => {
      const { chatId, creator } = await h.createChat();
      expect(await h.hello(h.socket(), chatId, member())).toEqual({
        ok: false,
        code: 'NOT_SEATED',
      });
      // The right secret, but the deviceId re-keyed: a key swap (P-B3).
      const other = lib.generateDeviceIdentity(creator.deviceId);
      const swapped = {
        ...creator,
        bundle: lib.buildDeviceBundle({
          device: other,
          spk: lib.generateSignedPrekey(other, 1),
        }),
      };
      expect(await h.hello(h.socket(), chatId, swapped)).toEqual({
        ok: false,
        code: 'SEAT_MISMATCH',
      });
    });

    it('moves the seat to a second socket and drops the first without a presence change', async () => {
      const { chatId, joiner, a, b } = await h.pairedChat();
      const b2 = h.socket();
      expect((await h.hello(b2, chatId, joiner)).ok).toBe(true);
      expect(b.events(ChatEvents.SeatMoved)).toHaveLength(1);
      expect(b.disconnect).toHaveBeenCalled();
      expect(a.events(ChatEvents.Presence)).toEqual([]);
    });

    it('refuses a v1 hello as CLIENT_OUTDATED', async () => {
      let ack: any;
      await h.gateway.onClientHello(
        h.socket(),
        {
          accessToken: 't',
          chatId: newChatCode(),
          participantId: 'p'.repeat(16),
        },
        (r) => (ack = r),
      );
      expect(ack).toEqual({ ok: false, code: 'CLIENT_OUTDATED' });
    });

    it('refuses a hello whose bundle is invalid or unsigned', async () => {
      const { chatId, creator } = await h.createChat();
      const other = member().bundle;
      for (const bundle of [
        { ...creator.bundle, spkPk: other.spkPk },
        { v: 2 },
      ]) {
        let ack: any;
        await h.gateway.onClientHello(
          h.socket(),
          {
            accessToken: 'u',
            chatId,
            intent: 'rejoin',
            seatSecret: creator.secret,
            e2eeProtocol: 2,
            e2eeDeviceBundle: bundle,
          },
          (r) => (ack = r),
        );
        expect(ack).toEqual({ ok: false, code: 'BAD_PAYLOAD' });
      }
    });

    it('refuses a bad token as UNAUTHENTICATED and keeps the socket for a retry', async () => {
      const { chatId, creator } = await h.createChat();
      const sock = h.socket();
      expect(await h.hello(sock, chatId, creator, 'rejoin', 'bad')).toEqual({
        ok: false,
        code: 'UNAUTHENTICATED',
      });
      expect(sock.disconnect).not.toHaveBeenCalled();
      expect((await h.hello(sock, chatId, creator)).ok).toBe(true);
    });

    it('refuses an unregistered or revoked device', async () => {
      const { chatId, creator } = await h.createChat();
      let ack: any;
      await h.gateway.onClientHello(
        h.socket(),
        {
          accessToken: 'never-registered',
          chatId,
          intent: 'rejoin',
          seatSecret: creator.secret,
          e2eeProtocol: 2,
          e2eeDeviceBundle: creator.bundle,
        },
        (r) => (ack = r),
      );
      expect(ack).toEqual({ ok: false, code: 'DEVICE_NOT_REGISTERED' });
      await h.devices.upsert({
        userId: 'u1',
        deviceId: creator.deviceId,
        platform: DevicePlatform.Web,
      });
      await h.devices.revoke('u1', creator.deviceId);
      await h.gateway.onClientHello(
        h.socket(),
        {
          accessToken: 'u1',
          chatId,
          intent: 'rejoin',
          seatSecret: creator.secret,
          e2eeProtocol: 2,
          e2eeDeviceBundle: creator.bundle,
        },
        (r) => (ack = r),
      );
      expect(ack).toEqual({ ok: false, code: 'DEVICE_NOT_REGISTERED' });
    });

    it('answers events before the hello with NOT_READY and keeps the socket', async () => {
      const sock = h.socket();
      const ack = jest.fn();
      await h.gateway.onSendMessage(
        sock,
        { chatId: newChatCode(), body: 'x' },
        ack,
      );
      expect(ack).toHaveBeenCalledWith({ ok: false, code: 'NOT_READY' });
      await h.gateway.onTypingStart(sock, {});
      expect(sock.events(ChatEvents.Error)).toEqual([{ code: 'NOT_READY' }]);
      expect(sock.disconnect).not.toHaveBeenCalled();
    });

    it('never writes a chat code to the logs during a hello', async () => {
      let out = '';
      const sink = new Writable({
        write(chunk: Buffer, _e, cb) {
          out += chunk.toString();
          cb();
        },
      });
      (h.gateway as any).logger = new AppLogger(sink);
      const { chatId, creator } = await h.createChat();
      const sock = h.socket();
      await h.hello(sock, chatId, creator);
      sock.disconnect();
      await new Promise((r) => setImmediate(r));
      expect(out).toContain('ws_hello_ok');
      expect(out).toContain('"cid":');
      expect(out).not.toContain(chatId);
    });
  });

  describe('messages', () => {
    beforeEach(async () => {
      h = await harness();
    });

    it('stamps server time, relays to the peer only, and acks the ids', async () => {
      const { chatId, creator, joiner, a, b } = await h.pairedChat();
      const ack = jest.fn();
      const before = Date.now();
      await h.gateway.onSendMessage(
        a,
        {
          chatId,
          clientMessageId: crypto.randomUUID(),
          bodyType: 'e2ee',
          body: e2eeBody(chatId, creator, joiner),
        },
        ack,
      );
      const r = ack.mock.calls[0][0];
      expect(r).toMatchObject({ ok: true });
      expect(Date.parse(r.createdAt)).toBeGreaterThanOrEqual(before);
      expect(Date.parse(r.expiresAt) - Date.parse(r.createdAt)).toBe(3_600_000);
      expect(b.events(ChatEvents.MessageCreated)).toHaveLength(1);
      expect(a.events(ChatEvents.MessageCreated)).toHaveLength(0);
      expect((await h.store.sync(chatId)).ids).toEqual([r.messageId]);
    });

    it('stores a resend with the same clientMessageId once and acks the first copy (COR-7)', async () => {
      const { chatId, creator, joiner, a, b } = await h.pairedChat();
      const clientMessageId = crypto.randomUUID();
      const acks: any[] = [];
      for (let i = 0; i < 2; i++)
        await h.gateway.onSendMessage(
          a,
          {
            chatId,
            clientMessageId,
            bodyType: 'e2ee',
            body: e2eeBody(chatId, creator, joiner),
          },
          (r: unknown) => acks.push(r),
        );
      expect(acks[0]).toMatchObject({ ok: true });
      expect(acks[1]).toMatchObject({
        ok: true,
        messageId: acks[0].messageId,
        createdAt: acks[0].createdAt,
        expiresAt: acks[0].expiresAt,
      });
      expect(b.events(ChatEvents.MessageCreated)).toHaveLength(1);
      expect((await h.store.sync(chatId)).ids).toEqual([acks[0].messageId]);
      // The dedupe record expires with its message, so the hash can't outgrow the chat cap.
      const sentKey = (await h.keys()).find((k) => k.endsWith(':sent'))!;
      const [ttl] = await h.redis.raw.sendCommand<number[]>([
        'HPEXPIRETIME',
        sentKey,
        'FIELDS',
        '1',
        `${creator.deviceId}:${clientMessageId}`,
      ]);
      expect(ttl).toBe(Date.parse(acks[0].expiresAt));
      // Deleting the message drops its record too: delete-and-resend can't grow the hash.
      await h.gateway.onDeleteMessage(
        a,
        { chatId, messageId: acks[0].messageId },
        jest.fn(),
      );
      expect(await h.redis.raw.hLen(sentKey)).toBe(0);
    });

    it('refuses a client createdAt (the 1990 case): the server owns time', async () => {
      const { chatId, creator, joiner, a } = await h.pairedChat();
      const ack = jest.fn();
      await h.gateway.onSendMessage(
        a,
        {
          chatId,
          createdAt: '1990-01-01T00:00:00.000Z',
          bodyType: 'e2ee',
          body: e2eeBody(chatId, creator, joiner),
        },
        ack,
      );
      expect(ack).toHaveBeenCalledWith({ ok: false, code: 'BAD_PAYLOAD' });
      expect((await h.store.sync(chatId)).ids).toEqual([]);
    });

    it('keeps expiresAt at or before chatEndsAt', async () => {
      const { chatId, creator, joiner, a } = await h.pairedChat('session');
      const ack = jest.fn();
      await h.gateway.onSendMessage(
        a,
        { chatId, bodyType: 'e2ee', body: e2eeBody(chatId, creator, joiner) },
        ack,
      );
      const rec = await h.seats.getRecord(chatId);
      expect(Date.parse(ack.mock.calls[0][0].expiresAt)).toBeLessThanOrEqual(
        rec!.chatEndsAt,
      );
    });

    describe('E2EE bodies (SPEC §19.9)', () => {
      it('the cap equals the library MAX_WIRE_BYTES', () => {
        expect(MAX_E2EE_BODY_BYTES).toBe(LIMITS.MAX_WIRE_BYTES);
      });

      it('rejects non-canonical JSON, another sender, v1 and plaintext bodies', async () => {
        const { chatId, creator, joiner, a } = await h.pairedChat();
        const ok = e2eeBody(chatId, creator, joiner);
        for (const [body, bodyType] of [
          [JSON.stringify(JSON.parse(ok), null, 1), 'e2ee'],
          [e2eeBody(chatId, joiner, creator), 'e2ee'],
          [JSON.stringify({ v: 1, suite: 'double_ratchet' }), 'e2ee'],
          [ok + ' '.repeat(MAX_E2EE_BODY_BYTES), 'e2ee'],
          ['hello', 'plaintext'],
        ]) {
          const ack = jest.fn();
          await h.gateway.onSendMessage(a, { chatId, bodyType, body }, ack);
          expect(ack.mock.calls[0][0]).toMatchObject({ ok: false });
        }
        expect((await h.store.sync(chatId)).ids).toEqual([]);
      });
    });
  });

  describe('Redis restart', () => {
    beforeEach(async () => {
      h = await harness();
    });
    it('drops every connection so clients reconnect and hello again', () => {
      const close = jest.fn();
      (h.gateway as any).server.sockets.set('x', { conn: { close } });
      (h.gateway as any).server.sockets.set('y', { conn: { close } });
      h.gateway.dropConnections();
      expect(close).toHaveBeenCalledTimes(2);
    });
  });

  describe('storage bounds (ZSEC-1)', () => {
    beforeEach(async () => {
      h = await harness();
    });

    /** The attack's body: 8 KiB of random plaintext, about 11.7 KB on the wire. */
    const big = (chatId: string, from: Member, to: Member) =>
      e2eeBody(chatId, from, to, randomBytes(8192));

    const send = async (sock: any, chatId: string, body: string) => {
      const ack = jest.fn();
      await h.gateway.onSendMessage(
        sock,
        { chatId, bodyType: 'e2ee', body },
        ack,
      );
      return ack.mock.calls[0][0];
    };

    it('stores nothing for a lone seat: no self-sends to a made-up contact', async () => {
      const { chatId, creator } = await h.createChat();
      const a = h.socket();
      expect((await h.hello(a, chatId, creator)).ok).toBe(true);
      const nobody = member();
      const body = big(chatId, creator, nobody);
      expect(body.length).toBeGreaterThan(11_000);
      for (let i = 0; i < 3; i++)
        expect(await send(a, chatId, big(chatId, creator, nobody))).toEqual({
          ok: false,
          code: 'NOT_READY',
        });
      expect((await h.store.sync(chatId)).ids).toEqual([]);
      expect((await h.keys()).filter((k) => k.includes(':msg:'))).toEqual([]);
      // A refused send costs nothing from the IP's storage budget.
      const budget = (await h.keys()).find((k) => k.includes('store_budget'));
      expect(budget ? Number(await h.redis.raw.get(budget)) : 0).toBe(0);
    });

    it('charges the budget once per stored message: a resend is free', async () => {
      const { chatId, creator, joiner, a } = await h.pairedChat();
      const body = e2eeBody(chatId, creator, joiner);
      const clientMessageId = crypto.randomUUID();
      for (let i = 0; i < 2; i++) {
        const ack = jest.fn();
        await h.gateway.onSendMessage(
          a,
          { chatId, clientMessageId, bodyType: 'e2ee', body },
          ack,
        );
        expect(ack.mock.calls[0][0]).toMatchObject({ ok: true });
      }
      const budget = (await h.keys()).find((k) => k.includes('store_budget'))!;
      expect(Number(await h.redis.raw.get(budget))).toBe(body.length + 1024);
      expect(await h.redis.raw.pTTL(budget)).toBeGreaterThan(0);
    });

    it('caps the bytes one IPv6 /48 stores a day, across its /64s and chats', async () => {
      const one = await h.pairedChat();
      one.a.handshake.headers['cf-connecting-ip'] = '2001:db8:1:aa::1';
      expect(
        await send(one.a, one.chatId, big(one.chatId, one.creator, one.joiner)),
      ).toMatchObject({ ok: true });
      const key = (await h.keys()).find((k) => k.includes('store_budget'))!;
      expect(key).toMatch(/2001:db8:1::\/48$/);
      expect(Number(await h.redis.raw.get(key))).toBeGreaterThan(11_000);
      await h.redis.raw.set(key, String(STORE_BUDGET_BYTES_PER_DAY), {
        KEEPTTL: true,
      });

      const two = await h.pairedChat();
      two.a.handshake.headers['cf-connecting-ip'] = '2001:db8:1:bb::2';
      expect(
        await send(
          two.a,
          two.chatId,
          e2eeBody(two.chatId, two.creator, two.joiner),
        ),
      ).toEqual({ ok: false, code: 'RATE_LIMITED' });
      two.a.handshake.headers['cf-connecting-ip'] = '2001:db8:2:aa::1';
      expect(
        await send(
          two.a,
          two.chatId,
          e2eeBody(two.chatId, two.creator, two.joiner),
        ),
      ).toMatchObject({ ok: true });
      expect((await h.store.sync(two.chatId)).ids).toHaveLength(1);
    });

    it('refuses new messages with BUSY once Redis is 90% full', async () => {
      const { chatId, creator, joiner, a } = await h.pairedChat();
      const use = jest.spyOn(h.redis, 'memoryUse').mockResolvedValue(0.95);
      expect(await send(a, chatId, e2eeBody(chatId, creator, joiner))).toEqual({
        ok: false,
        code: 'BUSY',
      });
      use.mockResolvedValue(0.8);
      expect(
        await send(a, chatId, e2eeBody(chatId, creator, joiner)),
      ).toMatchObject({ ok: true });
    });

    it('answers a chat at its message cap with CHAT_STORAGE_FULL, not RATE_LIMITED (ZCOR-5)', async () => {
      const { chatId, creator, joiner, a } = await h.pairedChat();
      const msgs = h.seats.keys(chatId).msgs;
      for (let i = 0; i < CHAT_MAX_MESSAGES; i++)
        await h.redis.raw.zAdd(msgs, { score: Date.now(), value: `m${i}` });
      expect(await send(a, chatId, e2eeBody(chatId, creator, joiner))).toEqual({
        ok: false,
        code: 'CHAT_STORAGE_FULL',
      });
    });
  });

  describe('wipe and leave', () => {
    beforeEach(async () => {
      h = await harness();
    });

    it('wipe acks before telling the room and disconnecting it', async () => {
      const { chatId, a, b } = await h.pairedChat();
      const order: string[] = [];
      const ack = jest.fn((x) => order.push(`ack:${JSON.stringify(x)}`));
      b.received = new Proxy(b.received, {
        get: (t, k) =>
          k === 'push'
            ? (e: [string]) => (order.push(`emit:${e[0]}`), t.push(e))
            : t[k as never],
      });
      b.disconnect.mockImplementation(() => order.push('disconnect'));
      await h.gateway.onPanicWipe(a, ack);
      expect(order).toEqual([
        'ack:{"ok":true}',
        `emit:${ChatEvents.Ended}`,
        'disconnect',
      ]);
      expect(b.events(ChatEvents.Ended)[0]).toEqual({
        reason: 'wiped',
        by: (await h.seats.getRecord(chatId))!.endedBy,
      });
    });

    it('a second wipe acks ok and tells the room again', async () => {
      const { chatId, a } = await h.pairedChat();
      const notify = jest.spyOn(h.gateway, 'notifyEnded');
      const ack = jest.fn();
      await h.gateway.onPanicWipe(a, ack);
      await h.gateway.onPanicWipe(a, ack);
      expect(ack.mock.calls).toEqual([[{ ok: true }], [{ ok: true }]]);
      expect(h.metrics.wipesTotal.inc).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledTimes(2);
      expect(notify).toHaveBeenLastCalledWith(chatId, {
        reason: 'wiped',
        by: a.data.participantId,
      });
    });

    it('two Leaves end the chat at once; the first tells the other seat', async () => {
      const { chatId, joiner, a, b } = await h.pairedChat();
      const ack = jest.fn();
      await h.gateway.onLeave(b, ack);
      expect(ack).toHaveBeenCalledWith({ ok: true });
      expect(a.events(ChatEvents.ParticipantLeft)).toEqual([
        { participantId: joiner.deviceId },
      ]);
      expect(a.events(ChatEvents.Presence)).toEqual([]);
      expect((await h.seats.getRecord(chatId))!.state).toBe('open');
      await h.gateway.onLeave(a, ack);
      expect(await h.seats.getRecord(chatId)).toMatchObject({
        state: 'ended',
        endReason: 'left',
      });
      expect(await h.hello(h.socket(), chatId, joiner)).toMatchObject({
        code: 'CHAT_ENDED',
        reason: 'left',
      });
    });

    it('acks INTERNAL when Leave or a burn hits a Redis error (COR-13)', async () => {
      const { chatId, a } = await h.pairedChat();
      jest.spyOn(h.seats, 'leave').mockRejectedValueOnce(new Error('down'));
      jest
        .spyOn(h.store, 'burnMessage')
        .mockRejectedValueOnce(new Error('down'));
      const leave = jest.fn();
      const burn = jest.fn();
      await h.gateway.onLeave(a, leave);
      await h.gateway.onMessageBurn(
        a,
        { chatId, messageId: crypto.randomUUID() },
        burn,
      );
      expect(leave).toHaveBeenCalledWith({ ok: false, code: 'INTERNAL' });
      expect(burn).toHaveBeenCalledWith({ ok: false, code: 'INTERNAL' });
    });

    it('serves no bundle for a seat that left', async () => {
      const { chatId, creator, joiner, a, b } = await h.pairedChat();
      await h.gateway.onPrekeyBundlePublish(b, {
        v: 2,
        chatId,
        participantId: joiner.deviceId,
        bundle: joiner.bundle,
      });
      await h.gateway.onLeave(b, jest.fn());
      await h.gateway.onPrekeyBundleRequest(a, {
        v: 1,
        chatId,
        requesterParticipantId: creator.deviceId,
        targetParticipantId: joiner.deviceId,
      });
      expect(a.events(ChatEvents.PrekeyBundleResponse).at(-1)).toMatchObject({
        found: false,
      });
    });
  });

  describe('session grace (D7)', () => {
    it('keeps the chat for a return inside the grace period, ends it after', async () => {
      h = await harness({ SESSION_GRACE_SEC: 600 });
      jest.useFakeTimers({
        doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
        now: Date.now(),
      });
      const { chatId, creator, joiner, a, b } = await h.pairedChat('session');
      const ack = jest.fn();
      await h.gateway.onSendMessage(
        a,
        { chatId, bodyType: 'e2ee', body: e2eeBody(chatId, creator, joiner) },
        ack,
      );
      a.disconnect();
      b.disconnect();
      await settle();
      await jest.advanceTimersByTimeAsync(599_000);
      const back = await h.hello(h.socket(), chatId, creator);
      expect(back.ok).toBe(true);
      expect(back.sync.ids).toHaveLength(1);

      [...h.presence.socketIds(chatId, creator.deviceId)].forEach((sid) =>
        (h.gateway as any).server.sockets.get(sid)?.disconnect(),
      );
      await settle();
      await jest.advanceTimersByTimeAsync(601_000);
      await settle();
      expect(await h.hello(h.socket(), chatId, joiner)).toEqual({
        ok: false,
        code: 'CHAT_ENDED',
        reason: 'absent',
      });
      expect(await h.store.sync(chatId)).toMatchObject({ ids: [] });
    });

    it('ends an overdue chat on the sweep when no timer survived (restart)', async () => {
      h = await harness();
      const { chatId } = await h.createChat('session');
      const since = await h.seats.markAbsent(
        chatId,
        600_000,
        Date.now() - 700_000,
      );
      expect(since).not.toBeNull();
      await h.gateway.sweepGrace();
      expect(await h.seats.getRecord(chatId)).toMatchObject({
        state: 'ended',
        endReason: 'absent',
      });
    });

    it('on boot, starts grace for open session chats nobody is connected to (COR-13)', async () => {
      h = await harness();
      const idle = await h.createChat('session');
      const timed = await h.createChat('1h');
      const away = await h.createChat('session');
      const since = await h.seats.markAbsent(
        away.chatId,
        600_000,
        Date.now() - 60_000,
      );
      await h.gateway.markOrphanedChatsAbsent();
      expect((await h.seats.getRecord(idle.chatId))!.absentSince).toEqual(
        expect.any(Number),
      );
      expect(
        (await h.seats.getRecord(timed.chatId))!.absentSince,
      ).toBeUndefined();
      // An earlier stamp is kept: a restart never extends grace.
      expect((await h.seats.getRecord(away.chatId))!.absentSince).toBe(since);
    });

    it('never starts grace for a timed chat', async () => {
      h = await harness();
      const { chatId, a, b } = await h.pairedChat('1h');
      a.disconnect();
      b.disconnect();
      expect((await h.seats.getRecord(chatId))!.absentSince).toBeUndefined();
    });
  });

  describe('prekeys', () => {
    beforeEach(async () => {
      h = await harness();
    });

    it('serves the verified bundle with one popped OTP', async () => {
      const { chatId, creator, joiner, a, b } = await h.pairedChat();
      const [otp] = lib.generateOneTimePrekeys(1, 1);
      await h.gateway.onPrekeyBundlePublish(b, {
        v: 2,
        chatId,
        participantId: joiner.deviceId,
        bundle: joiner.bundle,
      });
      await h.gateway.onOneTimePrekeysPublish(b, {
        v: 2,
        chatId,
        participantId: joiner.deviceId,
        otps: [{ otpId: otp.otpId, pk: otp.pk }],
      });
      await h.gateway.onPrekeyBundleRequest(a, {
        v: 1,
        chatId,
        requesterParticipantId: creator.deviceId,
        targetParticipantId: joiner.deviceId,
      });
      const r = a.events(ChatEvents.PrekeyBundleResponse).at(-1);
      expect(r).toEqual({
        v: 2,
        chatId,
        requesterParticipantId: creator.deviceId,
        targetParticipantId: joiner.deviceId,
        found: true,
        bundle: { ...joiner.bundle, otp: { otpId: otp.otpId, pk: otp.pk } },
        remainingOtpCount: 0,
      });
      expect(() =>
        lib.verifyDeviceBundle(lib.parseBundle(r.bundle)),
      ).not.toThrow();
    });

    it('pushes a bundle requested before it existed, once, when it lands (COR-1)', async () => {
      const { chatId, creator, joiner, a, b } = await h.pairedChat();
      await h.gateway.onPrekeyBundleRequest(a, {
        v: 1,
        chatId,
        requesterParticipantId: creator.deviceId,
        targetParticipantId: joiner.deviceId,
      });
      expect(b.events(ChatEvents.PrekeyBundleRequest)).toHaveLength(1);
      expect(a.events(ChatEvents.PrekeyBundleResponse)).toHaveLength(1); // the not-found
      // The client publishes OTPs first, so the waiter gets a 4-DH bundle.
      const [o1] = lib.generateOneTimePrekeys(1, 1);
      await h.gateway.onOneTimePrekeysPublish(b, {
        v: 2,
        chatId,
        participantId: joiner.deviceId,
        otps: [{ otpId: o1.otpId, pk: o1.pk }],
      });
      expect(a.events(ChatEvents.PrekeyBundleResponse)).toHaveLength(1);
      const publish = {
        v: 2 as const,
        chatId,
        participantId: joiner.deviceId,
        bundle: joiner.bundle,
      };
      await h.gateway.onPrekeyBundlePublish(b, publish);
      expect(a.events(ChatEvents.PrekeyBundleResponse).at(-1)).toMatchObject({
        found: true,
        bundle: { otp: { otpId: o1.otpId } },
      });
      await h.gateway.onPrekeyBundlePublish(b, publish);
      expect(a.events(ChatEvents.PrekeyBundleResponse)).toHaveLength(2);
    });

    it('keeps a waiter until the chat ends, and answers it with no OTPs left (COR-1, COR-6)', async () => {
      const { chatId, creator, joiner, a, b } = await h.pairedChat();
      await h.gateway.onPrekeyBundleRequest(a, {
        v: 1,
        chatId,
        requesterParticipantId: creator.deviceId,
        targetParticipantId: joiner.deviceId,
      });
      const waiter = (await h.keys()).find((k) => k.includes('prekey_waiter'))!;
      const { chatEndsAt } = (await h.seats.getRecord(chatId))!;
      const ttl = await h.redis.raw.pTTL(waiter);
      expect(Math.abs(Date.now() + ttl - chatEndsAt)).toBeLessThan(5_000);
      await h.gateway.onPrekeyBundlePublish(b, {
        v: 2,
        chatId,
        participantId: joiner.deviceId,
        bundle: joiner.bundle,
      });
      const r = a.events(ChatEvents.PrekeyBundleResponse).at(-1);
      expect(r).toMatchObject({ found: true, remainingOtpCount: 0 });
      expect(r.bundle.otp).toBeUndefined();
    });

    it('asks the target to top up when a pop leaves its pool low, with the count (COR-6)', async () => {
      const { chatId, creator, joiner, a, b } = await h.pairedChat();
      await h.gateway.onPrekeyBundlePublish(b, {
        v: 2,
        chatId,
        participantId: joiner.deviceId,
        bundle: joiner.bundle,
      });
      await h.gateway.onOneTimePrekeysPublish(b, {
        v: 2,
        chatId,
        participantId: joiner.deviceId,
        otps: lib
          .generateOneTimePrekeys(1, 6)
          .map((o) => ({ otpId: o.otpId, pk: o.pk })),
      });
      const request = () =>
        h.gateway.onPrekeyBundleRequest(a, {
          v: 1,
          chatId,
          requesterParticipantId: creator.deviceId,
          targetParticipantId: joiner.deviceId,
        });
      await request(); // 5 left: not low yet
      expect(b.events(ChatEvents.PrekeyBundleRequest)).toEqual([]);
      await request(); // 4 left
      expect(b.events(ChatEvents.PrekeyBundleRequest)).toEqual([
        {
          v: 1,
          chatId,
          requesterParticipantId: creator.deviceId,
          targetParticipantId: joiner.deviceId,
          remainingOtpCount: 4,
        },
      ]);
      await request(); // 3 left: already told
      expect(b.events(ChatEvents.PrekeyBundleRequest)).toHaveLength(1);
      // The hello tells a reconnecting seat its own pool size too.
      const ack = await h.hello(h.socket(), chatId, joiner);
      expect(ack.otpCount).toBe(3);
    });

    it('rejects a bundle with a bad signature, for another device, with an OTP, or v1', async () => {
      const { chatId, joiner, b } = await h.pairedChat();
      const other = member().bundle;
      const [otp] = lib.generateOneTimePrekeys(1, 1);
      for (const [v, bundle] of [
        [2, { ...joiner.bundle, spkPk: other.spkPk }],
        [2, other],
        [2, { ...joiner.bundle, otp: { otpId: 1, pk: otp.pk } }],
        [1, joiner.bundle],
      ] as const)
        await h.gateway.onPrekeyBundlePublish(b, {
          v,
          chatId,
          participantId: joiner.deviceId,
          bundle,
        });
      expect(b.events(ChatEvents.Error)).toHaveLength(4);
      expect(
        await new PrekeyBundleRepo(h.redis, h.config).get(
          chatId,
          joiner.deviceId,
        ),
      ).toBeNull();
    });

    it("refuses a bundle for the seat's device id with another signing key (D1)", async () => {
      const { chatId, joiner, b } = await h.pairedChat();
      const other = lib.generateDeviceIdentity(joiner.deviceId);
      const swapped = lib.buildDeviceBundle({
        device: other,
        spk: lib.generateSignedPrekey(other, 1),
      });
      await h.gateway.onPrekeyBundlePublish(b, {
        v: 2,
        chatId,
        participantId: joiner.deviceId,
        bundle: swapped,
      });
      expect(b.events(ChatEvents.Error)).toEqual([{ code: 'BAD_PAYLOAD' }]);
      expect(
        await new PrekeyBundleRepo(h.redis, h.config).get(
          chatId,
          joiner.deviceId,
        ),
      ).toBeNull();
    });

    it('rejects OTP batches with bad keys, bad or duplicate ids, or v1 shape', async () => {
      const { chatId, joiner, b } = await h.pairedChat();
      const [x, y] = lib.generateOneTimePrekeys(1, 2);
      for (const p of [
        {
          v: 2,
          otps: [
            { otpId: 1, pk: x.pk },
            { otpId: 1, pk: y.pk },
          ],
        },
        { v: 2, otps: [{ otpId: 0, pk: x.pk }] },
        { v: 2, otps: [{ otpId: 2 ** 31, pk: x.pk }] },
        { v: 2, otps: [{ otpId: 1, pk: `${x.pk.slice(0, 42)}B` }] },
        { v: 1, otpPubKeysB64: [x.pk] },
      ])
        await h.gateway.onOneTimePrekeysPublish(b, {
          chatId,
          participantId: joiner.deviceId,
          ...p,
        });
      expect(
        await new OneTimePrekeyRepo(h.redis, h.config).count(
          chatId,
          joiner.deviceId,
        ),
      ).toBe(0);
    });
  });

  describe('nicknames', () => {
    beforeEach(async () => {
      h = await harness();
    });

    it('broadcasts to the room and comes back in the next hello as self.nickname', async () => {
      const { chatId, creator, a, b } = await h.pairedChat();
      await h.gateway.onSetNickname(a, {
        chatId,
        participantId: creator.deviceId,
        nickname: 'Ash',
      });
      expect(b.events(ChatEvents.NicknameUpdated)).toEqual([
        { chatId, participantId: creator.deviceId, nickname: 'Ash' },
      ]);
      a.disconnect();
      const ack = await h.hello(h.socket(), chatId, creator);
      expect(ack.self.nickname).toBe('Ash');
    });
  });

  describe('WS rate limits by real client IP', () => {
    beforeEach(async () => {
      h = await harness();
    });

    it('refuses the 21st hello of one burner from one IP, not another burner', async () => {
      const { chatId, creator } = await h.createChat();
      const acks: any[] = [];
      for (let i = 0; i < 21; i++) {
        const s = h.socket('7.7.7.7');
        acks.push(await h.hello(s, chatId, member(), 'rejoin', 'same-burner'));
        s.disconnect();
      }
      expect(acks.slice(0, 20).map((a) => a.code)).not.toContain(
        'RATE_LIMITED',
      );
      expect(acks[20]).toEqual({ ok: false, code: 'RATE_LIMITED' });
      expect((await h.hello(h.socket('7.7.7.7'), chatId, creator)).ok).toBe(
        true,
      );
    });

    it('refuses the 121st hello from one IP whatever the burner', async () => {
      const { chatId } = await h.createChat();
      let last: any;
      for (let i = 0; i < 121; i++) {
        const s = h.socket('8.8.8.8');
        last = await h.hello(s, chatId, member(), 'rejoin', `burner-${i}`);
        s.disconnect();
      }
      expect(last).toEqual({ ok: false, code: 'RATE_LIMITED' });
    });

    it('counts hello misses: the 21st unknown code in an hour from one IP is refused', async () => {
      let last: any;
      for (let i = 0; i < 21; i++)
        last = await h.hello(
          h.socket('4.4.4.4'),
          newChatCode(),
          member(),
          'claim',
          `b${i}`,
        );
      expect(last).toEqual({ ok: false, code: 'RATE_LIMITED' });
      // A guess that would hit is refused too, before the lookup.
      const { chatId } = await h.createChat();
      expect(
        await h.hello(h.socket('4.4.4.4'), chatId, member(), 'claim', 'b-hit'),
      ).toEqual({ ok: false, code: 'RATE_LIMITED' });
      expect(await h.seats.list(chatId)).toHaveLength(1);
    });

    it('limits sends per IP across chats (60 a minute)', async () => {
      const acks: any[] = [];
      for (let c = 0; c < 3; c++) {
        const { chatId, creator, joiner, a } = await h.pairedChat();
        for (let i = 0; i < 25; i++) {
          const ack = jest.fn();
          await h.gateway.onSendMessage(
            a,
            {
              chatId,
              bodyType: 'e2ee',
              body: e2eeBody(chatId, creator, joiner),
            },
            ack,
          );
          acks.push(ack.mock.calls[0][0]);
        }
      }
      expect(acks.slice(0, 60).every((x) => x.ok)).toBe(true);
      expect(acks.slice(60).every((x) => x.code === 'RATE_LIMITED')).toBe(true);
    });

    it('refuses the 31st socket connection from one IP within a minute', async () => {
      jest.useFakeTimers({
        doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
      });
      const socks = Array.from({ length: 31 }, () => h.socket('9.9.9.9'));
      for (const s of socks) await h.gateway.handleConnection(s);
      expect(socks[29].disconnect).not.toHaveBeenCalled();
      expect(socks[30].data.disconnectReason).toBe('connect_rate_limited');
    });

    it('keeps limiting in-process when Redis fails, and still times out a silent socket', async () => {
      jest.useFakeTimers({
        doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
      });
      (h.gateway as any).redis = {
        eval: jest.fn().mockRejectedValue(new Error('down')),
      };
      const socks = Array.from({ length: 31 }, () => h.socket('3.3.3.3'));
      for (const s of socks) await h.gateway.handleConnection(s);
      expect(socks[30].data.disconnectReason).toBe('connect_rate_limited');
      await jest.advanceTimersByTimeAsync(10_000);
      expect(socks[0].data.disconnectReason).toBe('hello_timeout');
    });
  });
});
