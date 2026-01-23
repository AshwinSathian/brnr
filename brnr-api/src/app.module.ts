import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './auth/auth.module';
import { ChatModule } from './chat/chat.module';
import { LoggerModule } from './common/logger/logger.module';
import { envSchema } from './config/env.schema';
import { DevicesModule } from './devices/devices.module';
import { HealthModule } from './health/health.module';
import { MessagesModule } from './messages/messages.module';
import { RedisModule } from './redis/redis.module';

@Module({
  imports: [
    LoggerModule,
    ConfigModule.forRoot({
      isGlobal: true,
      validate: (raw) => envSchema.parse(raw),
    }),
    HealthModule,
    AuthModule,
    DevicesModule,
    RedisModule,
    MessagesModule,
    ChatModule,
  ],
})
export class AppModule {}
