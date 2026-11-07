import { parseMemoryUse, RedisService } from './redis.service';

describe('Redis memory use (ZSEC-1)', () => {
  it('reads used_memory over maxmemory, 0 without a limit', () => {
    expect(
      parseMemoryUse(
        '# Memory\r\nused_memory:201326592\r\nused_memory_human:192M\r\nmaxmemory:268435456\r\n',
      ),
    ).toBe(0.75);
    expect(parseMemoryUse('used_memory:5\r\nmaxmemory:0\r\n')).toBe(0);
  });

  it('asks Redis at most once a second, and fails open', async () => {
    const info = jest
      .fn()
      .mockResolvedValueOnce('used_memory:9\r\nmaxmemory:10\r\n')
      .mockRejectedValueOnce(new Error('NOPERM'));
    const svc = new RedisService(
      {} as never,
      { warn: jest.fn() } as never,
      null,
    );
    (svc as unknown as { client: unknown }).client = { info };
    expect(await svc.memoryUse(0)).toBe(0.9);
    expect(await svc.memoryUse(999)).toBe(0.9);
    expect(info).toHaveBeenCalledTimes(1);
    expect(await svc.memoryUse(1000)).toBe(0);
  });

  it('answers 0 when INFO hangs (a reconnect), within ~250 ms', async () => {
    const svc = new RedisService(
      {} as never,
      { warn: jest.fn() } as never,
      null,
    );
    (svc as unknown as { client: unknown }).client = {
      info: () => new Promise(() => undefined),
    };
    const t0 = Date.now();
    expect(await svc.memoryUse()).toBe(0);
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});

describe('Redis reconnect', () => {
  it('tells listeners once Redis is back after losing it, not on the first connect', () => {
    const { EventEmitter } =
      jest.requireActual<typeof import('node:events')>('node:events');
    const svc = new RedisService(
      {} as never,
      { warn: jest.fn(), log: jest.fn(), error: jest.fn() } as never,
      null,
    );
    const client = new EventEmitter();
    (svc as unknown as { watch(c: unknown): void }).watch(client);
    const back = jest.fn();
    svc.onReconnect(back);
    client.emit('ready');
    expect(back).not.toHaveBeenCalled();
    client.emit('reconnecting');
    client.emit('ready');
    expect(back).toHaveBeenCalledTimes(1);
    client.emit('ready');
    expect(back).toHaveBeenCalledTimes(1);
  });
});
