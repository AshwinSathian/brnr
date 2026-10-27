import { randomBytes } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { AppLogger } from '../common/logger/logger.service';
import type { Env } from '../config/env.schema';
import { RedisService } from '../redis/redis.service';

/**
 * A RedisService on the machine's real Redis (REDIS_TEST_URL, default localhost:6379) under a
 * throwaway key prefix, for the Lua concurrency specs. `cleanup` deletes every key it made.
 */
export async function realRedis(overrides: Partial<Env> = {}) {
  const prefix = `brnr-jest:${randomBytes(4).toString('hex')}:`;
  const env: Partial<Env> = {
    REDIS_URL: process.env.REDIS_TEST_URL ?? 'redis://127.0.0.1:6379',
    REDIS_KEY_PREFIX: prefix,
    SESSION_GRACE_SEC: 600,
    ...overrides,
  };
  const config = {
    get: (k: keyof Env) => env[k],
  } as unknown as ConfigService<Env, true>;
  const logger = {
    log: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    debug: () => undefined,
  } as unknown as AppLogger;
  const redis = new RedisService(config, logger, null);
  await redis.onModuleInit();
  return {
    redis,
    config,
    logger,
    prefix,
    env,
    async keys(): Promise<string[]> {
      const out: string[] = [];
      for await (const batch of redis.raw.scanIterator({
        MATCH: `${prefix}*`,
      }))
        out.push(...batch);
      return out;
    },
    async cleanup(): Promise<void> {
      const ks: string[] = [];
      for await (const batch of redis.raw.scanIterator({ MATCH: `${prefix}*` }))
        ks.push(...batch);
      if (ks.length) await redis.raw.del(ks);
      await redis.onModuleDestroy();
    },
  };
}
