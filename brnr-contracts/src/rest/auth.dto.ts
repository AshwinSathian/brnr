import type { UUID } from "../ws/chat.types";

export type AuthStartDto = Readonly<{
  deviceId: UUID;
}>;

export type AuthVerifyDto = Readonly<{
  deviceId: UUID;
  code: string;
}>;

export type AuthTokenDto = Readonly<{
  accessToken: string;
  expiresAt: string;
}>;
