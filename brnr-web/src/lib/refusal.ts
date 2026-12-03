import type { ChatEndReason, HelloIntent, HelloRefusal } from "@brnr/contracts";

/** Why this tab can't be in the chat. Each kind has one screen (ChatRefusal). */
export type Refusal =
  | Readonly<{ kind: "not_found" }>
  | Readonly<{ kind: "ended"; reason: ChatEndReason; by: "you" | "contact" | null }>
  | Readonly<{ kind: "full" }>
  /** NOT_SEATED and SEAT_MISMATCH: the seat belongs to another browser. */
  | Readonly<{ kind: "not_seated" }>
  /** D9: the contact's keys changed. */
  | Readonly<{ kind: "identity" }>
  /** Another tab holds this chat's seat lock. */
  | Readonly<{ kind: "other_tab" }>
  /** Another tab took the seat. */
  | Readonly<{ kind: "moved" }>
  /** A rejoin found no chat: it ended, or the server lost it (a restart). Not a typo'd code. */
  | Readonly<{ kind: "gone" }>
  /** This person left the chat just now. */
  | Readonly<{ kind: "left" }>;

/** The screen for a final hello refusal, or null when the hello may simply be retried. */
export function refusalFor(r: HelloRefusal, selfId: string): Refusal | null {
  switch (r.code) {
    case "CHAT_NOT_FOUND":
      return { kind: "not_found" };
    case "CHAT_ENDED":
      return { kind: "ended", reason: r.reason ?? "expired", by: r.by ? (r.by === selfId ? "you" : "contact") : null };
    case "CHAT_FULL":
      return { kind: "full" };
    case "NOT_SEATED":
    case "SEAT_MISMATCH":
      return { kind: "not_seated" };
    default:
      return null;
  }
}

/**
 * Whether a refusal deletes this browser's data for the chat. Only a failed first claim
 * does: nothing was pinned yet. A rejoin keeps everything, so a server can't reset trust
 * (TOFU) by claiming a chat is gone; the startup sweep removes it after chatEndsAt.
 */
export function refusalForgetsChat(refusal: Refusal, intent: HelloIntent): boolean {
  return intent === "claim" && (refusal.kind === "not_found" || refusal.kind === "full" || refusal.kind === "ended");
}
