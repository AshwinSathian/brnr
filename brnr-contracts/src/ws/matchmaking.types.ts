import type { ChatId } from "../chat-id";
import type { ParticipantId } from "./chat.types";

/**
 * Determines which side of the E2EE handshake each peer takes.
 * - "initiator": was waiting in queue; publishes prekey bundle first.
 * - "joiner"   : arrived and triggered the match; requests initiator bundle.
 */
export type RandomChatRole = "initiator" | "joiner";

/** Emitted to both matched peers when the queue pairs them. */
export type RandomMatchFoundPayload = Readonly<{
  chatId: ChatId;
  participantId: ParticipantId;
  role: RandomChatRole;
}>;

/** Acknowledgement that the client is now in the waiting queue. */
export type RandomQueueJoinedPayload = Readonly<{
  /** Best-effort hint; omitted when the queue is empty. */
  estimatedWaitMs?: number;
}>;

/** Acknowledgement that the client has left the queue. */
export type RandomQueueLeftPayload = Readonly<Record<string, never>>;

export type MatchmakingErrorCode =
  | "NOT_OPTED_IN"
  | "ALREADY_IN_QUEUE"
  | "UNAUTHENTICATED"
  | "RATE_LIMITED"
  | "INTERNAL";

export type RandomQueueErrorPayload = Readonly<{
  code: MatchmakingErrorCode;
  message?: string;
}>;

/** Client -> Server: toggle opt-in preference. */
export type SetRandomAvailabilityPayload = Readonly<{
  available: boolean;
}>;
