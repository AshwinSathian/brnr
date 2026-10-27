import { Injectable } from '@nestjs/common';
import {
  collectDefaultMetrics,
  Counter,
  Gauge,
  Histogram,
  Registry,
} from 'prom-client';

@Injectable()
export class MetricsService {
  readonly registry = new Registry();

  /** Total E2EE messages stored and broadcast. */
  readonly messagesSentTotal = new Counter({
    name: 'brnr_messages_sent_total',
    help: 'Total E2EE messages delivered to chat rooms',
    registers: [this.registry],
  });

  /** Total panic wipes executed. */
  readonly wipesTotal = new Counter({
    name: 'brnr_wipes_total',
    help: 'Total panic wipes executed',
    registers: [this.registry],
  });

  /**
   * Total prekey-bundle responses issued with no one-time prekey available
   * (pool was empty), forcing a graceful fallback to 3-DH for that
   * handshake. Tracks one-time-prekey pool health / replenishment lag —
   * should stay near zero under healthy client replenishment behavior.
   */
  readonly e2eeOpkMissingTotal = new Counter({
    name: 'e2ee_opk_missing_total',
    help: 'Prekey bundle responses issued without a one-time prekey (pool exhausted)',
    registers: [this.registry],
  });

  readonly seatClaimTotal = new Counter({
    name: 'brnr_seat_claim_total',
    help: 'Hello seat checks by result (CLAIMED, REJOIN, FULL, NOT_SEATED, ...)',
    labelNames: ['result'],
    registers: [this.registry],
  });

  readonly chatsCreatedTotal = new Counter({
    name: 'brnr_chats_created_total',
    help: 'Chats created',
    registers: [this.registry],
  });

  readonly chatEndTotal = new Counter({
    name: 'brnr_chat_end_total',
    help: 'Chats ended, by reason',
    labelNames: ['reason'],
    registers: [this.registry],
  });

  readonly reportItemsTotal = new Counter({
    name: 'brnr_report_items_total',
    help: 'Reported messages, by whether the server could verify them',
    labelNames: ['verified'],
    registers: [this.registry],
  });

  /** Live WebSocket connection count across all namespaces. */
  readonly wsConnectionsActive = new Gauge({
    name: 'brnr_ws_connections_active',
    help: 'Active WebSocket connections across all namespaces',
    registers: [this.registry],
  });

  /**
   * Redis call latency. Label `op` distinguishes operation type so the
   * histogram can be sliced per operation without separate instruments.
   */
  readonly redisOpDuration = new Histogram({
    name: 'brnr_redis_operation_duration_seconds',
    help: 'Redis operation duration in seconds',
    labelNames: ['op'],
    buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 1],
    registers: [this.registry],
  });

  constructor() {
    collectDefaultMetrics({ register: this.registry });
  }
}
