import type { RedisService } from '../redis/redis.service';

// Fixed window: the first hit in a window sets its expiry. Atomic, so
// concurrent sockets can't both see "first".
const HIT = `local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return n`;

/** node-redis queues commands while reconnecting, so an outage hangs, not throws. */
const REDIS_TIMEOUT_MS = 250;

/**
 * Counts one hit against `key`; true while the window's count is within
 * `limit`. Rejects if Redis errors or takes over 250 ms.
 */
export async function wsRateHit(
  redis: Pick<RedisService, 'eval'>,
  key: string,
  limit: number,
  windowMs: number,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('ws_rate_timeout')),
      REDIS_TIMEOUT_MS,
    );
  });
  try {
    const n = await Promise.race([
      redis.eval(HIT, [key], [String(windowMs)]),
      timeout,
    ]);
    return Number(n) <= limit;
  } finally {
    clearTimeout(timer);
  }
}
