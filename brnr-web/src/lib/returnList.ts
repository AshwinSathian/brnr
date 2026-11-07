import type { SeatRecord } from "../crypto/e2ee";

/** At most this many rows (D17). */
export const RETURN_MAX = 5;

/**
 * Chats this browser is still in (D17): claimed, not closed or being forgotten, and not past
 * their end on the server's clock (each seat stores the skew from its last hello). Newest
 * first. Local only: nothing here touches the network.
 */
export function openSeats(seats: ReadonlyArray<SeatRecord>, now = Date.now()): SeatRecord[] {
  return seats
    .filter((s) => s.claimed && !s.closed && !s.forgotten && s.chatEndsAt > now + (s.skewMs ?? 0))
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, RETURN_MAX);
}
