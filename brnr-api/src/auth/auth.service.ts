import {
  BRNR_JWT_TOKEN_TYPE,
  BrnrBurnerResponseDto,
  BrnrJwtTokenType,
  BrnrRefreshRequestDto,
  BrnrRefreshResponseDto,
} from '@brnr/contracts';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomUUID } from 'crypto';
import { AppLogger } from '../common/logger/logger.service';
import { BurnerUserRepo } from './repos/burner-user.repo';
import { RefreshTokenRepo } from './repos/refresh-token.repo';

type IssueTokensResult = {
  userId: string;
  accessToken: string;
  refreshToken: string;
  accessExpiresInSec: number;
  refreshExpiresInSec: number;
  refreshJti: string;
};

@Injectable()
export class AuthService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly logger: AppLogger,
    private readonly users: BurnerUserRepo,
    private readonly refreshTokens: RefreshTokenRepo,
  ) {}

  createBurner(): BrnrBurnerResponseDto {
    const userId = randomUUID();

    this.users.create({ userId, createdAt: new Date() });

    const issued = this.issueTokens(userId);

    // Privacy: never log tokens / device tokens (metadata only)
    this.logger.log(`burner identity created userId=${userId}`);

    this.refreshTokens.upsert({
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

  refresh(dto: BrnrRefreshRequestDto): BrnrRefreshResponseDto {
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

    const existing = this.refreshTokens.getByUserId(decoded.sub);
    if (!existing) throw new UnauthorizedException();

    const providedHash = this.hashToken(dto.refreshToken);
    const now = Date.now();

    if (existing.expiresAt.getTime() <= now) {
      this.refreshTokens.deleteByUserId(decoded.sub);
      throw new UnauthorizedException();
    }

    // rotate refresh token: must match the latest stored hash + jti
    if (existing.tokenHash !== providedHash || existing.jti !== decoded.jti) {
      throw new UnauthorizedException();
    }

    const issued = this.issueTokens(decoded.sub, accessTtl, refreshTtl);

    this.refreshTokens.upsert({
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

  getMe(userId: string): { userId: string } {
    if (!userId || !this.users.exists(userId)) {
      throw new UnauthorizedException();
    }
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

// TODO(Epic later): persist users/refresh tokens in Postgres/Prisma; consider refresh token “family” + reuse detection.

const parseNumber = (value: unknown, fallback: number): number => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
};
