import { REDIS_PREFIX } from '@brnr/contracts';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { envSchema } from '../config/env.schema';
import { RedisService } from '../redis/redis.service';
import type { OneTimePrekeyPublic } from '@brnr/contracts';
import { OTP_POOL_CAP, OneTimePrekeyRepo } from './one-time-prekey.repo';

const pk = (i: number): string => Buffer.alloc(32, i).toString('base64url');

/**
 * Minimal in-memory Redis fake covering only the list/TTL primitives
 * OneTimePrekeyRepo depends on. Mirrors the InMemoryRedisService pattern used
 * in message-store.service.spec.ts. Each method body is synchronous (wrapped
 * in Promise.resolve() with no intervening await), so concurrent callers
 * racing via Promise.all still serialize through the single JS event-loop
 * turn the way a single atomic Redis LPOP command would — this is what makes
 * the concurrency test below a faithful stand-in for real Redis semantics.
 */
class InMemoryRedisService {
  private readonly lists = new Map<string, string[]>();
  private readonly ttlSec = new Map<string, number>();

  private readonly flags = new Set<string>();

  setNx(key: string, _value: string, _ttlSec: number): Promise<boolean> {
    if (this.flags.has(key)) return Promise.resolve(false);
    this.flags.add(key);
    return Promise.resolve(true);
  }

  rPush(key: string, value: string): Promise<number> {
    const list = this.lists.get(key) ?? [];
    list.push(value);
    this.lists.set(key, list);
    return Promise.resolve(list.length);
  }

  lPop(key: string): Promise<string | null> {
    const list = this.lists.get(key);
    if (!list || list.length === 0) return Promise.resolve(null);
    const value = list.shift() as string;
    this.lists.set(key, list);
    return Promise.resolve(value);
  }

  lLen(key: string): Promise<number> {
    return Promise.resolve((this.lists.get(key) ?? []).length);
  }

  expire(key: string, ttlSec: number): Promise<void> {
    this.ttlSec.set(key, ttlSec);
    return Promise.resolve();
  }

  ttl(key: string): Promise<number> {
    return Promise.resolve(this.ttlSec.get(key) ?? -2);
  }
}

// Baseline required env vars (JWT secrets, REDIS_URL, REPORT_BUNDLE_ENCRYPTION_KEY)
// are set by test/env-setup.ts (jest `setupFiles`), which runs before this file.

