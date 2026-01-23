import { BRNR_JWT_TOKEN_TYPE, BrnrJwtTokenType } from '@brnr/contracts';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';

type JwtPayload = {
  sub: string;
  typ: BrnrJwtTokenType;
};

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(config: ConfigService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      ignoreExpiration: false,
    });
  }

  validate(payload: JwtPayload): { userId: string } {
    if (!payload?.sub || payload.typ !== BRNR_JWT_TOKEN_TYPE.Access) {
      throw new UnauthorizedException();
    }
    return { userId: payload.sub };
  }
}
