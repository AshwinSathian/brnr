import type {
  RandomMatchFoundPayload,
  RandomQueueErrorPayload,
  RandomQueueJoinedPayload,
  RandomQueueLeftPayload,
} from '@brnr/contracts';
import { MatchmakingEvents } from '@brnr/contracts';
import {
  ArgumentMetadata,
  BadRequestException,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { DefaultEventsMap, Server, Socket } from 'socket.io';
import { AppLogger } from '../common/logger/logger.service';
import type { Env } from '../config/env.schema';
import { DevicesService } from '../devices/devices.service';
import { MetricsService } from '../metrics/metrics.service';
import { JoinRandomQueueDto, SetRandomAvailabilityDto } from './dto';
import { MatchmakingService } from './matchmaking.service';

type MmSocketData = {
  userId?: string;
  deviceId?: string;
};

type MmSocket = Socket<
  DefaultEventsMap,
  DefaultEventsMap,
  DefaultEventsMap,
  MmSocketData
>;

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

@WebSocketGateway({
  namespace: '/matchmaking',
  cors: {
    origin: (process.env['ALLOWED_WS_ORIGIN'] ?? 'https://brnr.ashwinsathian.com')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    credentials: true,
  },
})
export class MatchmakingGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server!: Server;

  private readonly wsValidation = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  });

  /** userId → Socket — tracks which users are actively in the matchmaking namespace. */
  private readonly socketByUserId = new Map<string, MmSocket>();
  /** socketId → userId — for disconnect cleanup. */
  private readonly userBySocketId = new Map<string, string>();

  /** Per-event in-memory rate limiting: userId:event → bucket */
  private readonly wsRate = new Map<
    string,
    { resetAt: number; count: number }
  >();

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService<Env, true>,
    private readonly matchmaking: MatchmakingService,
    private readonly devices: DevicesService,
    private readonly logger: AppLogger,
    private readonly metrics: MetricsService,
  ) {}

  // ─── Lifecycle ────────────────────────────────────────────────────────────

  handleConnection(client: MmSocket): void {
    this.metrics.wsConnectionsActive.inc();
    this.logger.log('mm_ws_connected', {
      sid: client.id,
      nsp: client.nsp.name,
    });

    // Disconnect sockets that never authenticate within 10 seconds.
    const helloTimeout = setTimeout(() => {
      if (!client.data.userId) {
        client.emit('error', { code: 'hello_timeout' });
        client.disconnect(true);
      }
    }, 10_000);
    client.once('disconnect', () => clearTimeout(helloTimeout));
  }

  async handleDisconnect(client: MmSocket): Promise<void> {
    this.metrics.wsConnectionsActive.dec();
    const userId = client.data.userId;
    if (userId) {
      this.socketByUserId.delete(userId);
      this.userBySocketId.delete(client.id);
      await this.matchmaking.leaveQueue(userId);
    }
    this.evictRateEntries(client.id);
    this.logger.log('mm_ws_disconnected', {
      sid: client.id,
      nsp: client.nsp.name,
      userId: userId ?? null,
    });
  }

  // ─── Rate Limiting ────────────────────────────────────────────────────────

  private rlKey(userId: string, event: string): string {
    return `${event}:${userId}`;
  }

  private wsAllow(
    userId: string,
    event: string,
    opts: { limit: number; windowMs: number },
  ): boolean {
    const key = this.rlKey(userId, event);
    const now = Date.now();
    const existing = this.wsRate.get(key);

    if (existing && now > existing.resetAt) {
      this.wsRate.delete(key);
    }

    const bucket = this.wsRate.get(key);
    if (!bucket) {
      this.wsRate.set(key, { resetAt: now + opts.windowMs, count: 1 });
      return true;
    }

    bucket.count += 1;
    return bucket.count <= opts.limit;
  }

  private evictRateEntries(socketId: string): void {
    const userId = this.userBySocketId.get(socketId);
    if (!userId) return;
    for (const key of this.wsRate.keys()) {
      if (key.endsWith(`:${userId}`)) this.wsRate.delete(key);
    }
  }

  // ─── JWT Helpers ──────────────────────────────────────────────────────────

  private verifyJwt(token: string): string | null {
    const secret: unknown = this.config.get('JWT_ACCESS_SECRET');
    if (typeof secret !== 'string' || secret.length === 0) return null;
    try {
      const decoded = this.jwt.verify(token, { secret });
      if (!isObject(decoded)) return null;
      const sub = decoded.sub;
      if (typeof sub !== 'string') return null;
      return sub; // userId
    } catch {
      return null;
    }
  }

  // ─── DTO Validation ───────────────────────────────────────────────────────

  private async validateDto<T>(raw: unknown, cls: new () => T): Promise<T> {
    const meta: ArgumentMetadata = { type: 'body', metatype: cls, data: '' };
    return (await this.wsValidation.transform(raw, meta)) as T;
  }

  private summarizeValidationError(err: unknown): string[] {
    if (!(err instanceof BadRequestException)) return [];
    const resp = err.getResponse();
    if (!isObject(resp) || !Array.isArray(resp.message)) return [];
    return (resp.message as unknown[])
      .filter((m): m is string => typeof m === 'string')
      .slice(0, 5);
  }

  // ─── Emit Helpers ─────────────────────────────────────────────────────────

  private emitError(client: MmSocket, payload: RandomQueueErrorPayload): void {
    client.emit(MatchmakingEvents.RandomQueueError, payload);
  }

  // ─── Event Handlers ───────────────────────────────────────────────────────

  @SubscribeMessage(MatchmakingEvents.JoinRandomQueue)
  async onJoinQueue(
    @ConnectedSocket() client: MmSocket,
    @MessageBody() raw: unknown,
  ): Promise<void> {
    // Validate DTO
    let dto: JoinRandomQueueDto;
    try {
      dto = await this.validateDto(raw, JoinRandomQueueDto);
    } catch (err) {
      this.logger.warn('mm_join_bad_payload', {
        sid: client.id,
        details: this.summarizeValidationError(err),
      });
      this.emitError(client, { code: 'INTERNAL', message: 'Invalid payload' });
      return;
    }

    // Verify JWT
    const userId = this.verifyJwt(dto.accessToken);
    if (!userId) {
      this.emitError(client, { code: 'UNAUTHENTICATED' });
      return;
    }

    // Bind socket data
    client.data.userId = userId;
    client.data.deviceId = dto.deviceId;
    this.socketByUserId.set(userId, client);
    this.userBySocketId.set(client.id, userId);

    // Rate limit: 1 join per 5 seconds per user
    if (
      !this.wsAllow(userId, MatchmakingEvents.JoinRandomQueue, {
        limit: 1,
        windowMs: 5_000,
      })
    ) {
      this.emitError(client, {
        code: 'RATE_LIMITED',
        message: 'Please wait a moment before trying again',
      });
      return;
    }

    // Check opt-in
    const available = await this.matchmaking.isAvailable(userId);
    if (!available) {
      this.emitError(client, {
        code: 'NOT_OPTED_IN',
        message: 'Enable Random Chat in Settings first',
      });
      return;
    }

    // Check for a pending match (offline user reconnected)
    const pending = await this.matchmaking.consumePendingMatch(userId);
    if (pending) {
      this.logger.log('mm_pending_match_claimed', { userId });
      const payload: RandomMatchFoundPayload = {
        chatId: pending.chatId,
        participantId: pending.participantId,
        role: pending.role,
      };
      client.emit(MatchmakingEvents.RandomMatchFound, payload);
      return;
    }

    // Try to match atomically
    const result = await this.matchmaking.tryMatchOrEnqueue(userId);

    if (result.status === 'already_in_queue') {
      this.emitError(client, {
        code: 'ALREADY_IN_QUEUE',
        message: 'Already waiting for a match',
      });
      return;
    }

    if (result.status === 'queued') {
      const payload: RandomQueueJoinedPayload = {};
      client.emit(MatchmakingEvents.RandomQueueJoined, payload);
      this.logger.log('mm_user_queued', { userId });
      void this.matchmaking.getQueueDepth().then((d) =>
        this.metrics.matchmakingQueueDepth.set(d),
      );
      return;
    }

    // Matched!
    const { matchedUserId } = result;
    const chatId = this.matchmaking.generateChatId();

    // Incoming user is "joiner", waiter is "initiator"
    const joinerParticipantId = this.matchmaking.generateParticipantId();
    const initiatorParticipantId = this.matchmaking.generateParticipantId();

    this.logger.log('mm_match_found', {
      userA: userId,
      userB: matchedUserId,
      chatId,
    });

    this.metrics.matchmakingMatchesTotal.inc();
    void this.matchmaking.getQueueDepth().then((d) =>
      this.metrics.matchmakingQueueDepth.set(d),
    );

    // Notify the joiner (this client)
    const joinerPayload: RandomMatchFoundPayload = {
      chatId,
      participantId: joinerParticipantId,
      role: 'joiner',
    };
    client.emit(MatchmakingEvents.RandomMatchFound, joinerPayload);

    // Notify the initiator (waiter)
    const initiatorPayload: RandomMatchFoundPayload = {
      chatId,
      participantId: initiatorParticipantId,
      role: 'initiator',
    };

    const waiterSocket = this.socketByUserId.get(matchedUserId);
    if (waiterSocket) {
      waiterSocket.emit(MatchmakingEvents.RandomMatchFound, initiatorPayload);
      this.logger.log('mm_notified_waiter_online', { matchedUserId });
    } else {
      // Waiter disconnected between being dequeued and now — store pending match
      await this.matchmaking.setPendingMatch(matchedUserId, {
        chatId,
        participantId: initiatorParticipantId,
        role: 'initiator',
      });
      this.logger.log('mm_stored_pending_for_offline_waiter', {
        matchedUserId,
      });
    }
  }

  @SubscribeMessage(MatchmakingEvents.LeaveRandomQueue)
  async onLeaveQueue(@ConnectedSocket() client: MmSocket): Promise<void> {
    const userId = client.data.userId;
    if (!userId) return;

    await this.matchmaking.leaveQueue(userId);

    const payload: RandomQueueLeftPayload = {};
    client.emit(MatchmakingEvents.RandomQueueLeft, payload);
    this.logger.log('mm_user_left_queue', { userId });
  }

  @SubscribeMessage(MatchmakingEvents.SetRandomAvailability)
  async onSetAvailability(
    @ConnectedSocket() client: MmSocket,
    @MessageBody() raw: unknown,
  ): Promise<void> {
    let dto: SetRandomAvailabilityDto;
    try {
      dto = await this.validateDto(raw, SetRandomAvailabilityDto);
    } catch (err) {
      this.logger.warn('mm_set_avail_bad_payload', {
        sid: client.id,
        details: this.summarizeValidationError(err),
      });
      this.emitError(client, { code: 'INTERNAL', message: 'Invalid payload' });
      return;
    }

    const userId = this.verifyJwt(dto.accessToken);
    if (!userId) {
      this.emitError(client, { code: 'UNAUTHENTICATED' });
      return;
    }

    await this.devices.setAvailability(userId, dto.deviceId, dto.available);

    // If opting out while in queue, remove from queue
    if (!dto.available) {
      await this.matchmaking.leaveQueue(userId);
    }

    this.logger.log('mm_availability_set', {
      userId,
      available: dto.available,
    });
  }
}
