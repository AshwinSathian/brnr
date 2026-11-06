import { realRedis, testRedisUrl } from './real-redis';

describe('realRedis (TO-14)', () => {
  const saved = process.env.REDIS_TEST_URL;
  afterEach(() => {
    if (saved === undefined) delete process.env.REDIS_TEST_URL;
    else process.env.REDIS_TEST_URL = saved;
  });

  it('defaults to db 15 on the BRNR Redis, never db 0', () => {
    delete process.env.REDIS_TEST_URL;
    expect(testRedisUrl()).toMatch(/@?127\.0\.0\.1:6380\/15$/);
  });

  it('refuses any database but 15, before connecting', async () => {
    await expect(
      realRedis({ REDIS_URL: 'redis://127.0.0.1:6380/0' }),
    ).rejects.toThrow(/db 15/);
    process.env.REDIS_TEST_URL = 'redis://127.0.0.1:6380';
    await expect(realRedis()).rejects.toThrow(/db 15/);
  });
});
