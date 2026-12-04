import {
  CHAT_ID_ALPHABET,
  CHAT_ID_LENGTH,
  CHAT_TTL_SEC,
  type ChatEndReason,
  type ChatTtlOption,
  type HelloIntent,
  type SeatState,
} from '@brnr/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import type { Env } from '../config/env.schema';
import { chatKeys, graceKey } from '../messages/redis-keys';
import { RedisService } from '../redis/redis.service';
import {
  CLAIM_SEAT,
  CREATE_CHAT,
  END_CHAT,
  LEAVE_SEAT,
  MARK_ABSENT,
  TOUCH,
} from './lua';

/** Every chat ends 24 h after it was created, whatever its message timer (D6). */
export const CHAT_LIFETIME_MS = 24 * 60 * 60 * 1000;

export type Seat = Readonly<{
  participantId: string;
  deviceId: string;
  /** The seat's X25519 box key: every hello and bundle on this seat must carry it. */
  boxPk: string;
  secretHash: string;
  state: SeatState;
  claimedAt: number;
  /** Set on the seat CREATE_CHAT made; claimed seats leave it out. Only this seat may publish the chat's bundle. */
  creator?: boolean;
}>;

export type ChatRecord = Readonly<{
  state: 'open' | 'ended';
  endReason?: ChatEndReason;
  endedBy?: string;
  ttlOption: ChatTtlOption;
  /** 0 for session chats: messages live until the chat ends. */
  ttlSec: number;
  createdAt: number;
  chatEndsAt: number;
  absentSince?: number;
}>;

export type ClaimResult =
  | Readonly<{ result: 'CLAIMED' | 'REJOIN' }>
  | Readonly<{
      result: 'NOT_FOUND' | 'FULL' | 'NOT_SEATED' | 'SEAT_MISMATCH';
    }>
  | Readonly<{ result: 'ENDED'; reason: ChatEndReason; by?: string }>;

export function hashSeatSecret(secret: string): string {
  return createHash('sha256').update(secret, 'utf8').digest('hex');
}

/** 12 Crockford base32 chars. 256 is a multiple of 32, so `byte & 31` is unbiased. */
export function newChatCode(): string {
  return Array.from(
    randomBytes(CHAT_ID_LENGTH),
    (b) => CHAT_ID_ALPHABET[b & 31],
  ).join('');
}

/** Chat records and seats (Data model in the plan). All writes go through the Lua scripts. */
@Injectable()
export class SeatsRepo {
  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  private prefix(): string {
    return this.config.get('REDIS_KEY_PREFIX', { infer: true });
  }

  keys(chatId: string) {
    return chatKeys(this.prefix(), chatId);
  }

  private grace(): string {
    return graceKey(this.prefix());
  }

  /** Creates a chat with seat 1 taken. Null if the code exists (the caller picks another). */
  async create(
    chatId: string,
    ttlOption: ChatTtlOption,
    seat: Omit<Seat, 'state' | 'claimedAt' | 'creator'>,
    now = Date.now(),
  ): Promise<{ chatEndsAt: number } | null> {
    const k = this.keys(chatId);
    const chatEndsAt = now + CHAT_LIFETIME_MS;
    const ttlSec = ttlOption === 'session' ? 0 : CHAT_TTL_SEC[ttlOption];
    const created = await this.redis.eval(
      CREATE_CHAT,
      [k.record, k.seats],
      [
        ttlOption,
        String(ttlSec),
        String(now),
        String(chatEndsAt),
        seat.participantId,
        seatJson({ ...seat, creator: true }, now),
      ],
    );
    return Number(created) === 1 ? { chatEndsAt } : null;
  }

  async getRecord(chatId: string): Promise<ChatRecord | null> {
    const h = await this.redis.raw.hGetAll(this.keys(chatId).record);
    if (!h.state) return null;
    return {
      state: h.state === 'ended' ? 'ended' : 'open',
      ...(h.endReason ? { endReason: h.endReason as ChatEndReason } : {}),
      ...(h.endedBy ? { endedBy: h.endedBy } : {}),
      ttlOption: h.ttlOption as ChatTtlOption,
      ttlSec: Number(h.ttlSec),
      createdAt: Number(h.createdAt),
      chatEndsAt: Number(h.chatEndsAt),
      ...(h.absentSince ? { absentSince: Number(h.absentSince) } : {}),
    };
  }

  async claim(
    chatId: string,
    input: Readonly<{
      participantId: string;
      boxPk: string;
      seatSecret: string;
      intent: HelloIntent;
    }>,
    now = Date.now(),
  ): Promise<ClaimResult> {
    const k = this.keys(chatId);
    const secretHash = hashSeatSecret(input.seatSecret);
    const r = (await this.redis.eval(
      CLAIM_SEAT,
      [k.record, k.seats],
      [
        input.participantId,
        input.boxPk,
        secretHash,
        input.intent,
        String(now),
        seatJson(
          {
            participantId: input.participantId,
            deviceId: input.participantId,
            boxPk: input.boxPk,
            secretHash,
          },
          now,
        ),
      ],
    )) as string[];
    if (r[0] === 'ENDED') {
      return {
        result: 'ENDED',
        reason: (r[1] || 'expired') as ChatEndReason,
        ...(r[2] ? { by: r[2] } : {}),
      };
    }
    return { result: r[0] as 'CLAIMED' };
  }

