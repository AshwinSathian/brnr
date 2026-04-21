import {
  BRNR_DEVICES_ROUTES,
  type BrnrDeviceAvailabilityRequestDto,
  type BrnrDeviceAvailabilityResponseDto,
  type BrnrDeviceRegisterRequestDto,
  type BrnrDeviceRegisterResponseDto,
} from "@brnr/contracts";
import { apiRequest } from "./client";

function devicesPath(...parts: string[]): string {
  return [BRNR_DEVICES_ROUTES.root, ...parts].join("/");
}

export async function registerDevice(
  dto: BrnrDeviceRegisterRequestDto,
): Promise<BrnrDeviceRegisterResponseDto> {
  return apiRequest<BrnrDeviceRegisterResponseDto>({
    method: "POST",
    path: devicesPath(BRNR_DEVICES_ROUTES.register),
    auth: true,
    body: dto,
  });
}

export async function setDeviceAvailability(
  dto: BrnrDeviceAvailabilityRequestDto,
): Promise<BrnrDeviceAvailabilityResponseDto> {
  return apiRequest<BrnrDeviceAvailabilityResponseDto>({
    method: "PATCH",
    path: devicesPath(BRNR_DEVICES_ROUTES.availability),
    auth: true,
    body: dto,
  });
}
