import { Module } from '@nestjs/common';
import { ChatRosterRepo } from './chat-roster.repo';
import { PresenceRegistry } from './presence.registry';

@Module({
  providers: [ChatRosterRepo, PresenceRegistry],
  exports: [ChatRosterRepo, PresenceRegistry],
})
export class PresenceModule {}
