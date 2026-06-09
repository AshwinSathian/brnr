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
import { Throttle } from '@nestjs/throttler';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ChatsService } from './chats.service';

@ApiTags('chats')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller(BRNR_CHATS_ROUTES.root)
export class ChatsController {
  constructor(private readonly chats: ChatsService) {}

  @ApiOperation({
    summary: 'Check chat availability',
    description:
      'Returns whether a chat has room for another participant (max 2 per chat).',
  })
  @ApiParam({
    name: 'chatId',
    description: '12-character alphanumeric chat ID',
  })
  @ApiResponse({
    status: 200,
    description: 'Availability status returned.',
    schema: {
      properties: {
        participantCount: { type: 'integer', enum: [0, 1, 2] },
        status: { type: 'string', enum: ['open', 'waiting', 'full'] },
      },
      required: ['participantCount', 'status'],
    },
  })
  @ApiResponse({ status: 400, description: 'Invalid chat ID format.' })
  @ApiResponse({ status: 401, description: 'Unauthenticated.' })
  @Throttle({ default: { limit: 30, ttl: 60 } })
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
