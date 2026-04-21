import { Module } from '@nestjs/common';
import { RedisModule } from '../redis/redis.module';
import { DevicesController } from './devices.controller';
import { DevicesService } from './devices.service';
import { DeviceRepo, RedisDeviceRepo } from './repos/device.repo';

@Module({
  imports: [RedisModule],
  controllers: [DevicesController],
  providers: [
    DevicesService,
    {
      provide: DeviceRepo,
      useClass: RedisDeviceRepo,
    },
  ],
  exports: [DeviceRepo, DevicesService],
})
export class DevicesModule {}
