import type { Bundle } from "brnr-e2ee";

export type CreateChatResponseDto = {
  code: string;
  /** Epoch ms. */
  chatEndsAt: number;
};

/** `unavailable` covers full, ended and wiped alike. */
export type ChatAvailabilityStatus = "not_found" | "waiting" | "unavailable";

export type ChatAvailabilityResponseDto = {
  status: ChatAvailabilityStatus;
  /**
   * The creator's published bundle, only while the chat is open, seat 2 is free and a bundle is
   * stored. Public data: the joiner checks it against the invite's commitment before it claims.
   */
  bundle?: Bundle;
};
