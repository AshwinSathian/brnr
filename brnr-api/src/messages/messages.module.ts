import { Module } from '@nestjs/common';
import { RedisModule } from '../redis/redis.module';
import { MessageStoreService } from './message-store.service';

@Module({
  imports: [RedisModule],
  providers: [MessageStoreService],
  exports: [MessageStoreService],
})
export class MessagesModule {}
