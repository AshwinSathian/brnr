import { DevicePlatform } from '@brnr/contracts';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  buildWakeData,
  PUSH_DEFAULTS,
  PUSH_NOTIFICATION_STRINGS,
} from '../common/constants/push.constants';
import { AppLogger } from '../common/logger/logger.service';
import type { Env } from '../config/env.schema';
import { DeviceRepo } from '../devices/repos/device.repo';
import { ApnsProvider } from './providers/apns.provider';
import { FcmProvider } from './providers/fcm.provider';
import type { PushWakeMessage } from './providers/push.types';

type WakePayload = Readonly<{
  chatId: string;
  messageId: string;
}>;

type OfflineTarget = Readonly<{
  userId: string;
  deviceId: string;
  platform: 'ios' | 'android';
}>;

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

@Injectable()
export class PushService {
  constructor(
    private readonly devices: DeviceRepo,
    private readonly config: ConfigService<Env, true>,
    private readonly logger: AppLogger,
    private readonly fcm: FcmProvider,
    private readonly apns: ApnsProvider,
  ) {}

  async wakeUpOfflineTargets(
    payload: WakePayload,
    targets: OfflineTarget[],
  ): Promise<void> {
    // v1: push is wake-up only (best-effort)
    const enabled = this.config.get('PUSH_ENABLED', { infer: true }) ?? false;
    if (!enabled) return;

    const ttlRaw = this.config.get('PUSH_TTL_SEC', { infer: true });
    const ttlSec = clamp(
      Number(ttlRaw ?? PUSH_DEFAULTS.ttlSec),
      PUSH_DEFAULTS.minTtlSec,
      PUSH_DEFAULTS.maxTtlSec,
    );

    for (const t of targets) {
      const pushTarget = await this.devices.getPushTarget(t.userId, t.deviceId);
      if (!pushTarget) continue;

      // Map platform to contracts platform enum (source of truth)
      const platform =
        pushTarget.platform === DevicePlatform.Ios
          ? DevicePlatform.Ios
          : DevicePlatform.Android;

      const msg: PushWakeMessage = {
        platform,
        token: pushTarget.token, // never log
        ttlSec,
        notification: {
          title: PUSH_NOTIFICATION_STRINGS.title,
          body: PUSH_NOTIFICATION_STRINGS.body,
        },
        data: buildWakeData({
          chatId: payload.chatId,
          messageId: payload.messageId,
        }),
      };

      // Privacy: never log token. Metadata only.
      this.logger.debug('push_wake_attempt', {
        chatId: payload.chatId,
        messageId: payload.messageId,
        userId: t.userId,
        deviceId: t.deviceId,
        platform,
        ttlSec,
      });

      // Providers self-gate by platform; safe to call both.
      try {
        await this.fcm.send(msg);
      } catch (err: unknown) {
        this.logger.warn('push_fcm_failed', {
          platform: 'android',
          name: err instanceof Error ? err.name : 'Error',
        });
      }

      try {
        await this.apns.send(msg);
      } catch (err: unknown) {
        this.logger.warn('push_apns_failed', {
          platform: 'ios',
          name: err instanceof Error ? err.name : 'Error',
        });
      }
    }
  }
}
