import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PresenceModule } from 'src/presence/presence.module';
import { PushModule } from 'src/push/push.module';
import { DevicesModule } from '../devices/devices.module';
import { MessagesModule } from '../messages/messages.module';
import { ChatGateway } from './chat.gateway';
import { ChatsController } from './chats.controller';
import { ChatsService } from './chats.service';

@Module({
  imports: [
    JwtModule.register({}),
    DevicesModule,
    MessagesModule,
    PresenceModule,
    PushModule,
  ],
  controllers: [ChatsController],
  providers: [ChatGateway, ChatsService],
})
export class ChatModule {}
