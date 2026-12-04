import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import type { AppLogger } from '../common/logger/logger.service';
import type { Env } from '../config/env.schema';
import { RedisService } from '../redis/redis.service';

/**
 * REDIS_TEST_URL, else db 15 on BRNR's own Redis (infra/redis) as `brnr-test`, a user that can
 * only touch brnr-jest:* and brnr-e2e:* keys. db 0 there is production.
 */
export function testRedisUrl(): string {
  if (process.env.REDIS_TEST_URL) return process.env.REDIS_TEST_URL;
  let pass = '';
  try {
    const auth = readFileSync(join(homedir(), '.brnr/redis/auth.conf'), 'utf8');
    pass = /^user brnr-test on >(\S+)/m.exec(auth)?.[1] ?? '';
  } catch {
    // No local BRNR Redis: the connect fails with a clear NOAUTH/ECONNREFUSED.
  }
  return `redis://${pass ? `brnr-test:${pass}@` : ''}127.0.0.1:6380/15`;
}

/**
 * db 15 also holds the e2e stack's brnr-e2e:* keys (tens of thousands after a few runs, each
 * with a TTL). SCAN's default of 10 keys a call made every cleanup thousands of round trips and
 * pushed specs past jest's 5 s timeout when the machine was busy.
 */
const SCAN_COUNT = 1000;

/**
 * A RedisService on db 15 of a real Redis under a throwaway key prefix, for the Lua concurrency
 * specs. `cleanup` deletes every key it made. Any other db is refused, so a typo can never
 * point the specs at production keys.
 */
export async function realRedis(overrides: Partial<Env> = {}) {
  const prefix = `brnr-jest:${randomBytes(4).toString('hex')}:`;
  const env: Partial<Env> = {
    REDIS_URL: testRedisUrl(),
    REDIS_KEY_PREFIX: prefix,
    SESSION_GRACE_SEC: 600,
    ...overrides,
  };
  if (new URL(env.REDIS_URL ?? '').pathname !== '/15') {
    throw new Error(
      'realRedis: tests use db 15 only (REDIS_TEST_URL=redis://…/15)',
    );
  }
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
        COUNT: SCAN_COUNT,
      }))
        out.push(...batch);
      return out;
    },
    async cleanup(): Promise<void> {
      const ks: string[] = [];
      for await (const batch of redis.raw.scanIterator({
        MATCH: `${prefix}*`,
        COUNT: SCAN_COUNT,
      }))
        ks.push(...batch);
      if (ks.length) await redis.raw.del(ks);
      await redis.onModuleDestroy();
    },
  };
}
