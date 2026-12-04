/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return */
import {
  CHAT_ID_REGEX,
  DevicePlatform,
  MessageBodyType,
} from '@brnr/contracts';
import { createE2ee } from 'brnr-e2ee';
import {
  type ExecutionContext,
  type INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AppLogger } from '../common/logger/logger.service';
import {
  CfThrottlerGuard,
  DEFAULT_THROTTLE,
} from '../common/throttle/cf-throttler.guard';
import { ConfigService } from '@nestjs/config';
import { DeviceRepo, InMemoryDeviceRepo } from '../devices/repos/device.repo';
import { MessageStoreService } from '../messages/message-store.service';
import { MetricsService } from '../metrics/metrics.service';
import { RedisService } from '../redis/redis.service';
import { realRedis } from '../test/real-redis';
import { BlockService } from './block.service';
import { ChatGateway } from './chat.gateway';
import { ChatsController } from './chats.controller';
import { ChatsService } from './chats.service';
import { PrekeyBundleRepo } from './prekey-bundle.repo';
import { reportsIndexKey } from './reports-keys';
import {
  REPORTS_MAX_LIVE,
  REPORTS_PER_BUCKET,
  ReportsService,
} from './reports.service';
import { hashSeatSecret, newChatCode, SeatsRepo } from './seats.repo';

const lib = createE2ee();

function member() {
  const deviceId = crypto.randomUUID();
  return {
    deviceId,
    device: lib.generateIdentity(deviceId),
    secret: randomBytes(32).toString('base64url'),
  };
}

/** `m`'s prekey, bundle and invite for `chatId`, as the creator makes them (SPEC §5). */
function open(chatId: string, m: Member) {
  const prekey = lib.generatePrekey({ conversationId: chatId, prekeyId: 1 });
  const bundle = lib.buildBundle({ device: m.device, prekey });
  return {
    prekey,
    bundle,
    invite: lib.createInvite({ conversationId: chatId, bundle, prekey }),
  };
}
type Member = ReturnType<typeof member>;

