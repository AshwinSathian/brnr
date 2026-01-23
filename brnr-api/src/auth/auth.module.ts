import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './jwt.strategy';
import {
  BurnerUserRepo,
  InMemoryBurnerUserRepo,
} from './repos/burner-user.repo';
import {
  InMemoryRefreshTokenRepo,
  RefreshTokenRepo,
} from './repos/refresh-token.repo';

@Module({
  imports: [
    PassportModule,
    JwtModule.register({}), // we pass secrets at sign/verify time (via ConfigService)
    ThrottlerModule.forRoot([]), // controller-level ThrottlerGuard only; Health untouched
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    JwtStrategy,
    {
      provide: BurnerUserRepo,
      useClass: InMemoryBurnerUserRepo,
    },
    {
      provide: RefreshTokenRepo,
      useClass: InMemoryRefreshTokenRepo,
    },
  ],
  exports: [AuthService],
})
export class AuthModule {}
