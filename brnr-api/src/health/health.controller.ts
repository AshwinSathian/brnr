import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Res,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { RedisService } from '../redis/redis.service';

@Controller('health')
@SkipThrottle()
export class HealthController {
  constructor(private readonly redis: RedisService) {}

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
