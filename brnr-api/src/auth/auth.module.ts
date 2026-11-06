import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { RedisModule } from '../redis/redis.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './jwt.strategy';
import {
  RedisRefreshTokenRepo,
  RefreshTokenRepo,
} from './repos/refresh-token.repo';

@Module({
  imports: [
    RedisModule,
    PassportModule,
    JwtModule.register({}), // secrets passed at sign/verify time via ConfigService
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    JwtStrategy,
    {
      provide: RefreshTokenRepo,
      useClass: RedisRefreshTokenRepo,
    },
  ],
  exports: [AuthService],
})
export class AuthModule {}
