import { Controller, Get, HttpCode, HttpStatus, Res } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { BUILD_ID } from '../build-id';
import { RedisService } from '../redis/redis.service';

type CheckResult = 'ok' | 'fail';

type HealthResponse = Readonly<{
  status: 'ok' | 'degraded';
  build: string;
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
      return {
        status: 'degraded',
        build: BUILD_ID,
        checks: { redis: redisCheck },
      };
    }

    return { status: 'ok', build: BUILD_ID, checks: { redis: redisCheck } };
  }
}
