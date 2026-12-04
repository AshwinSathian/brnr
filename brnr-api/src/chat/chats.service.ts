import {
  CHAT_ID_REGEX,
  DevicePlatform,
  type ChatAvailabilityResponseDto,
  type CreateChatRequestDto,
  type CreateChatResponseDto,
} from '@brnr/contracts';
import {
  BadRequestException,
  HttpException,
  ServiceUnavailableException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { storageBucket } from '../common/net/client-ip';
import { wsRateHit } from '../common/ws-rate';
import type { Env } from '../config/env.schema';
import { DeviceRepo } from '../devices/repos/device.repo';
import { MetricsService } from '../metrics/metrics.service';
import { MEMORY_FOR_NEW_CHATS, RedisService } from '../redis/redis.service';
import { PrekeyBundleRepo } from './prekey-bundle.repo';
import { newChatCode, SeatsRepo } from './seats.repo';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

@Injectable()
export class ChatsService {
  constructor(
    private readonly seats: SeatsRepo,
    private readonly prekeys: PrekeyBundleRepo,
    private readonly devices: DeviceRepo,
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
    private readonly metrics: MetricsService,
  ) {}

  private key(name: string, ip: string): string {
    return `${this.config.get('REDIS_KEY_PREFIX', { infer: true })}http_rate:${name}:${ip}`;
  }

  /**
   * Generates a code (SET NX semantics in CREATE_CHAT), takes seat 1 for the caller's
   * chat-scoped device and registers that device under the caller's burner (D23).
   * 200 chats a day per IPv4 address or IPv6 /48 on top of the route's 10 a minute per IP.
   */
  async create(
    userId: string,
    ip: string,
    dto: CreateChatRequestDto,
  ): Promise<CreateChatResponseDto> {
    // Above 70% of maxmemory, no new chats: what is left is for the chats already running (ZSEC-1).
    if ((await this.redis.memoryUse()) >= MEMORY_FOR_NEW_CHATS)
      throw new ServiceUnavailableException('BUSY');
    // Per /48 for IPv6, like the other storage budgets (ZSEC-1).
    if (
      !(await wsRateHit(
        this.redis,
        this.key('chats_day', storageBucket(ip)),
        200,
        DAY_MS,
      ))
    )
      throw new HttpException(
        'Too many chats today',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    await this.devices.upsert({
      userId,
      deviceId: dto.deviceId,
      platform: DevicePlatform.Web,
    });
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = newChatCode();
      const created = await this.seats.create(code, dto.chatTtl, {
        participantId: dto.deviceId,
        deviceId: dto.deviceId,
        boxPk: dto.boxPk,
        secretHash: dto.seatSecretHash,
      });
      if (created) {
        this.metrics.chatsCreatedTotal.inc();
        return { code, chatEndsAt: created.chatEndsAt };
      }
    }
    throw new InternalServerErrorException('No free chat code');
  }

  /**
   * Full, ended and wiped all read as `unavailable`. An IP gets 20 `not_found` answers an
   * hour, then 429 for the rest of that hour (guessing codes). While seat 2 is free, the
   * creator's bundle comes too: public data the joiner checks against the invite before it
   * claims.
   */
  async availability(
    code: string,
    ip: string,
    now = Date.now(),
  ): Promise<ChatAvailabilityResponseDto> {
    if (!CHAT_ID_REGEX.test(code))
      throw new BadRequestException('Invalid chat code');
    const nfKey = this.key('avail_nf', ip);
    if (Number(await this.redis.get(nfKey)) >= 20)
      throw new HttpException('Too many lookups', HttpStatus.TOO_MANY_REQUESTS);
    const rec = await this.seats.getRecord(code);
    if (!rec) {
      // Counted atomically: a burst can't all pass the read above and overshoot.
      if (!(await wsRateHit(this.redis, nfKey, 20, HOUR_MS)))
        throw new HttpException(
          'Too many lookups',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      return { status: 'not_found' };
    }
    if (rec.state === 'ended' || rec.chatEndsAt <= now)
      return { status: 'unavailable' };
    const seats = await this.seats.list(code);
    const creator = seats.find((s) => s.creator);
    if (seats.length >= 2 || !creator) return { status: 'unavailable' };
    const stored = await this.prekeys.get(code, creator.participantId);
    return { status: 'waiting', ...(stored ? { bundle: stored.bundle } : {}) };
  }
}
