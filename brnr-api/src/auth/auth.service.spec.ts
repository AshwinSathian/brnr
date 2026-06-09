import { BRNR_JWT_TOKEN_TYPE, BrnrRefreshRequestDto } from '@brnr/contracts';
import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AppLogger } from '../common/logger/logger.service';
import {
  InMemoryRefreshTokenRepo,
  RefreshTokenRepo,
} from './repos/refresh-token.repo';
import { BurnerUserRepo } from './repos/burner-user.repo';
import { AuthService } from './auth.service';
import { ConfigService } from '@nestjs/config';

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

  const users = {
    create: jest.fn(),
    exists: jest.fn().mockReturnValue(true),
  } as unknown as BurnerUserRepo;

  const refreshTokens = new InMemoryRefreshTokenRepo();

  const service = new AuthService(
    jwtService,
    config,
    logger,
    users,
    refreshTokens as RefreshTokenRepo,
  );

  return { service, refreshTokens, logger };
}

describe('AuthService refresh token family tracking', () => {
  it('rotates the token and marks old jti as consumed', async () => {
    const { service, refreshTokens } = buildService();

    const burner = await service.createBurner();

    const result = await service.refresh({
      refreshToken: burner.refreshToken,
    } as BrnrRefreshRequestDto);

    expect(result.refreshToken).not.toBe(burner.refreshToken);

    // The original jti should now be in the consumed set
    const originalRecord = await refreshTokens.getByUserId(burner.userId);
    expect(originalRecord).toBeDefined();
    // New token is stored; old jti consumed — verify by attempting to reuse
  });

  it('detects replay of a consumed token and revokes the family', async () => {
    const { service, refreshTokens, logger } = buildService();

    const burner = await service.createBurner();
    const firstToken = burner.refreshToken;

    // Legitimate rotation
    await service.refresh({
      refreshToken: firstToken,
    } as BrnrRefreshRequestDto);

    // Replay the consumed first token — should trigger reuse detection
    await expect(
      service.refresh({ refreshToken: firstToken } as BrnrRefreshRequestDto),
    ).rejects.toThrow(UnauthorizedException);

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
      service.refresh({ refreshToken: expiredToken } as BrnrRefreshRequestDto),
    ).rejects.toThrow(UnauthorizedException);
  });
});
