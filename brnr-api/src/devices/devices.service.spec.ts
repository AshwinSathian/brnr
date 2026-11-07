import { DevicePlatform } from '@brnr/contracts';
import { realRedis } from '../test/real-redis';
import { DevicesService } from './devices.service';
import { RedisDeviceRepo } from './repos/device.repo';

/** TO-6: device register and revoke, by owner only, on real Redis (db 15). */
describe('DevicesService + RedisDeviceRepo', () => {
  let t: Awaited<ReturnType<typeof realRedis>>;
  let repo: RedisDeviceRepo;
  let svc: DevicesService;
  beforeEach(async () => {
    t = await realRedis();
    repo = new RedisDeviceRepo(t.redis, t.config, t.logger);
    svc = new DevicesService(repo, t.logger);
  });
  afterEach(() => t.cleanup());

  it('registers a device for its user with a 24 h life, and keeps createdAt on re-register', async () => {
    expect(
      await svc.register('u1', {
        deviceId: 'd1',
        platform: DevicePlatform.Web,
      }),
    ).toEqual({ ok: true });
    const first = await repo.getByUserDevice('u1', 'd1');
    expect(first).toMatchObject({
      userId: 'u1',
      deviceId: 'd1',
      platform: DevicePlatform.Web,
    });
    expect(first?.revoked).toBeFalsy();
    const [key] = await t.keys();
    expect(await t.redis.raw.ttl(key)).toBeGreaterThan(86_000);
    await svc.register('u1', { deviceId: 'd1', platform: DevicePlatform.Web });
    expect((await repo.getByUserDevice('u1', 'd1'))?.createdAt.getTime()).toBe(
      first?.createdAt.getTime(),
    );
  });

  it('is keyed by user: another user never sees or revokes it', async () => {
    await svc.register('u1', { deviceId: 'd1', platform: DevicePlatform.Web });
    expect(await repo.getByUserDevice('u2', 'd1')).toBeNull();
    await svc.revoke('u2', 'd1');
    expect((await repo.getByUserDevice('u1', 'd1'))?.revoked).toBeFalsy();
  });

  it('revoke is sticky across a re-register, and idempotent on unknown devices', async () => {
    await svc.register('u1', { deviceId: 'd1', platform: DevicePlatform.Web });
    await svc.revoke('u1', 'd1');
    await svc.register('u1', { deviceId: 'd1', platform: DevicePlatform.Web });
    expect(await repo.getByUserDevice('u1', 'd1')).toMatchObject({
      revoked: true,
    });
    await expect(svc.revoke('u1', 'nope')).resolves.toEqual({ ok: true });
  });
});
