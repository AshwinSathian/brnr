/**
 * WebSocket event names for BRNR random-chat matchmaking.
 *
 * Guardrail:
 * - These string literals must never appear anywhere else in the system.
 * - Import from @brnr/contracts instead.
 */
export const MatchmakingEvents = {
  // Client -> Server
  JoinRandomQueue: "mm:join_queue",
  LeaveRandomQueue: "mm:leave_queue",
  SetRandomAvailability: "mm:set_availability",

  // Server -> Client
  RandomMatchFound: "mm:match_found",
  RandomQueueJoined: "mm:queue_joined",
  RandomQueueLeft: "mm:queue_left",
  RandomQueueError: "mm:queue_error",
} as const;

export type MatchmakingEventName =
  (typeof MatchmakingEvents)[keyof typeof MatchmakingEvents];
