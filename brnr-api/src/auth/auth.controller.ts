import {
  BRNR_AUTH_ROUTES,
  BrnrBurnerResponseDto,
  BrnrMeResponseDto,
  BrnrRefreshRequestDto,
  BrnrRefreshResponseDto,
} from '@brnr/contracts';
import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { UserId } from '../common/auth/user-id.decorator';
import { clientIp } from '../common/net/client-ip';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';

@ApiTags('auth')
@Controller(BRNR_AUTH_ROUTES.root)
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @ApiOperation({
    summary: 'Create a burner identity',
    description:
      'Issues a new anonymous userId + access/refresh token pair. No PII is required or stored.',
  })
  @ApiResponse({
    status: 201,
    description: 'Burner created successfully.',
    type: BrnrBurnerResponseDto,
  })
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post(BRNR_AUTH_ROUTES.burner)
  async createBurner(@Req() req: Request): Promise<BrnrBurnerResponseDto> {
    return this.auth.createBurner(
      clientIp(req.ip, req.headers['cf-connecting-ip']),
    );
  }

  @ApiOperation({
    summary: 'Refresh tokens',
    description:
      'Rotates the access + refresh token pair. Detects and revokes reused refresh tokens (family tracking).',
  })
  @ApiResponse({
    status: 200,
    description: 'Tokens rotated.',
    type: BrnrRefreshResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Invalid or expired refresh token.',
  })
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post(BRNR_AUTH_ROUTES.refresh)
  async refresh(
    @Body() dto: BrnrRefreshRequestDto,
  ): Promise<BrnrRefreshResponseDto> {
    return this.auth.refresh(dto);
  }

  @ApiOperation({
    summary: 'Get current identity',
    description: 'Returns the userId associated with the bearer token.',
  })
  @ApiResponse({
    status: 200,
    description: 'Identity returned.',
    type: BrnrMeResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Unauthenticated.' })
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Get(BRNR_AUTH_ROUTES.me)
  me(@UserId() userId: string): BrnrMeResponseDto {
    return this.auth.getMe(userId);
  }
}
