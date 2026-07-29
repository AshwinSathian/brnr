import {
  BlockChatRequestDto,
  BlockChatResponseDto,
  BRNR_BLOCK_ROUTES,
  BRNR_CHATS_ROUTES,
  BRNR_REPORTS_ROUTES,
  BrnrChatAvailabilityResponseDto,
  CHAT_ID_REGEX,
  ReportBundleRequestDto,
  ReportBundleResponseDto,
} from '@brnr/contracts';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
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
import { UserId } from '../common/auth/user-id.decorator';
import { BlockService } from './block.service';
import { ChatsService } from './chats.service';
import { ReportsService } from './reports.service';

@ApiTags('chats')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller(BRNR_CHATS_ROUTES.root)
export class ChatsController {
  constructor(
    private readonly chats: ChatsService,
    private readonly reports: ReportsService,
    private readonly block: BlockService,
  ) {}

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

  @ApiOperation({
    summary: 'Submit a report bundle',
    description:
      'Voluntary client-side disclosure (Signal-model): the reporting device bundles ' +
      'flagged messages it already holds decrypted, plus category/note/platform, and the ' +
      'server never decrypts anything from the non-reporting party. See docs/relaunch/02-trust-safety-compliance.md §3.1.',
  })
  @ApiParam({
    name: 'chatId',
    description: '12-character alphanumeric chat ID',
  })
  @ApiResponse({ status: 201, description: 'Report bundle stored.' })
  @ApiResponse({
    status: 400,
    description: 'Invalid chat ID or bundle payload.',
  })
  @ApiResponse({ status: 401, description: 'Unauthenticated.' })
  @ApiResponse({
    status: 429,
    description: 'Too many reports from this client.',
  })
  // @nestjs/throttler v6 ttl is milliseconds, not seconds — 1 day.
  @Throttle({ default: { limit: 3, ttl: 86_400_000 } })
  @Post(BRNR_REPORTS_ROUTES.reportPattern)
  async report(
    @Param('chatId') chatId: string,
    @Body() dto: ReportBundleRequestDto,
  ): Promise<ReportBundleResponseDto> {
    if (!CHAT_ID_REGEX.test(chatId)) {
      throw new BadRequestException('Invalid chat ID format');
    }
    return this.reports.submitReport(chatId, dto);
  }

  @ApiOperation({
    summary: 'Block (freeze) a chat',
    description:
      'BRNR has no persistent identity to block a person — only a chat code to freeze. ' +
      'Marks the chat rendezvous frozen for the remainder of its own TTL (no unblock ever ' +
      'needed) and force-disconnects every other live socket in the room. ' +
      'See docs/relaunch/02-trust-safety-compliance.md §3.2.',
  })
  @ApiParam({
    name: 'chatId',
    description: '12-character alphanumeric chat ID',
  })
  @ApiResponse({ status: 201, description: 'Chat frozen.' })
  @ApiResponse({ status: 400, description: 'Invalid chat ID or payload.' })
  @ApiResponse({ status: 401, description: 'Unauthenticated.' })
  @ApiResponse({
    status: 403,
    description: 'Caller is not a participant of this chat.',
  })
  // @nestjs/throttler v6 ttl is milliseconds, not seconds — 1 hour.
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  @Post(BRNR_BLOCK_ROUTES.blockPattern)
  async blockChat(
    @Param('chatId') chatId: string,
    @Body() dto: BlockChatRequestDto,
    @UserId() userId: string,
  ): Promise<BlockChatResponseDto> {
    if (!CHAT_ID_REGEX.test(chatId)) {
      throw new BadRequestException('Invalid chat ID format');
    }
    return this.block.block(chatId, userId, dto.participantId, dto.deviceId);
  }
}
