import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { RedisService } from '../redis/redis.service';

@ApiTags('infra')
@Controller('health')
@SkipThrottle()
export class HealthController {
  constructor(private readonly redis: RedisService) {}

  @ApiOperation({ summary: 'Health check', description: 'Returns 200 when Redis is reachable, 503 otherwise.' })
  @ApiResponse({ status: 200, description: 'Service healthy.' })
  @ApiResponse({ status: 503, description: 'Redis unreachable.' })
  @Get()
  @HttpCode(HttpStatus.OK)
  async getHealth(@Res({ passthrough: true }) res: Response): Promise<object> {
    const redisOk = await this.redis.ping();

    if (!redisOk) {
      res.status(HttpStatus.SERVICE_UNAVAILABLE);
      return { ok: false, redis: 'down' };
    }

    return { ok: true, redis: 'up' };
  }
}
