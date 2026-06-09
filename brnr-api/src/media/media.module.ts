import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { RedisModule } from '../redis/redis.module';
import { MediaController } from './media.controller';
import { MediaStoreService } from './media-store.service';

@Module({
  imports: [RedisModule, ScheduleModule.forRoot()],
  controllers: [MediaController],
  providers: [MediaStoreService],
})
export class MediaModule {}
