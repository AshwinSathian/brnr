import { Module } from '@nestjs/common';
import { DevicesController } from './devices.controller';
import { DevicesService } from './devices.service';
import { DeviceRepo, InMemoryDeviceRepo } from './repos/device.repo';

@Module({
  controllers: [DevicesController],
  providers: [
    DevicesService,
    {
      provide: DeviceRepo,
      useClass: InMemoryDeviceRepo,
    },
  ],
  exports: [DeviceRepo],
})
export class DevicesModule {}
