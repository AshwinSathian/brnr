import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Why BRNR can't be reached, when it can't:
 * - "offline": this device has no connection (navigator.onLine is false);
 * - "server-down": the edge Worker answered for BRNR because the machine behind it is off;
 * - "degraded": BRNR answered but said it is unwell (e.g. its database is down);
 * - "daily-limit": the shared free-plan request allowance is spent until midnight UTC;
 * - "unreachable": nothing answered at all (DNS, captive portal, flaky network).
 * null means BRNR answered.
 */
export type Connectivity = "offline" | "server-down" | "degraded" | "daily-limit" | "unreachable" | null;

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");
const STATUS_URL = `${API_BASE}/__brnr/status`;
const FIRST_WAIT_S = 15;
const MAX_WAIT_S = 120;

type Status = { up?: boolean; reason?: string; reopensAt?: string };

/** Asks the edge Worker (in front of the API) whether BRNR is answering. */
export async function probeConnectivity(): Promise<{ state: Connectivity; reopensAt: string | null }> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { state: "offline", reopensAt: null };
  try {
    const res = await fetch(STATUS_URL, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    const s = (await res.json()) as Status;
    if (s.up) return { state: null, reopensAt: null };
    if (s.reason === "daily-limit") return { state: "daily-limit", reopensAt: s.reopensAt ?? null };
    if (s.reason === "degraded") return { state: "degraded", reopensAt: null };
    return { state: "server-down", reopensAt: null };
  } catch {
    // No answer and no JSON: either the network or something before the Worker failed. A
    // non-JSON page (dev server, captive portal) is not evidence that BRNR is down.
    if (typeof navigator !== "undefined" && navigator.onLine === false) return { state: "offline", reopensAt: null };
    return { state: "unreachable", reopensAt: null };
  }
}

/**
 * Tracks connectivity while `suspect` is true (e.g. the chat socket is down), re-checking with
 * backoff (15 s doubling to 2 min) and immediately when the device comes back online.
 */
export function useConnectivity(suspect: boolean): {
  state: Connectivity;
  reopensAt: string | null;
  secondsToNextCheck: number | null;
  checking: boolean;
  checkNow: () => void;
} {
  const [state, setState] = useState<Connectivity>(null);
  const [reopensAt, setReopensAt] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [next, setNext] = useState<number | null>(null);
  const waitRef = useRef(FIRST_WAIT_S);
  const runRef = useRef(0);

  const run = useCallback(async () => {
    const id = ++runRef.current;
    setChecking(true);
    const r = await probeConnectivity();
    if (id !== runRef.current) return;
    setChecking(false);
    setState(r.state);
    setReopensAt(r.reopensAt);
    if (r.state === null) {
      waitRef.current = FIRST_WAIT_S;
      setNext(null);
      return;
    }
    if (r.state === "daily-limit") {
      // Check again once the allowance resets, with a little slack for clock skew.
      const ms = r.reopensAt ? Date.parse(r.reopensAt) - Date.now() : NaN;
      setNext(Number.isFinite(ms) && ms > 0 ? Math.ceil(ms / 1000) + 30 : MAX_WAIT_S);
      return;
    }
    setNext(waitRef.current);
    waitRef.current = Math.min(waitRef.current * 2, MAX_WAIT_S);
  }, []);

  const checkNow = useCallback(() => {
    waitRef.current = FIRST_WAIT_S;
    void run();
  }, [run]);

  // Probe when trouble starts; clear when it ends.
  useEffect(() => {
    if (suspect) void run();
    else {
      runRef.current++;
      setState(null);
      setNext(null);
      setChecking(false);
      waitRef.current = FIRST_WAIT_S;
    }
  }, [suspect, run]);

  // Countdown to the next automatic check.
  useEffect(() => {
    if (next === null) return;
    if (next <= 0) {
      void run();
      return;
    }
    const t = setTimeout(() => setNext((n) => (n === null ? null : n - 1)), 1000);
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

  return { state, reopensAt, secondsToNextCheck: next, checking, checkNow };
}
