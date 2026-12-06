/**
 * The room socket's wire format (cf-backend plan, "Public API"): one JSON text frame per event,
 * `{id?, ev, data}`. A client frame with an `id` wants an ack, which comes back as
 * `{id, ev: "ack", data}`. Event names, acks and error codes are the ones in chat.events.ts and
 * chat.types.ts. The text frame `ping` is answered with `pong`.
 */
export type ClientFrame = Readonly<{ id?: number; ev: string; data?: unknown }>;

export const ACK_EVENT = "ack" as const;

export type ServerEventFrame = Readonly<{ ev: string; data: unknown }>;
export type ServerAckFrame = Readonly<{ id: number; ev: typeof ACK_EVENT; data: unknown }>;
export type ServerFrame = ServerEventFrame | ServerAckFrame;

export const PING_FRAME = "ping" as const;
export const PONG_FRAME = "pong" as const;

/**
 * Close codes the room uses. Browsers expose 4000-4999 to the page, so the client can tell a
 * chat that is gone (stop reconnecting) from a dropped connection (reconnect).
 */
export const RoomCloseCode = {
  /** No chat behind this room. The client stops reconnecting. */
  NotFound: 4404,
  /** The chat ended. The client stops reconnecting. */
  Ended: 4410,
  /** Another socket took this seat (a second tab). */
  SeatMoved: 4409,
  /** The socket broke a rule (no hello, oversized or binary frame, too many sockets). */
  Policy: 1008,
} as const;

/**
 * Subprotocols a client offers when it opens a room's socket: ROOM_SUBPROTOCOL, which the room
 * echoes, and SEAT_SUBPROTOCOL_PREFIX + its seat secret. A seat proven at the upgrade pays for its
 * reconnect from the chat's budget, not the outsider pool, so neither a stranger with the code nor
 * a flaky network can use up the seats' way back in (adversarial review W2).
 */
export const ROOM_SUBPROTOCOL = "brnr.v1";
export const SEAT_SUBPROTOCOL_PREFIX = "brnr.seat.";

/** A roomRef: base64url SHA-256, 43 characters. */
export const ROOM_REF_REGEX = /^[A-Za-z0-9_-]{43}$/;

/** The socket's path. The chat code never appears in a URL (D5); only its roomRef does. */
export function roomSocketPath(ref: string): string {
  return `/v1/rooms/${ref}/ws`;
}

/**
 * The name of a chat's room: base64url(SHA-256("brnr-room|" + code)). The server stores no code;
 * it checks a code by deriving this and comparing the room it names with its own.
 */
export async function roomRef(code: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`brnr-room|${code}`)));
  let bin = "";
  for (const b of digest) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
