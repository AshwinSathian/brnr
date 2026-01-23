import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { DevicesModule } from '../devices/devices.module';
import { MessagesModule } from '../messages/messages.module';
import { ChatGateway } from './chat.gateway';

@Module({
  imports: [
    // JwtService for manual token verification in ClientHello (same secret as REST).
    JwtModule.register({}),
    DevicesModule,
    MessagesModule,
  ],
  providers: [ChatGateway],
})
export class ChatModule {}
