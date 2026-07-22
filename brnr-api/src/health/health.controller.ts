import { Controller, Get, HttpCode, HttpStatus, Res } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { RedisService } from '../redis/redis.service';

type CheckResult = 'ok' | 'fail';

type HealthResponse = Readonly<{
  status: 'ok' | 'degraded';
  checks: { redis: CheckResult };
}>;

@ApiTags('infra')
@Controller('health')
@SkipThrottle()
export class HealthController {
  constructor(private readonly redis: RedisService) {}

  @ApiOperation({
    summary: 'Health check',
    description:
      'Returns status "ok" (HTTP 200) when all dependencies are healthy, ' +
      '"degraded" (HTTP 503) if Redis is unreachable.',
  })
  @ApiResponse({ status: 200, description: 'All checks passed.' })
  @ApiResponse({ status: 503, description: 'One or more checks failed.' })
  @Get()
  @HttpCode(HttpStatus.OK)
  async getHealth(
    @Res({ passthrough: true }) res: Response,
  ): Promise<HealthResponse> {
    const redisOk = await this.redis.ping();
    const redisCheck: CheckResult = redisOk ? 'ok' : 'fail';

    if (!redisOk) {
      res.status(HttpStatus.SERVICE_UNAVAILABLE);
      return { status: 'degraded', checks: { redis: redisCheck } };
    }

    return { status: 'ok', checks: { redis: redisCheck } };
  }
}
