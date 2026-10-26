import { ExecutionContext, INestApplication } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import request from 'supertest';
import { AuthController } from '../../auth/auth.controller';
import { AuthService } from '../../auth/auth.service';
import { clientIp } from '../net/client-ip';
import { CfThrottlerGuard, DEFAULT_THROTTLE } from './cf-throttler.guard';

describe('CfThrottlerGuard', () => {
  let app: INestApplication;

  beforeEach(async () => {
    const mod = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot(DEFAULT_THROTTLE)],
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: { createBurner: () => ({}) } },
        { provide: APP_GUARD, useClass: CfThrottlerGuard },
      ],
    }).compile();
    app = mod.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  const burner = (ip: string) =>
    request(app.getHttpServer() as Parameters<typeof request>[0])
      .post('/auth/burner')
      .set('CF-Connecting-IP', ip);

  it('gives each real client IP its own budget, over a window in ms', async () => {
    for (let i = 0; i < 5; i++) await burner('1.1.1.1').expect(201);
    // A 60 ms window (the old `ttl: 60` bug) would have reset by now.
    await new Promise((r) => setTimeout(r, 80));
    await burner('1.1.1.1').expect(429);
    await burner('2.2.2.2').expect(201);
  });
});

describe('CfThrottlerGuard on WebSocket events', () => {
  it('skips gateway handlers, which have their own Redis limits', async () => {
    // A socket has no req.ip, so every user would share one 'unknown' bucket.
    const guard = Object.create(CfThrottlerGuard.prototype) as CfThrottlerGuard;
    const ws = { getType: () => 'ws' } as unknown as ExecutionContext;
    const http = { getType: () => 'http' } as unknown as ExecutionContext;
    const skip = (ctx: ExecutionContext) =>
      (
        guard as unknown as {
          shouldSkip(c: ExecutionContext): Promise<boolean>;
        }
      ).shouldSkip(ctx);
    expect(await skip(ws)).toBe(true);
    expect(await skip(http)).toBe(false);
  });
});

describe('clientIp', () => {
  it('trusts CF-Connecting-IP only from a loopback peer', () => {
    expect(clientIp('127.0.0.1', '1.1.1.1')).toBe('1.1.1.1');
    expect(clientIp('::1', '1.1.1.1')).toBe('1.1.1.1');
    expect(clientIp('::ffff:127.0.0.1', '1.1.1.1')).toBe('1.1.1.1');
    expect(clientIp('9.9.9.9', '1.1.1.1')).toBe('9.9.9.9');
  });

  it('ignores a malformed header and groups IPv6 by /64', () => {
    expect(clientIp('127.0.0.1', 'not-an-ip')).toBe('127.0.0.1');
    expect(clientIp('127.0.0.1', ['1.1.1.1'])).toBe('127.0.0.1');
    expect(clientIp('127.0.0.1', '2001:db8::1')).toBe(
      clientIp('127.0.0.1', '2001:db8::ffff'),
    );
  });

  it('tracks a non-loopback request by req.ip in the guard', async () => {
    const guard = Object.create(CfThrottlerGuard.prototype) as CfThrottlerGuard;
    const tracker = await (
      guard as unknown as {
        getTracker(req: unknown): Promise<string>;
      }
    ).getTracker({
      ip: '9.9.9.9',
      headers: { 'cf-connecting-ip': '1.1.1.1' },
    });
    expect(tracker).toBe('9.9.9.9');
  });
});
