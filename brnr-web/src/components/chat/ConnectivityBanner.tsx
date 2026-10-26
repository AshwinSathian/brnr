import { useEffect, useRef } from "react";
import { WifiOff } from "lucide-react";
import { useConnectivity, type Connectivity } from "../../hooks/useConnectivity";

const COPY: Record<Exclude<Connectivity, null> | "unknown", string> = {
  offline: "You're offline. BRNR picks up where it left off when you're back.",
  "server-down": "BRNR's server isn't answering. It runs on one machine, and that machine isn't answering right now.",
  degraded: "BRNR is up but having trouble, so chats can't connect right now.",
  "daily-limit": "BRNR has burned through today's free requests.",
  unreachable: "Can't reach BRNR. Your network may be blocking it.",
  unknown: "Can't reach BRNR.",
};

function reopensLabel(iso: string | null): string {
  if (!iso) return " It opens again at midnight UTC.";
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return " It opens again at midnight UTC.";
  return ` It opens again at ${t.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} your time.`;
}

/**
 * Explains why the chat can't connect (device offline, server off, daily limit, network) and
 * retries on a backoff. When BRNR answers again it calls onRetry so the socket can reconnect.
 */
export function ConnectivityBanner({ suspect, onRetry }: { suspect: boolean; onRetry: () => void }) {
  const { state, reopensAt, secondsToNextCheck, checking, checkNow } = useConnectivity(suspect);
  const prev = useRef<Connectivity>(null);

  // A probe that finds BRNR again while the socket is still down: reconnect without a tap.
  useEffect(() => {
    if (prev.current !== null && state === null && suspect) onRetry();
    prev.current = state;
  }, [state, suspect, onRetry]);

  if (!suspect && state !== "offline") return null;

  const text =
    state === null
      ? COPY.unknown
      : state === "daily-limit"
        ? COPY["daily-limit"] + reopensLabel(reopensAt)
        : COPY[state];
  const retry = () => {
    if (state === null) onRetry();
    else checkNow();
  };

  return (
    <div role="status" aria-live="polite" data-testid="connectivity-banner" data-state={state ?? "unknown"} className="banner">
      <WifiOff size={16} className="banner-icon" aria-hidden="true" />
      <span>{text}</span>
      {state !== "daily-limit" && state !== "offline" && (
        <span className="helper num">
          {checking ? "Checking…" : secondsToNextCheck !== null ? `Trying again in ${secondsToNextCheck} s` : null}
        </span>
      )}
      {state !== "offline" && (
        <button type="button" className="link-btn" onClick={retry} disabled={checking}>
          Try again
        </button>
      )}
    </div>
  );
}