describe('ChatsController (real Redis)', () => {
  let app: INestApplication;
  let ctx: Awaited<ReturnType<typeof realRedis>>;
  let seats: SeatsRepo;
  let store: MessageStoreService;
  let devices: InMemoryDeviceRepo;
  let prekeys: PrekeyBundleRepo;
  const gateway = {
    endChat: jest.fn(),
    notifyEnded: jest.fn(),
  };

  beforeEach(async () => {
    ctx = await realRedis({ REPORT_BUNDLE_ENCRYPTION_KEY: 'a'.repeat(64) });
    seats = new SeatsRepo(ctx.redis, ctx.config);
    store = new MessageStoreService(ctx.redis, ctx.config, ctx.logger);
    devices = new InMemoryDeviceRepo();
    prekeys = new PrekeyBundleRepo(ctx.redis, ctx.config);
    gateway.endChat.mockImplementation(
      async (id: string, reason: 'frozen', by: string) =>
        (await seats.end(id, reason, by)) !== null,
    );
    gateway.notifyEnded.mockReset();
    const mod = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot(DEFAULT_THROTTLE)],
      controllers: [ChatsController],
      providers: [
        ChatsService,
        ReportsService,
        BlockService,
        MetricsService,
        { provide: SeatsRepo, useValue: seats },
        { provide: PrekeyBundleRepo, useValue: prekeys },
        { provide: MessageStoreService, useValue: store },
        { provide: RedisService, useValue: ctx.redis },
        { provide: ConfigService, useValue: ctx.config },
        { provide: AppLogger, useValue: ctx.logger },
        { provide: DeviceRepo, useValue: devices },
        { provide: ChatGateway, useValue: gateway },
        { provide: APP_GUARD, useClass: CfThrottlerGuard },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (c: ExecutionContext) => {
          c.switchToHttp().getRequest().user = { userId: 'burner-1' };
          return true;
        },
      })
      .compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterEach(async () => {
    await ctx.cleanup(); // before app.close, which closes the shared client
    await app.close();
  });

  const post = (path: string, body: object, ip = '1.1.1.1') =>
    request(app.getHttpServer() as Parameters<typeof request>[0])
      .post(path)
      .set('CF-Connecting-IP', ip)
      .send(body);

  const createBody = (m: Member, chatTtl = '1h') => ({
    chatTtl,
    deviceId: m.deviceId,
    boxPk: m.device.boxPk,
    seatSecretHash: hashSeatSecret(m.secret),
  });

  describe('POST /chats', () => {
    it('creates a chat with a Crockford code, seat 1 and the device registered', async () => {
      const m = member();
      const res = await post('/chats', createBody(m)).expect(201);
      expect(res.body.code).toMatch(CHAT_ID_REGEX);
      expect(res.body.chatEndsAt).toBeGreaterThan(Date.now() + 23 * 3_600_000);
      expect(await seats.get(res.body.code, m.deviceId)).toMatchObject({
        state: 'active',
        boxPk: m.device.boxPk,
      });
      expect(
        await devices.getByUserDevice('burner-1', m.deviceId),
      ).toMatchObject({
        platform: DevicePlatform.Web,
      });
    });

    it('allows 10 a minute per IP', async () => {
      for (let i = 0; i < 10; i++)
        await post('/chats', createBody(member())).expect(201);
      await post('/chats', createBody(member())).expect(429);
      await post('/chats', createBody(member()), '2.2.2.2').expect(201);
    });

    it('refuses new chats with 503 once Redis is 70% full, so running chats keep room (ZSEC-1)', async () => {
      const use = jest.spyOn(ctx.redis, 'memoryUse').mockResolvedValue(0.75);
      await post('/chats', createBody(member())).expect(503);
      use.mockResolvedValue(0.6);
      await post('/chats', createBody(member())).expect(201);
    });

    it('counts 200 chats a day per IPv6 /48, not per /64 (ZSEC-1)', async () => {
      await post('/chats', createBody(member()), '2001:db8:7:1::1').expect(201);
      const key = (await ctx.keys()).find((k) => k.includes('chats_day'))!;
      expect(key).toMatch(/2001:db8:7::\/48$/);
      await ctx.redis.raw.set(key, '200', { KEEPTTL: true });
      await post('/chats', createBody(member()), '2001:db8:7:2::1').expect(429);
      await post('/chats', createBody(member()), '2001:db8:8::1').expect(201);
    });

    it('refuses a malformed request', async () => {
      await post('/chats', { ...createBody(member()), chatTtl: '2h' }).expect(
        400,
      );
      await post('/chats', {
        ...createBody(member()),
        seatSecretHash: 'x',
      }).expect(400);
    });
  });

  describe('POST /chats/availability', () => {
    it("is waiting with one seat and the creator's bundle once published, unavailable and bundle-less when full, ended or wiped", async () => {
      const a = member();
      const { body } = await post('/chats', createBody(a)).expect(201);
      const check = async (code: string) =>
        (await post('/chats/availability', { code }).expect(200)).body;
      // Not published yet: waiting, no bundle.
      expect(await check(body.code)).toEqual({ status: 'waiting' });
      const { bundle, invite } = open(body.code, a);
      await prekeys.upsert(
        body.code,
        a.deviceId,
        bundle,
        Date.now() + 3_600_000,
      );
      const waiting = await check(body.code);
      expect(waiting).toEqual({ status: 'waiting', bundle });
      // The joiner can check what it got against the invite before it claims.
      expect(
        lib.verifyBundle({
          conversationId: body.code,
          bundle: waiting.bundle,
          commitment: invite.commitment,
        }),
      ).toBe(true);
      await seats.claim(body.code, {
        participantId: 'joiner-device-0001',
        boxPk: 'A'.repeat(43),
        seatSecret: 's',
        intent: 'claim',
      });
      expect(await check(body.code)).toEqual({ status: 'unavailable' });
      const c = member();
      const wiped = (await post('/chats', createBody(c)).expect(201)).body.code;
      await prekeys.upsert(
        wiped,
        c.deviceId,
        open(wiped, c).bundle,
        Date.now() + 3_600_000,
      );
      await seats.end(wiped, 'wiped');
      expect(await check(wiped)).toEqual({ status: 'unavailable' });
    });

    it('answers 20 not_found an hour per IP, then 429', async () => {
      for (let i = 0; i < 20; i++)
        expect(
          (
            await post(
              '/chats/availability',
              { code: newChatCode() },
              '5.5.5.5',
            )
          ).body.status,
        ).toBe('not_found');
      await post(
        '/chats/availability',
        { code: newChatCode() },
        '5.5.5.5',
      ).expect(429);
      await post(
        '/chats/availability',
        { code: newChatCode() },
        '6.6.6.6',
      ).expect(200);
    });

    it('refuses a code that is not 12 Crockford characters', async () => {
      await post('/chats/availability', { code: 'not-a-code' }).expect(400);
    });
  });

  describe('POST /chats/block', () => {
    it('needs the seat secret, then ends the chat as frozen and tells the room', async () => {
      const a = member();
      const { body } = await post('/chats', createBody(a)).expect(201);
      await post('/chats/block', {
        code: body.code,
        seatSecret: member().secret,
      }).expect(403);
      await post('/chats/block', {
        code: body.code,
        seatSecret: a.secret,
      }).expect(201);
      expect(await seats.getRecord(body.code)).toMatchObject({
        state: 'ended',
        endReason: 'frozen',
        endedBy: a.deviceId,
      });
      expect(gateway.notifyEnded).toHaveBeenCalledWith(body.code, {
        reason: 'frozen',
        by: a.deviceId,
      });
    });
  });

  describe('POST /chats/reports (D14)', () => {
    /** A message `from` sent through the server; `to`'s decrypt of it, for disclosure. */
    async function sent(
      chatId: string,
      from: Member,
      to: Member,
      text: string,
    ) {
      // `from` founds a session with `to`, which accepts it as the creator would.
      const { prekey, bundle, invite } = open(chatId, to);
      const state = lib.initiateSession({
        conversationId: chatId,
        self: from.device,
        peerBundle: bundle,
        ...invite,
      });
      const ad = {
        conversationId: chatId,
        senderDeviceId: from.deviceId,
        recipientDeviceId: to.deviceId,
      };
      const { message } = lib.encrypt({
        state,
        plaintext: new TextEncoder().encode(text),
        ad,
      });
      const env = await store.putMessage(
        {
          messageId: crypto.randomUUID(),
          chatId,
          senderDeviceId: from.deviceId,
          bodyType: MessageBodyType.E2EE,
          body: lib.canonicalJson(message),
        },
        { ttlSec: 3600, chatEndsAt: Date.now() + 86_400_000 },
      );
      const accepted = lib.acceptSession({
        conversationId: chatId,
        self: to.device,
        message,
        lookupPrekey: (id) => (id === prekey.prekeyId ? prekey : undefined),
      });
      const r = lib.decrypt({ state: accepted, message, expectedAd: ad });
      return lib.buildReportDisclosure([
        {
          envelopeId: env.messageId,
          message: lib.parseMessage(env.body),
          messageKey: r.messageKey,
          plaintext: r.plaintext,
        },
      ]).items[0];
    }

    async function pair() {
      const a = member();
      const b = member();
      const { body } = await post('/chats', createBody(a)).expect(201);
      await seats.claim(body.code, {
        participantId: b.deviceId,
        boxPk: b.device.boxPk,
        seatSecret: b.secret,
        intent: 'claim',
      });
      return { code: body.code as string, a, b };
    }

    const report = (
      code: string,
      secret: string,
      items: unknown[],
      ip = '1.1.1.1',
    ) =>
      post(
        '/chats/reports',
        { code, seatSecret: secret, category: 'SPAM', items },
        ip,
      );

    it("verifies the other seat's message, and not an altered one or the reporter's own", async () => {
      const { code, a, b } = await pair();
      const theirs = await sent(code, a, b, 'you will regret this');
      const res = await report(code, b.secret, [
        theirs,
        { ...theirs, plaintext: 'something they never said' },
      ]).expect(201);
      expect(res.body.items).toEqual([
        { envelopeId: theirs.envelopeId, verified: true, senderSeat: 'other' },
        { envelopeId: theirs.envelopeId, verified: false, senderSeat: 'other' },
      ]);

      const mine = await sent(code, b, a, 'my own words');
      const own = await report(code, b.secret, [mine], '1.1.1.2').expect(201);
      expect(own.body.items).toEqual([
        { envelopeId: mine.envelopeId, verified: false, senderSeat: 'self' },
      ]);
    });

    it('stores at most REPORTS_MAX_LIVE reports, and none once Redis is 90% full (ZSEC-1)', async () => {
      const { code, a, b } = await pair();
      const item = await sent(code, a, b, 'hi');
      const use = jest.spyOn(ctx.redis, 'memoryUse').mockResolvedValue(0.95);
      await report(code, b.secret, [item]).expect(503);
      use.mockResolvedValue(0);
      const index = reportsIndexKey(ctx.prefix);
      const now = Date.now();
      // One stale entry (its report expired) is pruned, not counted.
      await ctx.redis.raw.zAdd(index, [
        { score: now - 31 * 86_400_000, value: 'stale' },
        ...Array.from({ length: REPORTS_MAX_LIVE - 1 }, (_, i) => ({
          score: now,
          value: `r${i}`,
        })),
      ]);
      await report(code, b.secret, [item]).expect(201);
      await report(code, b.secret, [item], '2.2.2.2').expect(503);
    });

    it('keeps at most REPORTS_PER_BUCKET reports per IPv6 /48 (ZSEC-1)', async () => {
      const { code, a, b } = await pair();
      const item = await sent(code, a, b, 'hi');
      await report(code, b.secret, [item], '2001:db8:9:1::1').expect(201);
      const key = (await ctx.keys()).find((k) => k.includes('reports_live'))!;
      expect(key).toMatch(/2001:db8:9::\/48$/);
      await ctx.redis.raw.set(key, String(REPORTS_PER_BUCKET), {
        KEEPTTL: true,
      });
      await report(code, b.secret, [item], '2001:db8:9:2::1').expect(429);
      await report(code, b.secret, [item], '2001:db8:a::1').expect(201);
    });

    it('refuses a reporter without a seat', async () => {
      const { code, a, b } = await pair();
      const item = await sent(code, a, b, 'hi');
      await report(code, member().secret, [item]).expect(403);
    });
  });
});
