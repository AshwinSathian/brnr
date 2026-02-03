import {
  BRNR_AUTH_ROUTES,
  BrnrBurnerResponseDto,
  BrnrMeResponseDto,
  BrnrRefreshRequestDto,
  BrnrRefreshResponseDto,
} from '@brnr/contracts';
import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { UserId } from '../common/auth/user-id.decorator';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';

@Controller(BRNR_AUTH_ROUTES.root)
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  // stricter throttling on burner + refresh only
  @Throttle({ default: { limit: 5, ttl: 60 } }) // 5/min per IP (v1)
  @Post(BRNR_AUTH_ROUTES.burner)
  async createBurner(): Promise<BrnrBurnerResponseDto> {
    return this.auth.createBurner();
  }

  @Throttle({ default: { limit: 10, ttl: 60 } }) // 10/min per IP (v1)
  @Post(BRNR_AUTH_ROUTES.refresh)
  async refresh(
    @Body() dto: BrnrRefreshRequestDto,
  ): Promise<BrnrRefreshResponseDto> {
    return this.auth.refresh(dto);
  }

  @UseGuards(JwtAuthGuard)
  @Get(BRNR_AUTH_ROUTES.me)
  me(@UserId() userId: string): BrnrMeResponseDto {
    return this.auth.getMe(userId);
  }
}
