import { Module } from '@nestjs/common';
import { RedisModule } from '../redis/redis.module';
import { ChatRosterRepo } from './chat-roster.repo';
import { PresenceRegistry } from './presence.registry';

@Module({
  imports: [RedisModule],
  providers: [ChatRosterRepo, PresenceRegistry],
  exports: [ChatRosterRepo, PresenceRegistry],
})
export class PresenceModule {}
