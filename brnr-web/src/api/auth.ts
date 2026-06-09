import type { BrnrBurnerResponseDto } from "@brnr/contracts";
import { apiRequest, loadPersistedTokens, setTokens } from "./client";

export async function ensureAuth(): Promise<BrnrBurnerResponseDto> {
  if (loadPersistedTokens()) {
    // Return a stub — we only need the tokens, which were loaded into the store.
    return { userId: "", accessToken: "", refreshToken: "", accessExpiresInSec: 0, refreshExpiresInSec: 0 };
  }

  const burner = await apiRequest<BrnrBurnerResponseDto>({
    method: "POST",
    path: "auth/burner",
    auth: false,
  });

  setTokens(burner.accessToken, burner.refreshToken);
  return burner;
}
