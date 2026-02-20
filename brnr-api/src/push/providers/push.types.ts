import type { DevicePlatform } from '@brnr/contracts';

export type PushWakeMessage = {
  platform: DevicePlatform;
  token: string; // never log
  ttlSec: number;
  notification: {
    title: string;
    body: string;
  };
  data: Record<string, string>; // wake-only opaque payload
};

export type PushRosterTarget = {
  userId: string;
  deviceId: string;
  platform: DevicePlatform;
};

export interface PushProvider {
  send(msg: PushWakeMessage): Promise<void>;
}
