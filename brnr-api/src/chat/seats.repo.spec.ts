import { CHAT_ID_REGEX } from '@brnr/contracts';
import { realRedis } from '../test/real-redis';
import { hashSeatSecret, newChatCode, SeatsRepo } from './seats.repo';

const BOX = 'A'.repeat(43);
const OTHER_BOX = 'B'.repeat(43);
const secret = (n: number) => `s${String(n).padStart(42, '0')}`;

describe('SeatsRepo (real Redis)', () => {
  let ctx: Awaited<ReturnType<typeof realRedis>>;
  let seats: SeatsRepo;
  let code: string;

  beforeEach(async () => {
    ctx = await realRedis();
    seats = new SeatsRepo(ctx.redis, ctx.config);
    code = newChatCode();
    await seats.create(code, '24h', {
      participantId: 'creator-device-0001',
      deviceId: 'creator-device-0001',
      boxPk: BOX,
      secretHash: hashSeatSecret(secret(0)),
    });
  });

  afterEach(() => ctx.cleanup());

  it('generates Crockford codes', () => {
    for (let i = 0; i < 200; i++) expect(newChatCode()).toMatch(CHAT_ID_REGEX);
  });

  it('refuses a second create on the same code', async () => {
    const again = await seats.create(code, '1h', {
      participantId: 'x'.repeat(16),
      deviceId: 'x'.repeat(16),
      boxPk: BOX,
      secretHash: hashSeatSecret(secret(9)),
    });
    expect(again).toBeNull();
  });

  it('gives exactly one of 10 concurrent claims the free seat', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        seats.claim(code, {
          participantId: `joiner-device-${String(i).padStart(4, '0')}`,
          boxPk: BOX,
          seatSecret: secret(i + 1),
          intent: 'claim',
        }),
      ),
    );
    const counts = results.reduce<Record<string, number>>((acc, r) => {
      acc[r.result] = (acc[r.result] ?? 0) + 1;
      return acc;
    }, {});
    expect(counts).toEqual({ CLAIMED: 1, FULL: 9 });
    expect(await seats.list(code)).toHaveLength(2);
  });

  it('rejoins with the right secret and boxPk', async () => {
    expect(
      await seats.claim(code, {
        participantId: 'creator-device-0001',
        boxPk: BOX,
        seatSecret: secret(0),
        intent: 'rejoin',
      }),
    ).toEqual({ result: 'REJOIN' });
  });

  it('refuses the right secret with another boxPk: SEAT_MISMATCH', async () => {
    expect(
      await seats.claim(code, {
        participantId: 'creator-device-0001',
        boxPk: OTHER_BOX,
        seatSecret: secret(0),
        intent: 'rejoin',
      }),
    ).toEqual({ result: 'SEAT_MISMATCH' });
  });

  it('binds the box key and marks only the seat CREATE_CHAT made as creator', async () => {
    await seats.claim(code, {
      participantId: 'joiner-device-0001',
      boxPk: OTHER_BOX,
      seatSecret: secret(1),
      intent: 'claim',
    });
    expect(await seats.get(code, 'creator-device-0001')).toMatchObject({
      boxPk: BOX,
      creator: true,
    });
    const joiner = await seats.get(code, 'joiner-device-0001');
    expect(joiner).toMatchObject({ boxPk: OTHER_BOX });
    expect(joiner?.creator).toBeFalsy();
  });

  it('answers SEAT_MISMATCH, not a crash, for a stored seat with no boxPk (pre-change chat)', async () => {
    const k = seats.keys(code);
    await ctx.redis.raw.hSet(
      k.seats,
      'p:creator-device-0001',
      JSON.stringify({
        deviceId: 'creator-device-0001',
        signPk: BOX,
        secretHash: hashSeatSecret(secret(0)),
        state: 'active',
        claimedAt: 1,
      }),
    );
    expect(
      await seats.claim(code, {
        participantId: 'creator-device-0001',
        boxPk: BOX,
        seatSecret: secret(0),
        intent: 'rejoin',
      }),
    ).toEqual({ result: 'SEAT_MISMATCH' });
  });

  it('refuses a claim of an existing participant without its secret, and leaves the seat alone', async () => {
    const before = await seats.get(code, 'creator-device-0001');
    expect(
      await seats.claim(code, {
        participantId: 'creator-device-0001',
        boxPk: OTHER_BOX,
        seatSecret: secret(7),
        intent: 'claim',
      }),
    ).toEqual({ result: 'NOT_SEATED' });
    expect(await seats.get(code, 'creator-device-0001')).toEqual(before);
  });

  it('never lets "rejoin" take a free seat', async () => {
    expect(
      await seats.claim(code, {
        participantId: 'stranger-device-01',
        boxPk: BOX,
        seatSecret: secret(3),
        intent: 'rejoin',
      }),
    ).toEqual({ result: 'NOT_SEATED' });
    expect(await seats.list(code)).toHaveLength(1);
  });

  it('counts a left seat: a new claimer after a Leave gets FULL', async () => {
    await seats.claim(code, {
      participantId: 'joiner-device-0001',
      boxPk: BOX,
      seatSecret: secret(1),
      intent: 'claim',
    });
    expect(await seats.leave(code, 'joiner-device-0001')).toBe(1);
    expect(
      await seats.claim(code, {
        participantId: 'third-device-0001',
        boxPk: BOX,
        seatSecret: secret(2),
        intent: 'claim',
      }),
    ).toEqual({ result: 'FULL' });
    // and the leaver can't come back
    expect(
      await seats.claim(code, {
        participantId: 'joiner-device-0001',
        boxPk: BOX,
        seatSecret: secret(1),
        intent: 'rejoin',
      }),
    ).toEqual({ result: 'NOT_SEATED' });
  });

  it('reports unknown and ended chats', async () => {
    expect(
      await seats.claim(newChatCode(), {
        participantId: 'joiner-device-0001',
        boxPk: BOX,
        seatSecret: secret(1),
        intent: 'claim',
      }),
    ).toEqual({ result: 'NOT_FOUND' });
    expect(await seats.end(code, 'wiped', 'creator-device-0001')).toEqual([
      'creator-device-0001',
    ]);
    expect(
      await seats.claim(code, {
        participantId: 'joiner-device-0001',
        boxPk: BOX,
        seatSecret: secret(1),
        intent: 'claim',
      }),
    ).toEqual({ result: 'ENDED', reason: 'wiped', by: 'creator-device-0001' });
  });

  it('treats a chat past chatEndsAt as ended{expired}', async () => {
    const rec = await seats.getRecord(code);
    expect(
      await seats.claim(
        code,
        {
          participantId: 'joiner-device-0001',
          boxPk: BOX,
          seatSecret: secret(1),
          intent: 'claim',
        },
        rec!.chatEndsAt,
      ),
    ).toEqual({ result: 'ENDED', reason: 'expired' });
  });

  it('keeps "frozen" through 100 interleaved absence writes', async () => {
    const s = await seats.create(newChatCode(), 'session', {
      participantId: 'p'.repeat(16),
      deviceId: 'p'.repeat(16),
      boxPk: BOX,
      secretHash: hashSeatSecret(secret(0)),
    });
    expect(s).not.toBeNull();
    const session = (await ctx.keys()).find(
      (k) => k.endsWith(':record') && !k.includes(code),
    )!;
    const sid = session.split(':chat:')[1].split(':')[0];
    const writes = Array.from({ length: 100 }, (_, i) =>
      i === 50
        ? seats.end(sid, 'frozen', 'p'.repeat(16))
        : i % 2
          ? seats.markAbsent(sid, 600_000)
          : seats.touch(sid),
    );
    await Promise.all(writes);
    const rec = await seats.getRecord(sid);
    expect(rec).toMatchObject({ state: 'ended', endReason: 'frozen' });
    expect(rec?.absentSince).toBeUndefined();
  });

  it('ends a chat once, deleting seats and messages but keeping the record', async () => {
    const k = seats.keys(code);
    await ctx.redis.raw.set(k.msg('m1'), 'x');
    await ctx.redis.raw.zAdd(k.msgs, { score: 1, value: 'm1' });
    expect(await seats.end(code, 'left')).not.toBeNull();
    expect(await seats.end(code, 'wiped')).toBeNull();
    const left = await ctx.keys();
    expect(left.filter((x) => x.includes(code))).toEqual([k.record]);
    expect((await seats.getRecord(code))?.endReason).toBe('left');
  });

  it('runs the grace period only for session chats, and only ends a chat still absent', async () => {
    expect(await seats.markAbsent(code, 1000)).toBeNull(); // 24h chat
    const sid = newChatCode();
    await seats.create(sid, 'session', {
      participantId: 'p'.repeat(16),
      deviceId: 'p'.repeat(16),
      boxPk: BOX,
      secretHash: hashSeatSecret(secret(0)),
    });
    const t0 = await seats.markAbsent(sid, 1000, 5_000);
    expect(t0).toBe(5_000);
    expect(await seats.overdue(5_999)).toEqual([]);
    expect(await seats.overdue(6_000)).toEqual([sid]);
    await seats.touch(sid); // came back
    expect(await seats.overdue(10_000)).toEqual([]);
    expect(await seats.end(sid, 'absent', '', String(t0))).toBeNull();
    const t1 = await seats.markAbsent(sid, 1000, 7_000);
    expect(await seats.end(sid, 'absent', '', String(t1))).not.toBeNull();
  });
});
