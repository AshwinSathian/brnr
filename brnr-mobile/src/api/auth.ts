import {
  BRNR_AUTH_ROUTES,
  type BrnrBurnerResponseDto,
  type BrnrRefreshResponseDto,
} from "@brnr/contracts";
import { apiRequest } from "./client";

function authPath(...parts: string[]): string {
  return [BRNR_AUTH_ROUTES.root, ...parts].join("/");
}

export async function createBurner(): Promise<BrnrBurnerResponseDto> {
  return apiRequest<BrnrBurnerResponseDto>({
    method: "POST",
    path: authPath(BRNR_AUTH_ROUTES.burner),
    auth: false,
  });
}

export async function refreshTokens(
  refreshToken: string,
): Promise<BrnrRefreshResponseDto> {
  return apiRequest<BrnrRefreshResponseDto>({
    method: "POST",
    path: authPath(BRNR_AUTH_ROUTES.refresh),
    auth: false,
    body: { refreshToken },
  });
}

export async function me(): Promise<{ userId: string }> {
  return apiRequest<{ userId: string }>({
    method: "GET",
    path: authPath(BRNR_AUTH_ROUTES.me),
    auth: true,
  });
}
