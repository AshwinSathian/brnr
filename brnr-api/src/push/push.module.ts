import { Module } from '@nestjs/common';
import { DevicesModule } from '../devices/devices.module';
import { ApnsProvider } from './providers/apns.provider';
import { FcmProvider } from './providers/fcm.provider';
import { PushService } from './push.service';

@Module({
  imports: [DevicesModule],
  providers: [PushService, FcmProvider, ApnsProvider],
  exports: [PushService],
})
export class PushModule {}
