import { BRNR_JWT_TOKEN_TYPE } from '@brnr/contracts';
import { UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { JwtStrategy } from './jwt.strategy';

/** TO-6: only an access token names a user; a refresh token or no subject is refused. */
describe('JwtStrategy.validate', () => {
  const strategy = new JwtStrategy({
    getOrThrow: () => 'x'.repeat(64),
  } as unknown as ConfigService);

  it('accepts an access token and returns its user', () => {
    expect(
      strategy.validate({ sub: 'u1', typ: BRNR_JWT_TOKEN_TYPE.Access }),
    ).toEqual({ userId: 'u1' });
  });

  it.each([
    ['a refresh token', { sub: 'u1', typ: BRNR_JWT_TOKEN_TYPE.Refresh }],
    ['no subject', { sub: '', typ: BRNR_JWT_TOKEN_TYPE.Access }],
    ['no payload', undefined],
  ])('refuses %s', (_name, payload) => {
    expect(() => strategy.validate(payload as never)).toThrow(
      UnauthorizedException,
    );
  });
});