  async isOpen(chatId: string, now = Date.now()): Promise<boolean> {
    const [state, endsAt] = await this.redis.raw.hmGet(
      this.keys(chatId).record,
      ['state', 'chatEndsAt'],
    );
    return state === 'open' && Number(endsAt) > now;
  }

  /** False if the chat is no longer open. */
  async touch(chatId: string): Promise<boolean> {
    const k = this.keys(chatId);
    return (
      Number(
        await this.redis.eval(TOUCH, [k.record, this.grace()], [chatId]),
      ) === 1
    );
  }

  /** Starts the grace period of an open session chat. The absentSince stamp, or null. */
  async markAbsent(
    chatId: string,
    graceMs: number,
    now = Date.now(),
  ): Promise<number | null> {
    const k = this.keys(chatId);
    const started = await this.redis.eval(
      MARK_ABSENT,
      [k.record, this.grace()],
      [chatId, String(now), String(now + graceMs)],
    );
    return Number(started) === 1 ? now : null;
  }

  /** Session chats whose grace deadline has passed. */
  async overdue(now = Date.now()): Promise<string[]> {
    return this.redis.raw.zRangeByScore(this.grace(), 0, now);
  }

  /**
   * Ends an open chat: flips the record (kept until chatEndsAt + 24 h so late hellos get
   * CHAT_ENDED), then deletes the seats, nicknames and messages. True if this call ended it.
   * With `expectedAbsentSince`, only ends a chat still absent since then. Returns the
   * participants that held seats (their prekeys are the caller's to delete), or null if this
   * call did not end the chat.
   */
  async end(
    chatId: string,
    reason: ChatEndReason,
    by = '',
    expectedAbsentSince = '',
    now = Date.now(),
  ): Promise<string[] | null> {
    const k = this.keys(chatId);
    const flipped = await this.redis.eval(
      END_CHAT,
      [k.record, this.grace()],
      [chatId, reason, by, String(now), expectedAbsentSince],
    );
    if (Number(flipped) !== 1) return null;
    const participants = (await this.redis.raw.hKeys(k.seats)).map((f) =>
      f.slice(2),
    );
    const ids = await this.redis.zRange(k.msgs, 0, -1);
    await this.redis.raw.del([
      k.seats,
      k.nick,
      k.msgs,
      k.sent,
      ...ids.map((id) => k.msg(id)),
    ]);
    return participants;
  }

  /**
   * Every open session chat, for the boot pass that restarts lost grace timers (COR-13).
   * ponytail: SCANs every chat record; an index set of session chats if they ever number in
   * the tens of thousands.
   */
  async openSessionChats(): Promise<string[]> {
    const probe = this.keys('*').record;
    const [head, tail] = probe.split('*');
    const out: string[] = [];
    for await (const batch of this.redis.raw.scanIterator({
      MATCH: probe,
      COUNT: 500,
    }))
      for (const key of batch) {
        const [state, ttl] = await this.redis.raw.hmGet(key, [
          'state',
          'ttlOption',
        ]);
        if (state === 'open' && ttl === 'session')
          out.push(key.slice(head.length, key.length - tail.length));
      }
    return out;
  }

  /** Marks the seat left. Active seats remaining, or -1 if it wasn't an active seat. */
  async leave(chatId: string, participantId: string): Promise<number> {
    return Number(
      await this.redis.eval(
        LEAVE_SEAT,
        [this.keys(chatId).seats],
        [participantId],
      ),
    );
  }

  async list(chatId: string): Promise<Seat[]> {
    const h = await this.redis.raw.hGetAll(this.keys(chatId).seats);
    return Object.entries(h).map(([field, json]) => ({
      ...(JSON.parse(json) as Omit<Seat, 'participantId'>),
      participantId: field.slice(2),
    }));
  }

  async get(chatId: string, participantId: string): Promise<Seat | null> {
    const json = await this.redis.raw.hGet(
      this.keys(chatId).seats,
      `p:${participantId}`,
    );
    return json
      ? { ...(JSON.parse(json) as Omit<Seat, 'participantId'>), participantId }
      : null;
  }

  /** The active seat this secret unlocks, if any (REST: block, reports). */
  async findBySecret(chatId: string, secret: string): Promise<Seat | null> {
    const hash = hashSeatSecret(secret);
    return (
      (await this.list(chatId)).find(
        (s) => s.state === 'active' && s.secretHash === hash,
      ) ?? null
    );
  }

  async nicknames(chatId: string): Promise<Record<string, string>> {
    return this.redis.raw.hGetAll(this.keys(chatId).nick);
  }

  async setNickname(
    chatId: string,
    participantId: string,
    nickname: string,
    chatEndsAt: number,
  ): Promise<void> {
    const key = this.keys(chatId).nick;
    if (nickname) {
      await this.redis.raw
        .multi()
        .hSet(key, participantId, nickname)
        .pExpireAt(key, chatEndsAt)
        .exec();
    } else {
      await this.redis.raw.hDel(key, participantId);
    }
  }
}

function seatJson(
  seat: Omit<Seat, 'state' | 'claimedAt'>,
  claimedAt: number,
): string {
  return JSON.stringify({
    deviceId: seat.deviceId,
    boxPk: seat.boxPk,
    secretHash: seat.secretHash,
    state: 'active',
    claimedAt,
    ...(seat.creator ? { creator: true } : {}),
  });
}
