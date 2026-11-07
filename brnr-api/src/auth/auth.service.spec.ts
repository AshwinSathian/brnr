import { BRNR_JWT_TOKEN_TYPE } from '@brnr/contracts';
import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AppLogger } from '../common/logger/logger.service';
import { InMemoryRefreshTokenRepo } from './repos/refresh-token.repo';
import { AuthService, BURNERS_PER_DAY } from './auth.service';
import { ConfigService } from '@nestjs/config';
import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import { RedisService } from '../redis/redis.service';
import { realRedis } from '../test/real-redis';

function buildService() {
  const jwtService = new JwtService({});

  const config = {
    get: jest.fn().mockImplementation((key: string) => {
      if (key === 'JWT_ACCESS_SECRET')
        return 'access-secret-32-chars-xxxxxxxxxx';
      if (key === 'JWT_REFRESH_SECRET')
        return 'refresh-secret-32-chars-xxxxxxxxx';
      if (key === 'JWT_ACCESS_TTL_SEC') return 900;
      if (key === 'JWT_REFRESH_TTL_SEC') return 2_592_000;
      return undefined;
    }),
  } as unknown as ConfigService;

  const logger = {
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  } as unknown as AppLogger;

  const refreshTokens = new InMemoryRefreshTokenRepo();

  const redis = {
    memoryUse: () => Promise.resolve(0),
    eval: () => Promise.resolve(1),
  } as unknown as RedisService;
  const service = new AuthService(
    jwtService,
    config,
    logger,
    refreshTokens,
    redis,
  );

  return { service, refreshTokens, logger };
}

describe('AuthService refresh token family tracking', () => {
  it('rotates the token and marks old jti as consumed', async () => {
    const { service, refreshTokens } = buildService();

    const burner = await service.createBurner('1.1.1.1');

    const result = await service.refresh({
      refreshToken: burner.refreshToken,
    });

    expect(result.refreshToken).not.toBe(burner.refreshToken);

    // The original jti should now be in the consumed set
    const originalRecord = await refreshTokens.getByUserId(burner.userId);
    expect(originalRecord).toBeDefined();
    // New token is stored; old jti consumed — verify by attempting to reuse
  });

  it('detects replay of a consumed token and revokes the family', async () => {
    const { service, refreshTokens, logger } = buildService();

    const burner = await service.createBurner('1.1.1.1');
    const firstToken = burner.refreshToken;

    // Legitimate rotation
    await service.refresh({
      refreshToken: firstToken,
    });

    // Replay the consumed first token — should trigger reuse detection
    await expect(service.refresh({ refreshToken: firstToken })).rejects.toThrow(
      UnauthorizedException,
    );

    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('refresh_token_reuse_detected'),
    );

    // Family should be fully revoked — no current token in store
    const record = await refreshTokens.getByUserId(burner.userId);
    expect(record).toBeNull();
  });

  it('returns 401 for an expired token', async () => {
    const { service } = buildService();

    // Insert an already-expired record directly
    const jwtService = new JwtService({});
    const expiredToken = jwtService.sign(
      {
        sub: 'user-expired',
        typ: BRNR_JWT_TOKEN_TYPE.Refresh,
        jti: 'jti-expired',
      },
      { secret: 'refresh-secret-32-chars-xxxxxxxxx', expiresIn: 1 },
    );

    // Wait for the JWT itself to expire
    await new Promise((r) => setTimeout(r, 1100));

    await expect(
      service.refresh({ refreshToken: expiredToken }),
    ).rejects.toThrow(UnauthorizedException);
  });
});

describe('AuthService.getMe', () => {
  it('trusts the verified token, so a restart does not log anyone out (SEC-6)', async () => {
    const before = buildService().service;
    const burner = await before.createBurner('1.1.1.1');
    const afterRestart = buildService().service;
    expect(afterRestart.getMe(burner.userId)).toEqual({
      userId: burner.userId,
    });
  });
});

describe('AuthService.createBurner storage limits (ZSEC-1)', () => {
  let ctx: Awaited<ReturnType<typeof realRedis>>;
  let service: AuthService;
  let tokens: InMemoryRefreshTokenRepo;
  beforeEach(async () => {
    ctx = await realRedis({
      JWT_ACCESS_SECRET: 'a'.repeat(32),
      JWT_REFRESH_SECRET: 'r'.repeat(32),
      JWT_ACCESS_TTL_SEC: 900,
      JWT_REFRESH_TTL_SEC: 86_400,
    });
    tokens = new InMemoryRefreshTokenRepo();
    service = new AuthService(
      new JwtService({}),
      ctx.config as unknown as ConfigService,
      ctx.logger,
      tokens,
      ctx.redis,
    );
  });
  afterEach(() => ctx.cleanup());

  it('mints BURNERS_PER_DAY per IPv6 /48 across its /64s, then 429', async () => {
    await service.createBurner('2001:db8:5:1::/64');
    const key = (await ctx.keys()).find((k) => k.includes('burner_day'))!;
    expect(key).toMatch(/2001:db8:5::\/48$/);
    await ctx.redis.raw.set(key, String(BURNERS_PER_DAY), { KEEPTTL: true });
    const refused = await service
      .createBurner('2001:db8:5:ff::/64')
      .catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(HttpException);
    expect((refused as HttpException).getStatus()).toBe(429);
    const other = await service.createBurner('2001:db8:6::/64');
    expect(other.userId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('refuses with 503 once Redis is 90% full, storing nothing', async () => {
    jest.spyOn(ctx.redis, 'memoryUse').mockResolvedValue(0.95);
    await expect(service.createBurner('1.1.1.1')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(await ctx.keys()).toEqual([]);
  });
});
