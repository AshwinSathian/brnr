import type { RedisService } from '../redis/redis.service';

// Fixed window: the first hit in a window sets its expiry. Atomic, so
// concurrent sockets can't both see "first". A hit counts `cost` (1, or bytes).
const HIT = `local n = redis.call('INCRBY', KEYS[1], ARGV[2])
if n == tonumber(ARGV[2]) then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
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
  cost = 1,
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
      redis.eval(HIT, [key], [String(windowMs), String(cost)]),
      timeout,
    ]);
    return Number(n) <= limit;
  } finally {
    clearTimeout(timer);
  }
}

const REFUND = `if redis.call('EXISTS', KEYS[1]) == 1 then return redis.call('DECRBY', KEYS[1], ARGV[1]) end
return 0`;

/**
 * Gives back `cost` from a window that still exists (a send that stored nothing). A window
 * that already expired is left alone, so a refund never makes a key without an expiry.
 */
export async function wsRateRefund(
  redis: Pick<RedisService, 'eval'>,
  key: string,
  cost: number,
): Promise<void> {
  await redis.eval(REFUND, [key], [String(cost)]);
}

const local = new Map<string, { count: number; resetAt: number }>();

/**
 * In-process fallback for when Redis is slow or down, so a flood that stalls
 * Redis can't also switch the limits off. Same fixed window, per process.
 * ponytail: per-process counts; fine while the API runs as one instance.
 */
export function localRateHit(
  key: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
  cap = 50_000,
  cost = 1,
): boolean {
  if (local.size >= cap) {
    for (const [k, v] of local) if (v.resetAt <= now) local.delete(k);
    // Still full of live keys (e.g. rotating IPv6 /64s): drop the oldest down
    // to 90%, so memory stays bounded and this sweep stays rare.
    for (const k of local.keys()) {
      if (local.size < cap * 0.9) break;
      local.delete(k);
    }
  }
  let bucket = local.get(key);
  if (!bucket || bucket.resetAt <= now) {
    local.delete(key); // re-insert at the back: Map order = age
    bucket = { count: 0, resetAt: now + windowMs };
    local.set(key, bucket);
  }
  bucket.count += cost;
  return bucket.count <= limit;
}
