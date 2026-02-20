import { BrnrDeviceRegisterRequestDto } from '@brnr/contracts';
import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { AppLogger } from '../common/logger/logger.service';
import { DeviceRepo } from './repos/device.repo';

@Injectable()
export class DevicesService {
  constructor(
    private readonly repo: DeviceRepo,
    private readonly logger: AppLogger,
  ) {}

  async register(
    userId: string,
    dto: BrnrDeviceRegisterRequestDto,
  ): Promise<{ ok: true; wakeToken: string }> {
    const existing = await this.repo.getByUserDevice(userId, dto.deviceId);
    const wakeToken =
      existing?.wakeToken ?? randomBytes(32).toString('base64url');

    // Privacy: never log raw device token
    this.logger.log(
      `device registered/updated userId=${userId} deviceId=${dto.deviceId} platform=${dto.platform} hasToken=${Boolean(dto.token)} hasWakeToken=${Boolean(existing?.wakeToken)} hasDeviceName=${Boolean(dto.deviceName)}`,
    );

    await this.repo.upsert({
      userId,
      deviceId: dto.deviceId,
      platform: dto.platform,
      token: dto.token,
      wakeToken,
      deviceName: dto.deviceName,
    });

    return { ok: true, wakeToken };
  }
}
