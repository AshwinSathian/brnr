import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppLogger } from '../common/logger/logger.service';
import type { Env } from '../config/env.schema';
import { DeviceRepo } from '../devices/repos/device.repo';

type WakePayload = Readonly<{
  chatId: string;
  messageId: string;
}>;

type OfflineTarget = Readonly<{
  userId: string;
  deviceId: string;
  platform: 'ios' | 'android';
}>;

@Injectable()
export class PushService {
  constructor(
    private readonly devices: DeviceRepo,
    private readonly config: ConfigService<Env, true>,
    private readonly logger: AppLogger,
  ) {}

  async wakeUpOfflineTargets(
    payload: WakePayload,
    targets: OfflineTarget[],
  ): Promise<void> {
    // v1: push is best-effort and optional.
    const enabled = this.config.get('PUSH_ENABLED', { infer: true }) ?? false;
    if (!enabled) return;

    for (const t of targets) {
      // DeviceRepo is async now (Redis-backed).
      const pushTarget = await this.devices.getPushTarget(t.userId, t.deviceId);
      if (!pushTarget) continue;

      // Privacy: never log the token.
      this.logger.debug('push wake (best-effort)', {
        chatId: payload.chatId,
        messageId: payload.messageId,
        userId: t.userId,
        deviceId: t.deviceId,
        platform: pushTarget.platform,
      });

      // If your repo later wires a real push sender, use pushTarget.token here.
      void pushTarget.token;
    }
  }
}
