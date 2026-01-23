import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PresenceModule } from 'src/presence/presence.module';
import { PushModule } from 'src/push/push.module';
import { DevicesModule } from '../devices/devices.module';
import { MessagesModule } from '../messages/messages.module';
import { ChatGateway } from './chat.gateway';

@Module({
  imports: [
    JwtModule.register({}),
    DevicesModule,
    MessagesModule,
    PresenceModule,
    PushModule,
  ],
  providers: [ChatGateway],
})
export class ChatModule {}
