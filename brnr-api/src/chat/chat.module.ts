import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PresenceModule } from 'src/presence/presence.module';
import { PushModule } from 'src/push/push.module';
import { DevicesModule } from '../devices/devices.module';
import { MessagesModule } from '../messages/messages.module';
import { RedisModule } from '../redis/redis.module';
import { BlockService } from './block.service';
import { ChatGateway } from './chat.gateway';
import { ChatsController } from './chats.controller';
import { ChatsService } from './chats.service';
import { OneTimePrekeyRepo } from './one-time-prekey.repo';
import { PrekeyBundleRepo } from './prekey-bundle.repo';
import { ReportsService } from './reports.service';

@Module({
  imports: [
    JwtModule.register({}),
    DevicesModule,
    MessagesModule,
    PresenceModule,
    PushModule,
    RedisModule,
  ],
  controllers: [ChatsController],
  providers: [
    ChatGateway,
    ChatsService,
    PrekeyBundleRepo,
    OneTimePrekeyRepo,
    ReportsService,
    BlockService,
  ],
})
export class ChatModule {}
