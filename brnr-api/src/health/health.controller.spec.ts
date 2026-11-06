import type { Response } from 'express';
import type { RedisService } from '../redis/redis.service';
import { HealthController } from './health.controller';

const res = () => ({ status: jest.fn() }) as unknown as Response;

describe('HealthController', () => {
  it('reports the build it runs, so the live commit is visible (TO-3)', async () => {
    const redis = { ping: async () => true } as unknown as RedisService;
    const body = await new HealthController(redis).getHealth(res());
    // scripts/release.mjs stamps the release id into build-id.js; unstamped builds say "dev".
    expect(body).toEqual({
      status: 'ok',
      build: 'dev',
      checks: { redis: 'ok' },
    });
  });

  it('answers 503 when Redis is down', async () => {
    const r = res();
    const redis = { ping: async () => false } as unknown as RedisService;
    const body = await new HealthController(redis).getHealth(r);
    expect(r.status).toHaveBeenCalledWith(503);
    expect(body.status).toBe('degraded');
  });
});
