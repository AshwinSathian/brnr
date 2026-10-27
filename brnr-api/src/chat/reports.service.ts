import {
  CHAT_ID_REGEX,
  REDIS_PREFIX,
  REPORT_TTL_SEC,
  type ReportCategory,
  type ReportDisclosureItem,
  type ReportedItemVerdict,
  type ReportRequestDto,
  type ReportResponseDto,
} from '@brnr/contracts';
import { ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { AppLogger } from '../common/logger/logger.service';
import type { Env } from '../config/env.schema';
import { MessageStoreService } from '../messages/message-store.service';
import { MetricsService } from '../metrics/metrics.service';
import { RedisService } from '../redis/redis.service';
import { e2ee } from './e2ee';
import {
  type EncryptedPayload,
  encryptReportPayload,
  reportEncryptionKeyFromHex,
} from './report-crypto';
import { reportKey, reportsIndexKey } from './reports-keys';
import { SeatsRepo, type Seat } from './seats.repo';

/** The decrypted shape stored inside a report's ciphertext. */
export type ReportPlaintext = Readonly<{
  category: ReportCategory;
  items: ReportedItemVerdict[];
  note?: string;
}>;

/** The Redis-stored record for a report: everything but chatId/reportedAt is ciphertext. */
export type StoredReportRecord = EncryptedPayload &
  Readonly<{ v: 2; chatId: string; reportedAt: string }>;

@Injectable()
export class ReportsService {
  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService<Env, true>,
    private readonly logger: AppLogger,
    private readonly seats: SeatsRepo,
    private readonly store: MessageStoreService,
    private readonly metrics: MetricsService,
  ) {}

  private keyPrefix(): string {
    return this.config.get('REDIS_KEY_PREFIX', { infer: true }) ?? REDIS_PREFIX;
  }

  /**
   * One item, judged (D14). Verified only when the server still holds the envelope, it was
   * sent by the other seat, the disclosed MessageV2 is exactly what was stored, and the
   * message key opens it to the disclosed plaintext.
   */
  private async judge(
    chatId: string,
    reporter: Seat,
    item: ReportDisclosureItem,
  ): Promise<ReportedItemVerdict> {
    const base = { envelopeId: item.envelopeId, plaintext: item.plaintext };
    const stored = await this.store.getMessage(chatId, item.envelopeId);
    if (!stored) return { ...base, verified: false, senderSeat: 'unknown' };
    const senderSeat =
      stored.senderDeviceId === reporter.participantId ? 'self' : 'other';
    let sameMessage: boolean;
    try {
      sameMessage =
        e2ee.canonicalJson(e2ee.parseMessage(item.message)) === stored.body;
    } catch {
      sameMessage = false;
    }
    const verified =
      senderSeat === 'other' &&
      sameMessage &&
      e2ee.verifyReportDisclosureItem(item);
    return { ...base, verified, senderSeat };
  }

  async submitReport(dto: ReportRequestDto): Promise<ReportResponseDto> {
    const chatId = dto.code;
    const reporter = CHAT_ID_REGEX.test(chatId)
      ? await this.seats.findBySecret(chatId, dto.seatSecret)
      : null;
    if (!reporter)
      throw new ForbiddenException('Not a participant of this chat');

    const items: ReportedItemVerdict[] = [];
    for (const item of dto.items) {
      const v = await this.judge(chatId, reporter, item);
      this.metrics.reportItemsTotal.inc({ verified: String(v.verified) });
      items.push(v);
    }

    const payload: ReportPlaintext = {
      category: dto.category,
      items,
      ...(dto.note ? { note: dto.note } : {}),
    };
    const reportId = randomUUID();
    const reportedAt = new Date().toISOString();
    const record: StoredReportRecord = {
      v: 2,
      chatId,
      reportedAt,
      ...encryptReportPayload(
        reportEncryptionKeyFromHex(
          this.config.get('REPORT_BUNDLE_ENCRYPTION_KEY', { infer: true }),
        ),
        JSON.stringify(payload),
      ),
    };
    const prefix = this.keyPrefix();
    await this.redis.setJsonEx(
      reportKey(prefix, reportId),
      REPORT_TTL_SEC,
      record,
    );
    await this.redis.zAdd(
      reportsIndexKey(prefix),
      Date.parse(reportedAt),
      reportId,
    );
    await this.redis.expire(reportsIndexKey(prefix), REPORT_TTL_SEC);

    // Metadata only, never content.
    this.logger.warn('chat_report_submitted', {
      chatId,
      reportId,
      category: dto.category,
      items: items.length,
      verified: items.filter((i) => i.verified).length,
    });
    return {
      ok: true,
      reportId,
      items: items.map(({ envelopeId, verified, senderSeat }) => ({
        envelopeId,
        verified,
        senderSeat,
      })),
    };
  }
}
