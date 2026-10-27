import { Module } from '@nestjs/common';
import { PresenceRegistry } from './presence.registry';

@Module({
  providers: [PresenceRegistry],
  exports: [PresenceRegistry],
})
export class PresenceModule {}
