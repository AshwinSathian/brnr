import { createE2ee } from 'brnr-e2ee';
import { realRedis } from '../test/real-redis';
import { PrekeyBundleRepo } from './prekey-bundle.repo';
import { hashSeatSecret, newChatCode, SeatsRepo } from './seats.repo';

const lib = createE2ee();

/** A fresh prekey's bundle for `deviceId`: same device, a different bundle every call. */
function bundleFor(deviceId: string) {
  return lib.buildBundle({
    device: lib.generateIdentity(deviceId),
    prekey: lib.generatePrekey({ conversationId: 'c', prekeyId: 1 }),
  });
}

describe('PrekeyBundleRepo (real Redis)', () => {
  let ctx: Awaited<ReturnType<typeof realRedis>>;
  let repo: PrekeyBundleRepo;
  let chatId: string;
  let chatEndsAt: number;
  const pid = crypto.randomUUID();

  beforeEach(async () => {
    ctx = await realRedis();
    repo = new PrekeyBundleRepo(ctx.redis, ctx.config);
    chatId = newChatCode();
    const created = await new SeatsRepo(ctx.redis, ctx.config).create(
      chatId,
      '1h',
      {
        participantId: pid,
        deviceId: pid,
        boxPk: 'A'.repeat(43),
        secretHash: hashSeatSecret('s'),
      },
    );
    chatEndsAt = created!.chatEndsAt;
  });

  afterEach(() => ctx.cleanup());

  const bundleKey = async () =>
    (await ctx.keys()).find((k) => k.includes(':prekey:'))!;

  it('stores the bundle until the chat ends: PEXPIRETIME == chatEndsAt', async () => {
    expect(await repo.upsert(chatId, pid, bundleFor(pid), chatEndsAt)).toBe(
      'stored',
    );
    expect(await ctx.redis.raw.pExpireTime(await bundleKey())).toBe(chatEndsAt);
  });

  it('first publish wins: an identical republish is a no-op, a different one is refused', async () => {
    const first = bundleFor(pid);
    expect(await repo.upsert(chatId, pid, first, chatEndsAt)).toBe('stored');
    // Same bundle, keys in another order: canonical JSON is equal.
    const reordered = Object.fromEntries(
      Object.entries(first).reverse(),
    ) as typeof first;
    expect(await repo.upsert(chatId, pid, reordered, chatEndsAt)).toBe('same');
    expect(await repo.upsert(chatId, pid, bundleFor(pid), chatEndsAt)).toBe(
      'conflict',
    );
    expect((await repo.get(chatId, pid))?.bundle).toEqual(first);
    expect(await ctx.redis.raw.pExpireTime(await bundleKey())).toBe(chatEndsAt);
  });

  it('gives exactly one of 10 concurrent different publishes the key', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        repo.upsert(chatId, pid, bundleFor(pid), chatEndsAt),
      ),
    );
    expect(results.filter((r) => r === 'stored')).toHaveLength(1);
    expect(results.filter((r) => r === 'conflict')).toHaveLength(9);
  });
});
