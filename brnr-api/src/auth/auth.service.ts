import {
  BRNR_JWT_TOKEN_TYPE,
  BrnrBurnerResponseDto,
  BrnrJwtTokenType,
  BrnrRefreshRequestDto,
  BrnrRefreshResponseDto,
} from '@brnr/contracts';
import {
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomUUID } from 'crypto';
import { AppLogger } from '../common/logger/logger.service';
import { storageBucket } from '../common/net/client-ip';
import { wsRateHit } from '../common/ws-rate';
import { MEMORY_FULL, RedisService } from '../redis/redis.service';
import { RefreshTokenRepo } from './repos/refresh-token.repo';

type IssueTokensResult = {
  userId: string;
  accessToken: string;
  refreshToken: string;
  accessExpiresInSec: number;
  refreshExpiresInSec: number;
  refreshJti: string;
};

/**
 * Burners one IPv4 address or IPv6 /48 may mint a day, on top of 5 a minute per IP (ZSEC-1).
 * Each holds a refresh record for a day; a person needs one or two per chat.
 */
export const BURNERS_PER_DAY = 200;

@Injectable()
export class AuthService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly logger: AppLogger,
    private readonly refreshTokens: RefreshTokenRepo,
    private readonly redis: RedisService,
  ) {}

  /** `ip` is the client IP (clientIp); its /48 carries the daily cap. */
  async createBurner(ip: string): Promise<BrnrBurnerResponseDto> {
    if ((await this.redis.memoryUse()) >= MEMORY_FULL)
      throw new ServiceUnavailableException('BUSY');
    const prefix = String(this.config.get('REDIS_KEY_PREFIX') ?? '');
    if (
      !(await wsRateHit(
        this.redis,
        `${prefix}http_rate:burner_day:${storageBucket(ip)}`,
        BURNERS_PER_DAY,
        86_400_000,
      ))
    )
      throw new HttpException(
        'Too many burners today',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    const userId = randomUUID();

    const issued = this.issueTokens(userId);

    // Privacy: never log tokens / device tokens (metadata only)
    this.logger.log(`burner identity created userId=${userId}`);

    await this.refreshTokens.upsert({
      userId,
      tokenHash: this.hashToken(issued.refreshToken),
      jti: issued.refreshJti,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + issued.refreshExpiresInSec * 1000),
    });

    return {
      userId,
      accessToken: issued.accessToken,
      refreshToken: issued.refreshToken,
      accessExpiresInSec: issued.accessExpiresInSec,
      refreshExpiresInSec: issued.refreshExpiresInSec,
    };
  }

  async refresh(dto: BrnrRefreshRequestDto): Promise<BrnrRefreshResponseDto> {
    const refreshSecret = this.config.get<string>('JWT_REFRESH_SECRET', {
      infer: true,
    });
    const accessTtl = this.getAccessTtlSec();
    const refreshTtl = this.getRefreshTtlSec();

    let decoded: { sub: string; typ: BrnrJwtTokenType; jti: string };
    try {
      decoded = this.jwt.verify(dto.refreshToken, { secret: refreshSecret });
    } catch {
      throw new UnauthorizedException();
    }

    if (
      !decoded?.sub ||
      decoded.typ !== BRNR_JWT_TOKEN_TYPE.Refresh ||
      !decoded.jti
    ) {
      throw new UnauthorizedException();
    }

    const existing = await this.refreshTokens.getByUserId(decoded.sub);
    if (!existing) throw new UnauthorizedException();

    const providedHash = this.hashToken(dto.refreshToken);
    const now = Date.now();

    if (existing.expiresAt.getTime() <= now) {
      await this.refreshTokens.deleteByUserId(decoded.sub);
      throw new UnauthorizedException();
    }

    // rotate refresh token: must match the latest stored hash + jti
    if (existing.tokenHash !== providedHash || existing.jti !== decoded.jti) {
      // Check whether this jti was previously rotated — indicates a replay attack.
      const reuse = await this.refreshTokens.isConsumed(
        decoded.sub,
        decoded.jti,
      );
      if (reuse) {
        // Token family compromised: revoke current token to force re-login.
        await this.refreshTokens.deleteByUserId(decoded.sub);
        this.logger.warn(`refresh_token_reuse_detected userId=${decoded.sub}`);
      }
      throw new UnauthorizedException();
    }

    const remainingTtlSec = Math.max(
      1,
      Math.floor((existing.expiresAt.getTime() - now) / 1000),
    );

    const issued = this.issueTokens(decoded.sub, accessTtl, refreshTtl);

    // Mark the old jti as consumed before issuing the new one.
    await this.refreshTokens.markConsumed(
      decoded.sub,
      existing.jti,
      remainingTtlSec,
    );

    await this.refreshTokens.upsert({
      userId: decoded.sub,
      tokenHash: this.hashToken(issued.refreshToken),
      jti: issued.refreshJti,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + issued.refreshExpiresInSec * 1000),
    });

    this.logger.log(`refresh token rotated userId=${decoded.sub}`);

    return {
      userId: decoded.sub,
      accessToken: issued.accessToken,
      refreshToken: issued.refreshToken,
      accessExpiresInSec: issued.accessExpiresInSec,
      refreshExpiresInSec: issued.refreshExpiresInSec,
    };
  }

  // The guard already verified the access token: it is the proof of identity.
  getMe(userId: string): { userId: string } {
    if (!userId) throw new UnauthorizedException();
    return { userId };
  }

  private issueTokens(
    userId: string,
    accessTtlSec = this.getAccessTtlSec(),
    refreshTtlSec = this.getRefreshTtlSec(),
  ): IssueTokensResult {
    const accessSecret = this.config.get<string>('JWT_ACCESS_SECRET', {
      infer: true,
    });
    const refreshSecret = this.config.get<string>('JWT_REFRESH_SECRET', {
      infer: true,
    });

    const refreshJti = randomUUID();

    const accessToken = this.jwt.sign(
      { sub: userId, typ: BRNR_JWT_TOKEN_TYPE.Access },
      { secret: accessSecret, expiresIn: accessTtlSec },
    );

    const refreshToken = this.jwt.sign(
      { sub: userId, typ: BRNR_JWT_TOKEN_TYPE.Refresh, jti: refreshJti },
      { secret: refreshSecret, expiresIn: refreshTtlSec },
    );

    return {
      userId,
      accessToken,
      refreshToken,
      accessExpiresInSec: accessTtlSec,
      refreshExpiresInSec: refreshTtlSec,
      refreshJti,
    };
  }

  private hashToken(token: string): string {
    // store hashes only (never raw refresh tokens)
    return createHash('sha256').update(token).digest('hex');
  }

  private getAccessTtlSec(): number {
    const raw = this.config.get<unknown>('JWT_ACCESS_TTL_SEC', {
      infer: true,
    });
    return parseNumber(raw, 900);
  }

  private getRefreshTtlSec(): number {
    const raw = this.config.get<unknown>('JWT_REFRESH_TTL_SEC', {
      infer: true,
    });
    return parseNumber(raw, 2_592_000);
  }
}

const parseNumber = (value: unknown, fallback: number): number => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
};
