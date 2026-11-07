import { realRedis } from '../../test/real-redis';
import { RedisRefreshTokenRepo } from './refresh-token.repo';

/** TO-6: refresh rotation and reuse detection rest on this repo; real Redis, db 15. */
describe('RedisRefreshTokenRepo', () => {
  let t: Awaited<ReturnType<typeof realRedis>>;
  let repo: RedisRefreshTokenRepo;
  beforeEach(async () => {
    t = await realRedis();
    repo = new RedisRefreshTokenRepo(t.redis, t.config, t.logger);
  });
  afterEach(() => t.cleanup());

  const record = (over: Partial<{ jti: string; expiresAt: Date }> = {}) => ({
    userId: 'user-1',
    tokenHash: 'h'.repeat(64),
    jti: 'jti-1',
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + 60_000),
    ...over,
  });

  it('stores one token per user, replaced on rotation, with a TTL', async () => {
    await repo.upsert(record());
    await repo.upsert(record({ jti: 'jti-2' }));
    expect(await repo.getByUserId('user-1')).toMatchObject({
      jti: 'jti-2',
      tokenHash: 'h'.repeat(64),
    });
    const [key] = await t.keys();
    const ttl = await t.redis.raw.ttl(key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60);
  });

  it('treats an expired record as gone and deletes it', async () => {
    await repo.upsert(record({ expiresAt: new Date(Date.now() - 1) }));
    expect(await repo.getByUserId('user-1')).toBeNull();
  });

  it('deletes by user (logout, reuse detection)', async () => {
    await repo.upsert(record());
    await repo.deleteByUserId('user-1');
    expect(await repo.getByUserId('user-1')).toBeNull();
  });

  it('remembers a consumed jti, per user, so a replay is caught', async () => {
    expect(await repo.isConsumed('user-1', 'jti-1')).toBe(false);
    await repo.markConsumed('user-1', 'jti-1', 60);
    expect(await repo.isConsumed('user-1', 'jti-1')).toBe(true);
    expect(await repo.isConsumed('user-2', 'jti-1')).toBe(false);
  });
});
