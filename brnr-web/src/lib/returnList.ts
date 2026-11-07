import type { SeatRecord } from "../crypto/e2ee";

/** At most this many rows (D17). */
export const RETURN_MAX = 5;

/**
 * Chats this browser is still in (D17): claimed, not closed or being forgotten, and not past
 * their end on the server's clock (each seat stores the skew from its last hello). Newest
 * first. Local only: nothing here touches the network. Chats opened before `exitedAt` (the
 * last quick exit in this browser) are left out, so no tab offers a way back to them (O6).
 */
const isOpen = (s: SeatRecord, now: number) => s.claimed && !s.closed && !s.forgotten && s.chatEndsAt > now + (s.skewMs ?? 0);

export function openSeats(seats: ReadonlyArray<SeatRecord>, now = Date.now(), exitedAt = 0): SeatRecord[] {
  return seats
    .filter((s) => s.createdAt > exitedAt && isOpen(s, now))
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, RETURN_MAX);
}

/** Whether the quick-exit time still hides an open chat. Once not (≤ 24 h), it can go. */
export function exitStillHides(seats: ReadonlyArray<SeatRecord>, now: number, exitedAt: number): boolean {
  return seats.some((s) => s.createdAt <= exitedAt && isOpen(s, now));
}