describe('OneTimePrekeyRepo', () => {
  let repo: OneTimePrekeyRepo;
  let redis: InMemoryRedisService;

  const chatId = 'a1b2c3d4e5f6';
  const participantId = 'targetParticipant1';

  beforeEach(async () => {
    process.env.REDIS_URL = 'redis://localhost:6379';
    process.env.REDIS_KEY_PREFIX = REDIS_PREFIX;

    const mod = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          validate: (raw) => envSchema.parse(raw),
        }),
      ],
      providers: [
        OneTimePrekeyRepo,
        { provide: RedisService, useClass: InMemoryRedisService },
      ],
    }).compile();

    repo = mod.get(OneTimePrekeyRepo);
    redis = mod.get(RedisService);
  });

  it('count() is 0 for an unpublished pool and publish() grows it', async () => {
    expect(await repo.count(chatId, participantId)).toBe(0);

    await repo.publish(chatId, participantId, [
      { otpId: 1, pk: pk(1) },
      { otpId: 2, pk: pk(2) },
    ]);

    expect(await repo.count(chatId, participantId)).toBe(2);
  });

  it('publish() is additive across calls (tops up rather than replacing)', async () => {
    await repo.publish(chatId, participantId, [{ otpId: 1, pk: pk(1) }]);
    await repo.publish(chatId, participantId, [{ otpId: 2, pk: pk(2) }]);

    expect(await repo.count(chatId, participantId)).toBe(2);
  });

  it('publish() stops at OTP_POOL_CAP entries per seat', async () => {
    const batch = (from: number) =>
      Array.from({ length: 60 }, (_, i) => ({
        otpId: from + i,
        pk: pk((from + i) % 200),
      }));
    await repo.publish(chatId, participantId, batch(1));
    await repo.publish(chatId, participantId, batch(61));
    await repo.publish(chatId, participantId, batch(121));

    expect(await repo.count(chatId, participantId)).toBe(OTP_POOL_CAP);
  });

  it('publish() refreshes the pool TTL to 24 h (OTP_POOL_MAX_AGE_MS)', async () => {
    await repo.publish(chatId, participantId, [{ otpId: 1, pk: pk(1) }]);
    const ttl = await redis.ttl(
      `${REDIS_PREFIX}otp:${chatId}:${participantId}`,
    );
    expect(ttl).toBe(24 * 60 * 60);
  });

  it('popOne() returns null for an empty pool and never throws', async () => {
    await expect(repo.popOne(chatId, participantId)).resolves.toBeNull();
  });

  it('popOne() returns entries in FIFO order and drains the pool exactly once each', async () => {
    await repo.publish(chatId, participantId, [
      { otpId: 1, pk: pk(1) },
      { otpId: 2, pk: pk(2) },
      { otpId: 3, pk: pk(3) },
    ]);

    expect((await repo.popOne(chatId, participantId))?.otpId).toBe(1);
    expect((await repo.popOne(chatId, participantId))?.otpId).toBe(2);
    expect((await repo.popOne(chatId, participantId))?.otpId).toBe(3);
    expect(await repo.popOne(chatId, participantId)).toBeNull();
  });

  /**
   * Provable-atomicity test (RFC AC for task 2): fire 20 concurrent popOne()
   * calls against a pool of exactly 20 distinct entries. Under a correct
   * atomic pop (LPOP in real Redis; a synchronous mutation with no await gap
   * in this in-memory fake, faithfully modeling LPOP's single-command
   * atomicity), every call must return a distinct otpId, none may error,
   * and none may return null (pool exactly matches call count) or a
   * duplicate. A read-then-delete race would manifest here as duplicate
   * otpKeyIds and/or unexpected nulls.
   */
  it('20 concurrent popOne() calls against a pool of 20 return 20 distinct otpIds, no duplicates, no errors', async () => {
    const entries: OneTimePrekeyPublic[] = Array.from(
      { length: 20 },
      (_, i) => ({ otpId: i + 1, pk: pk(i + 1) }),
    );
    await repo.publish(chatId, participantId, entries);
    expect(await repo.count(chatId, participantId)).toBe(20);

    const results = await Promise.all(
      Array.from({ length: 20 }, () => repo.popOne(chatId, participantId)),
    );

    expect(results.every((r) => r !== null)).toBe(true);
    const ids = results.map((r) => r?.otpId);
    expect(new Set(ids).size).toBe(20);
    expect(await repo.count(chatId, participantId)).toBe(0);

    // A 21st pop against the now-drained pool must return null, not throw
    // and not resurrect a previously-issued entry.
    expect(await repo.popOne(chatId, participantId)).toBeNull();
  });

  it('pools for different (chatId, participantId) pairs are isolated', async () => {
    await repo.publish(chatId, participantId, [{ otpId: 1, pk: pk(1) }]);
    await repo.publish(chatId, 'otherParticipant1', [
      { otpId: 2, pk: pk(2) },
      { otpId: 3, pk: pk(3) },
    ]);

    expect(await repo.count(chatId, participantId)).toBe(1);
    expect(await repo.count(chatId, 'otherParticipant1')).toBe(2);
  });

  it('publish() with an empty batch is a no-op', async () => {
    await repo.publish(chatId, participantId, []);
    expect(await repo.count(chatId, participantId)).toBe(0);
  });

  it('popOne() returns only { otpId, pk } and skips entries older than 24 h', async () => {
    const t0 = 1_000_000;
    await repo.publish(chatId, participantId, [{ otpId: 1, pk: pk(1) }], t0);
    await repo.publish(
      chatId,
      participantId,
      [{ otpId: 2, pk: pk(2) }],
      t0 + 60 * 60 * 1000,
    );
    const later = t0 + 24 * 60 * 60 * 1000 + 1;
    expect(await repo.popOne(chatId, participantId, later)).toEqual({
      otpId: 2,
      pk: pk(2),
    });
    expect(await repo.popOne(chatId, participantId, later)).toBeNull();
  });

  it('popOne() skips malformed entries', async () => {
    await redis.rPush(`${REDIS_PREFIX}otp:${chatId}:${participantId}`, '{bad');
    await redis.rPush(
      `${REDIS_PREFIX}otp:${chatId}:${participantId}`,
      JSON.stringify({ otpKeyId: 'v1', otpPubKeyB64: 'x' }),
    );
    await repo.publish(chatId, participantId, [{ otpId: 7, pk: pk(7) }]);
    expect((await repo.popOne(chatId, participantId))?.otpId).toBe(7);
  });

  it('publish() never pools the same otpId twice', async () => {
    await repo.publish(chatId, participantId, [{ otpId: 1, pk: pk(1) }]);
    await repo.publish(chatId, participantId, [
      { otpId: 1, pk: pk(1) },
      { otpId: 2, pk: pk(2) },
    ]);
    expect(await repo.count(chatId, participantId)).toBe(2);
  });
});
