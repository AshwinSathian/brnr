import { MessageBodyType } from '@brnr/contracts';
import { hashSeatSecret, newChatCode, SeatsRepo } from '../chat/seats.repo';
import { realRedis } from '../test/real-redis';
import {
  CHAT_MAX_MESSAGES,
  ChatClosedError,
  DeleteForbiddenError,
  MessageStoreService,
  type NewMessage,
} from './message-store.service';

const SENDER = '11111111-1111-4111-8111-111111111111';
const PEER = '22222222-2222-4222-8222-222222222222';

describe('MessageStoreService (real Redis)', () => {
  let ctx: Awaited<ReturnType<typeof realRedis>>;
  let store: MessageStoreService;
  let seats: SeatsRepo;
  let chatId: string;
  let chat: { ttlSec: number; chatEndsAt: number };

  const msg = (i: number, extra: Partial<NewMessage> = {}): NewMessage => ({
    messageId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    chatId,
    senderDeviceId: SENDER,
    bodyType: MessageBodyType.E2EE,
    body: `{"n":${i}}`,
    ...extra,
  });

  beforeEach(async () => {
    ctx = await realRedis();
    store = new MessageStoreService(ctx.redis, ctx.config, ctx.logger);
    seats = new SeatsRepo(ctx.redis, ctx.config);
    chatId = newChatCode();
    const created = await seats.create(chatId, '1h', {
      participantId: SENDER,
      deviceId: SENDER,
      signPk: 'A'.repeat(43),
      secretHash: hashSeatSecret('s'),
    });
    chat = { ttlSec: 3600, chatEndsAt: created!.chatEndsAt };
    // Messages are stored only once both seats are taken (ZSEC-1).
    await seats.claim(chatId, {
      participantId: PEER,
      signPk: 'B'.repeat(43),
      seatSecret: 'p',
      intent: 'claim',
    });
  });

  afterEach(() => ctx.cleanup());

  it('stamps server time and caps expiresAt at chatEndsAt', async () => {
    const now = Date.now();
    const a = await store.putMessage(msg(1), chat, undefined, now);
    expect(a.createdAt).toBe(new Date(now).toISOString());
    expect(a.expiresAt).toBe(new Date(now + 3_600_000).toISOString());
    const late = chat.chatEndsAt - 60_000;
    const b = await store.putMessage(msg(2), chat, undefined, late);
    expect(Date.parse(b.expiresAt)).toBe(chat.chatEndsAt);
    const s = await store.putMessage(
      msg(3),
      { ttlSec: 0, chatEndsAt: chat.chatEndsAt },
      undefined,
      now,
    );
    expect(Date.parse(s.expiresAt)).toBeLessThanOrEqual(chat.chatEndsAt);
  });

  it('syncs every id and the newest messages, oldest first', async () => {
    const t0 = Date.now();
    for (let i = 0; i < 120; i++)
      await store.putMessage(msg(i), chat, undefined, t0 + i);
    const s = await store.sync(chatId, t0 + 200);
    expect(s.ids).toHaveLength(120);
    expect(s.messages).toHaveLength(120);
    expect(s.messages[0].messageId).toBe(msg(0).messageId);
    expect(s.messages[119].messageId).toBe(msg(119).messageId);
    expect(s.serverNow).toBe(t0 + 200);
  });

  it('sends only the newest 200 messages, but every id', async () => {
    const t0 = Date.now();
    for (let i = 0; i < 230; i++)
      await store.putMessage(msg(i), chat, undefined, t0 + i);
    const s = await store.sync(chatId, t0 + 300);
    expect(s.ids).toHaveLength(230);
    expect(s.messages).toHaveLength(200);
    expect(s.messages[0].messageId).toBe(msg(30).messageId);
    expect(s.messages[199].messageId).toBe(msg(229).messageId);
  });

  it('drops deleted, burned and expired ids from sync', async () => {
    const t0 = Date.now();
    await store.putMessage(msg(1), chat, undefined, t0);
    await store.putMessage(
      msg(2, { burnAfterReading: true }),
      chat,
      undefined,
      t0,
    );
    await store.putMessage(msg(3), { ...chat, ttlSec: 1 }, undefined, t0);
    await store.putMessage(msg(4), chat, undefined, t0);
    await store.deleteMessage(chatId, msg(1).messageId, {
      requesterDeviceId: SENDER,
    });
    expect(
      await store.burnMessage(chatId, msg(2).messageId, SENDER),
    ).toBeNull(); // own
    expect(
      await store.burnMessage(chatId, msg(2).messageId, PEER),
    ).not.toBeNull();
    const s = await store.sync(chatId, t0 + 2_000);
    expect(s.ids).toEqual([msg(4).messageId]);
  });

  it('only lets the sender delete', async () => {
    await store.putMessage(msg(1), chat);
    await expect(
      store.deleteMessage(chatId, msg(1).messageId, {
        requesterDeviceId: PEER,
      }),
    ).rejects.toBeInstanceOf(DeleteForbiddenError);
  });

  it('drops expired ids from the index on the next store, so they never count toward the cap', async () => {
    const short = { ttlSec: 1, chatEndsAt: chat.chatEndsAt };
    const t0 = Date.now();
    await store.putMessage(msg(1), short, undefined, t0);
    await store.putMessage(msg(2), short, undefined, t0 + 2_000);
    expect(await ctx.redis.raw.zCard(seats.keys(chatId).msgs)).toBe(1);
  });

  it('holds at most CHAT_MAX_MESSAGES per chat', async () => {
    for (let i = 0; i < CHAT_MAX_MESSAGES; i++)
      await store.putMessage(msg(i), chat);
    await expect(store.putMessage(msg(9999), chat)).rejects.toMatchObject({
      code: 'CHAT_STORAGE_FULL',
    });
  });

  it('refuses to store while only one seat is taken (ZSEC-1)', async () => {
    const lone = newChatCode();
    const created = await seats.create(lone, '1h', {
      participantId: SENDER,
      deviceId: SENDER,
      signPk: 'A'.repeat(43),
      secretHash: hashSeatSecret('s'),
    });
    await expect(
      store.putMessage(
        { ...msg(1), chatId: lone },
        { ttlSec: 3600, chatEndsAt: created!.chatEndsAt },
      ),
    ).rejects.toMatchObject({ code: 'NOT_READY' });
    expect(await ctx.redis.raw.zCard(seats.keys(lone).msgs)).toBe(0);
  });

  it('refuses to store once the chat ended or ran out', async () => {
    await expect(
      store.putMessage(msg(1), chat, undefined, chat.chatEndsAt),
    ).rejects.toBeInstanceOf(ChatClosedError);
    await seats.end(chatId, 'wiped');
    await expect(store.putMessage(msg(2), chat)).rejects.toBeInstanceOf(
      ChatClosedError,
    );
    expect((await store.sync(chatId)).ids).toEqual([]);
  });
});
