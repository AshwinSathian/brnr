import {
  BlockChatRequestDto,
  BlockChatResponseDto,
  BRNR_CHATS_ROUTES,
  BRNR_BLOCK_ROUTES,
  BRNR_REPORTS_ROUTES,
  ChatAvailabilityRequestDto,
  ChatAvailabilityResponseDto,
  CreateChatRequestDto,
  CreateChatResponseDto,
  ReportRequestDto,
  ReportResponseDto,
} from '@brnr/contracts';
import {
  Body,
  Controller,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { UserId } from '../common/auth/user-id.decorator';
import { clientIp } from '../common/net/client-ip';
import { BlockService } from './block.service';
import { ChatsService } from './chats.service';
import { ReportsService } from './reports.service';

const ipOf = (req: Request) =>
  clientIp(req.ip, req.headers['cf-connecting-ip']);

/** Chat codes travel only in POST bodies, never in a URL (D5). */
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
    summary: 'Create a chat',
    description:
      "Generates a 12-char Crockford code, claims seat 1 for the caller's chat-scoped device and registers that device. The chat ends 24 h later whatever happens.",
  })
  @ApiResponse({ status: 201, description: '{ code, chatEndsAt }' })
  @ApiResponse({ status: 429, description: '10 a minute or 200 a day per IP.' })
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post()
  create(
    @UserId() userId: string,
    @Req() req: Request,
    @Body() dto: CreateChatRequestDto,
  ): Promise<CreateChatResponseDto> {
    return this.chats.create(userId, ipOf(req), dto);
  }

  @ApiOperation({
    summary: 'Check whether a chat can be joined',
    description:
      "`not_found`, `waiting` (one seat taken) or `unavailable` (full, ended or wiped). While waiting, the creator's published bundle comes too.",
  })
  @ApiResponse({ status: 200, description: '{ status, bundle? }' })
  @ApiResponse({
    status: 429,
    description: '30 a minute, or 20 not_found answers an hour, per IP.',
  })
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @HttpCode(200)
  @Post(BRNR_CHATS_ROUTES.availability)
  async availability(
    @Req() req: Request,
    @Body() dto: ChatAvailabilityRequestDto,
  ): Promise<ChatAvailabilityResponseDto> {
    return this.chats.availability(dto.code, ipOf(req));
  }

  @ApiOperation({
    summary: 'Report messages',
    description:
      'Verified disclosure (D14): each item is checked against the stored envelope and its message key. The reporter must hold a seat.',
  })
  @ApiResponse({
    status: 201,
    description: 'Report stored, with per-item verdicts.',
  })
  @ApiResponse({
    status: 403,
    description: 'Caller holds no seat in this chat.',
  })
  // Throttler v6 ttl is milliseconds: 3 a day.
  @Throttle({ default: { limit: 3, ttl: 86_400_000 } })
  @Post(BRNR_REPORTS_ROUTES.reports)
  report(
    @Req() req: Request,
    @Body() dto: ReportRequestDto,
  ): Promise<ReportResponseDto> {
    return this.reports.submitReport(dto, ipOf(req));
  }

  @ApiOperation({
    summary: 'Block (close) a chat',
    description:
      'Ends the chat for both seats; no one can rejoin with its code. Authorised by the seat secret.',
  })
  @ApiResponse({ status: 201, description: 'Chat closed.' })
  @ApiResponse({
    status: 403,
    description: 'Caller holds no seat in this chat.',
  })
  // 10 an hour.
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  @Post(BRNR_BLOCK_ROUTES.block)
  blockChat(@Body() dto: BlockChatRequestDto): Promise<BlockChatResponseDto> {
    return this.block.block(dto);
  }
}
