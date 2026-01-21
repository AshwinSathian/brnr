import type { UUID } from "../ws/chat.types";

export type DeviceRegisterDto = Readonly<{
  deviceId: UUID;
  platform: "ios" | "android" | "web";
}>;

export type DeviceRegisteredDto = Readonly<{
  ok: true;
  deviceId: UUID;
}>;
