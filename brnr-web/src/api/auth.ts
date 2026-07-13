import type { BrnrBurnerResponseDto, BrnrDeviceRegisterResponseDto } from "@brnr/contracts";
import { DevicePlatform } from "@brnr/contracts";
import { apiRequest, loadPersistedTokens, setTokens } from "./client";
import { getOrCreateIdentity } from "../crypto/webE2ee";

const DEVICE_REGISTERED_KEY = "brnr.web.device.registered";

function isDeviceRegistered(): boolean {
  try {
    return sessionStorage.getItem(DEVICE_REGISTERED_KEY) === "1";
  } catch {
    return false;
  }
}

function markDeviceRegistered(): void {
  try {
    sessionStorage.setItem(DEVICE_REGISTERED_KEY, "1");
  } catch { /* private browsing */ }
}

async function registerDevice(): Promise<void> {
  if (isDeviceRegistered()) return;
  const identity = await getOrCreateIdentity();
  await apiRequest<BrnrDeviceRegisterResponseDto>({
    method: "POST",
    path: "devices/register",
    auth: true,
    body: {
      deviceId: identity.deviceId,
      platform: DevicePlatform.Web,
      deviceName: `BRNR Web (${navigator.userAgent.slice(0, 50)})`,
    },
  });
  markDeviceRegistered();
}

export async function ensureAuth(): Promise<BrnrBurnerResponseDto> {
  if (loadPersistedTokens()) {
    await registerDevice();
    return { userId: "", accessToken: "", refreshToken: "", accessExpiresInSec: 0, refreshExpiresInSec: 0 };
  }

  const burner = await apiRequest<BrnrBurnerResponseDto>({
    method: "POST",
    path: "auth/burner",
    auth: false,
  });

  setTokens(burner.accessToken, burner.refreshToken);
  await registerDevice();
  return burner;
}
