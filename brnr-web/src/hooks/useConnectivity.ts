import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/**
 * Why BRNR can't be reached, when it can't:
 * - "offline": this device has no connection (navigator.onLine is false);
 * - "server-down": the edge Worker answered for BRNR because the machine behind it is off;
 * - "degraded": BRNR answered but said it is unwell (e.g. its database is down);
 * - "unreachable": nothing answered at all (DNS, captive portal, flaky network).
 * null means BRNR answered.
 */
export type Connectivity = "offline" | "server-down" | "degraded" | "unreachable" | null;

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");
const STATUS_URL = `${API_BASE}/__brnr/status`;
const FIRST_WAIT_S = 15;
const MAX_WAIT_S = 120;

type Status = { up?: boolean; reason?: string };

/** Asks the edge Worker (in front of the API) whether BRNR is answering. */
export async function probeConnectivity(): Promise<Connectivity> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return "offline";
  try {
    const res = await fetch(STATUS_URL, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    const s = (await res.json()) as Status;
    if (s.up) return null;
    return s.reason === "degraded" ? "degraded" : "server-down";
  } catch {
    // No answer and no JSON: either the network or something before the Worker failed. A
    // non-JSON page (dev server, captive portal) is not evidence that BRNR is down.
    if (typeof navigator !== "undefined" && navigator.onLine === false) return "offline";
    return "unreachable";
  }
}

/**
 * Tracks connectivity while `suspect` is true (e.g. the chat socket is down), re-checking with
 * backoff (15 s doubling to 2 min) and immediately when the device comes back online.
 */
export function useConnectivity(suspect: boolean): {
  state: Connectivity;
  secondsToNextCheck: number | null;
  checking: boolean;
  checkNow: () => void;
} {
  // Already offline when the page loads: no "offline" event will come.
  const [state, setState] = useState<Connectivity>(() => (typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : null));
  const [checking, setChecking] = useState(false);
  const [next, setNext] = useState<number | null>(null);
  const waitRef = useRef(FIRST_WAIT_S);
  const runRef = useRef(0);

  /** Waits for probe `id`'s answer; a later probe or a reset makes it stale. */
  const settle = useCallback(async (id: number) => {
    const r = await probeConnectivity();
    if (id !== runRef.current) return;
    setChecking(false);
    setState(r);
    if (r === null) {
      waitRef.current = FIRST_WAIT_S;
      setNext(null);
      return;
    }
    setNext(waitRef.current);
    waitRef.current = Math.min(waitRef.current * 2, MAX_WAIT_S);
  }, []);

  const run = useCallback(() => {
    setChecking(true);
    void settle(++runRef.current);
  }, [settle]);

  const checkNow = useCallback(() => {
    waitRef.current = FIRST_WAIT_S;
    run();
  }, [run]);

  // Probe when trouble starts; clear when it ends. The state follows `suspect` while rendering
  // (null at first, so the first render clears too); the layout effect, in the same task as the
  // commit, starts the probe or makes the one in flight stale before its answer can land.
  const [seenSuspect, setSeenSuspect] = useState<boolean | null>(null);
  if (suspect !== seenSuspect) {
    setSeenSuspect(suspect);
    if (suspect) setChecking(true);
    else {
      setState(null);
      setNext(null);
      setChecking(false);
    }
  }
  useLayoutEffect(() => {
    if (suspect) void settle(++runRef.current);
    else {
      runRef.current++;
      waitRef.current = FIRST_WAIT_S;
    }
  }, [suspect, settle]);

  // Countdown to the next automatic check; the last tick starts it.
  useEffect(() => {
    if (next === null || next <= 0) return;
    const t = setTimeout(() => {
      setNext((n) => (n === null ? null : n - 1));
      if (next === 1) run();
    }, 1000);
    return () => clearTimeout(t);
  }, [next, run]);

  // The browser knows first when the device goes offline or comes back.
  useEffect(() => {
    const online = () => checkNow();
    const offline = () => {
      runRef.current++;
      setState("offline");
      setNext(null);
    };
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    return () => {
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
    };
  }, [checkNow]);

  return { state, secondsToNextCheck: next, checking, checkNow };
}
