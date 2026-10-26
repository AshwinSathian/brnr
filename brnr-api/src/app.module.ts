import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from './auth/auth.module';
import { ChatModule } from './chat/chat.module';
import { LoggerModule } from './common/logger/logger.module';
import {
  CfThrottlerGuard,
  DEFAULT_THROTTLE,
} from './common/throttle/cf-throttler.guard';
import { envSchema } from './config/env.schema';
import { DevicesModule } from './devices/devices.module';
import { HealthModule } from './health/health.module';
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
    ThrottlerModule.forRoot(DEFAULT_THROTTLE),
    HealthModule,
    AuthModule,
    DevicesModule,
    RedisModule,
    MessagesModule,
    ChatModule,
    ShareLinkModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: CfThrottlerGuard,
    },
  ],
})
export class AppModule {}
