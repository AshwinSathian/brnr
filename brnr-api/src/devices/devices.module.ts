import { Module } from '@nestjs/common';
import { DevicesController } from './devices.controller';
import { DevicesService } from './devices.service';
import { InMemoryDeviceRepo } from './repos/device.repo';

@Module({
  controllers: [DevicesController],
  providers: [DevicesService, InMemoryDeviceRepo],
})
export class DevicesModule {}
