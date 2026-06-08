import { Module } from '@nestjs/common';
import { ShareLinkController } from './share-link.controller';

@Module({
  controllers: [ShareLinkController],
})
export class ShareLinkModule {}
