import { useEffect, useState } from "react";
import { getChatAvailability } from "../api/chats";

export type AvailabilityStatus =
  | "idle"      // no valid ID provided
  | "checking"  // debounced fetch in flight
  | "open"      // 0 participants — room is free
  | "waiting"   // 1 participant — someone is there
  | "full"      // 2 participants — cannot enter
  | "error";    // network / server failure

const DEBOUNCE_MS = 400;

/**
 * Checks live room occupancy for a given chat ID.
 * Pass null (or an invalid ID) to keep status as "idle".
 * Cancels any inflight request when the ID changes or the component unmounts.
 */
export function useChatIdAvailability(
  chatId: string | null,
): AvailabilityStatus {
  const [status, setStatus] = useState<AvailabilityStatus>("idle");

  useEffect(() => {
    if (!chatId) {
      setStatus("idle");
      return;
    }

    setStatus("checking");
    let cancelled = false;

    const timer = setTimeout(() => {
      getChatAvailability(chatId)
        .then((result) => {
          if (!cancelled) {
            setStatus(
              result.status === "open"
                ? "open"
                : result.status === "waiting"
                  ? "waiting"
                  : "full",
            );
          }
        })
        .catch(() => {
          if (!cancelled) setStatus("error");
        });
    }, DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [chatId]);

  return status;
}
