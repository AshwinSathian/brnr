import { Module } from '@nestjs/common';
import { RedisModule } from '../redis/redis.module';
import { ChatRecordRepo } from './chat-record.repo';
import { MessageStoreService } from './message-store.service';

@Module({
  imports: [RedisModule],
  providers: [MessageStoreService, ChatRecordRepo],
  exports: [MessageStoreService, ChatRecordRepo],
})
export class MessagesModule {}
