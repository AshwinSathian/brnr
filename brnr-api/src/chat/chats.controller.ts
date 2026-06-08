import {
  BRNR_CHATS_ROUTES,
  BrnrChatAvailabilityResponseDto,
  CHAT_ID_REGEX,
} from '@brnr/contracts';
import {
  BadRequestException,
  Controller,
  Get,
  Param,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ChatsService } from './chats.service';

@UseGuards(JwtAuthGuard)
@Controller(BRNR_CHATS_ROUTES.root)
export class ChatsController {
  constructor(private readonly chats: ChatsService) {}

  @Get(BRNR_CHATS_ROUTES.availabilityPattern)
  async getAvailability(
    @Param('chatId') chatId: string,
  ): Promise<BrnrChatAvailabilityResponseDto> {
    if (!CHAT_ID_REGEX.test(chatId)) {
      throw new BadRequestException('Invalid chat ID format');
    }
    return this.chats.getAvailability(chatId);
  }
}
