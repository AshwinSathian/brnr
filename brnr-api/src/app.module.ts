import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from './auth/auth.module';
import { ChatModule } from './chat/chat.module';
import { LoggerModule } from './common/logger/logger.module';
import { envSchema } from './config/env.schema';
import { DevicesModule } from './devices/devices.module';
import { HealthModule } from './health/health.module';
import { MatchmakingModule } from './matchmaking/matchmaking.module';
import { MediaModule } from './media/media.module';
import { MessagesModule } from './messages/messages.module';
import { MetricsModule } from './metrics/metrics.module';
import { RedisModule } from './redis/redis.module';
import { ShareLinkModule } from './share-link/share-link.module';

@Module({
  imports: [
    MetricsModule,
    LoggerModule,
    ConfigModule.forRoot({
      isGlobal: true,
      validate: (raw) => envSchema.parse(raw),
    }),
    // Basic abuse protection for all HTTP endpoints (WebSockets handled separately).
    ThrottlerModule.forRoot([
      {
        ttl: 60,
        limit: 120,
      },
    ]),
    HealthModule,
    AuthModule,
    DevicesModule,
    RedisModule,
    MessagesModule,
    ChatModule,
    MatchmakingModule,
    MediaModule,
    ShareLinkModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
