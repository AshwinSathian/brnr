import { useEffect, useRef } from "react";
import { WifiOff } from "lucide-react";
import type { Connectivity } from "../../hooks/useConnectivity";

const COPY: Record<Exclude<Connectivity, null> | "unknown", string> = {
  offline: "You're offline. BRNR picks up where it left off when you're back.",
  "server-down": "BRNR's server isn't answering. It runs on one machine, and that machine isn't answering right now.",
  degraded: "BRNR is up but having trouble, so chats can't connect right now.",
  unreachable: "Can't reach BRNR. Your network may be blocking it.",
  unknown: "Can't reach BRNR.",
};

type Props = {
  /** The chat socket is down. */
  suspect: boolean;
  state: Connectivity;
  secondsToNextCheck: number | null;
  checking: boolean;
  checkNow: () => void;
  onRetry: () => void;
};

/**
 * Says why the chat can't connect, and retries on a backoff; when BRNR answers again it calls
 * onRetry so the socket reconnects. Not a live region: the page's connection status region
 * announces the transitions (A11Y-6), so the countdown here never chatters.
 */
export function ConnectivityBanner({ suspect, state, secondsToNextCheck, checking, checkNow, onRetry }: Props) {
  const prev = useRef<Connectivity>(null);

  // A probe that finds BRNR again while the socket is still down: reconnect without a tap.
  useEffect(() => {
    if (prev.current !== null && state === null && suspect) onRetry();
    prev.current = state;
  }, [state, suspect, onRetry]);

  if (!suspect && state !== "offline") return null;

  return (
    <div data-testid="connectivity-banner" data-state={state ?? "unknown"} className="banner">
      <WifiOff size={16} className="banner-icon" aria-hidden="true" />
      <span>{COPY[state ?? "unknown"]}</span>
      {state !== "offline" && (
        <span className="helper num">
          {checking ? "Checking…" : secondsToNextCheck !== null ? `Trying again in ${secondsToNextCheck} s` : null}
        </span>
      )}
      {state !== "offline" && (
        <button
          type="button"
          className="link-btn"
          // Focus stays on it while checking (a disabled button would drop it).
          aria-disabled={checking || undefined}
          onClick={() => !checking && (state === null ? onRetry() : checkNow())}
        >
          Try again
        </button>
      )}
    </div>
  );
}
