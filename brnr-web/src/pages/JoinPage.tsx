import React, { useEffect, useMemo, useRef, useState, ViewTransition } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import type { ChatTtlOption } from "@brnr/contracts";
import type { Bundle } from "brnr-e2ee";
import { checkChatAvailability } from "../api/chats";
import { apiErrorKind } from "../api/client";
import { Button } from "../components/ui/Button";
import { bundleMatchesInvite, ensureSeat, getSeat } from "../crypto/e2ee";
import { formatChatCode, parseInvite, type InviteSecret } from "../lib/chatCode";
import { openChat } from "../lib/openChat";
import { hiddenByExit } from "../lib/quickExit";
import { BURN_CAP_HOURS, burnLine } from "../lib/ttlCopy";

/**
 * `/c#<code>.<ttl>.<commitment>.<psk>`, the invite page (D5, UX-10). Everything comes from the
 * fragment, which never leaves the browser. It stays in the URL until Join, so a reload before
 * Join still works, and it never goes into history state. Opening the page only asks whether
 * the chat can still be joined and fetches the creator's public bundle (the availability check
 * claims nothing), so a link previewer can't take the seat. Join shows only once that bundle
 * matches the link's commitment, so a missing or damaged invite never takes seat 2. The timer
 * is the creator's claim, shown as-is; the server's is the one that counts.
 */
export function JoinPage(): React.ReactElement {
  const location = useLocation();
  const navigate = useNavigate();
  const link = useMemo(() => (location.hash ? parseInvite(location.hash) : null), [location.hash]);
  const code = link?.code ?? null;

  // This browser already holds a seat here (local check only): go straight in. Not after a
  // quick exit: a link from the browser's history then needs the tap below (ZSEC-2).
  useEffect(() => {
    if (!code) return;
    let live = true;
    void getSeat(code).then((seat) => {
      if (live && seat && !hiddenByExit(seat)) openChat(navigate, code);
    });
    return () => {
      live = false;
    };
  }, [code, navigate]);

  const startNew = <Button onClick={() => void navigate("/", { replace: true })}>Start a new chat</Button>;
  if (!code) return <Screen title="This link has no chat code." body="Ask whoever sent it for a new link." action={startNew} />;

  // Links only: a code without the invite can't found an encrypted chat, so nothing is claimed.
  if (!link?.invite) return <Screen title="This link is cut short." body="Ask whoever sent it for the whole link." action={startNew} />;

  // A new invite pasted into this tab starts clean (no old error or spinner).
  return <InviteBody key={`${code}.${link.invite.commitment}`} code={code} ttl={link.ttl} invite={link.invite} />;
}

/**
 * One state of the invite page: the wordmark, what happened, one way on. Focus moves to the
 * heading on each new state, so a screen reader hears it (as ChatRefusal does).
 */
function Screen({ title, body, action }: { title: string; body?: string; action: React.ReactNode }): React.ReactElement {
  const h1 = useRef<HTMLHeadingElement>(null);
  useEffect(() => h1.current?.focus(), [title]);
  return (
    <main className="center-screen ended-screen">
      <title>Join chat · BRNR</title>
      <meta name="robots" content="noindex" />
      <p className="wordmark ended-wordmark" translate="no" aria-hidden="true">BRNR</p>
      <h1 ref={h1} tabIndex={-1} className="ended-title">{title}</h1>
      {body && <p className="body-text ended-body">{body}</p>}
      {action}
    </main>
  );
}

/** Not ready is said only after this long; a later answer still lands. */
const SLOW_CHECK_MS = 5_000;

type Check = "checking" | "ready" | "not_ready" | "no_bundle" | "busy" | "mismatch" | "unavailable" | "not_found";

const NO_JOIN: Partial<Record<Check, [string, string]>> = {
  unavailable: ["This chat already has two people, or it has ended.", "Ask whoever sent the link to start a new chat with you."],
  not_found: ["This chat doesn't exist.", "It may have ended. Ask whoever sent the link for a new one."],
  mismatch: ["This link is damaged.", "Ask whoever sent it to copy the whole link again."],
};

type InviteProps = { code: string; ttl: ChatTtlOption | null; invite: InviteSecret };

function InviteBody({ code, ttl, invite }: InviteProps): React.ReactElement {
  const navigate = useNavigate();
  const [joining, setJoining] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Said before any Join button (live #22): the API can't tell full from ended, so one line
  // covers both. Join shows only for a bundle that matches the link; anything else (no
  // bundle yet, a failed or slow check) is "not ready" and claims nothing. A browser that holds
  // a seat here skips the check: JoinPage takes it straight in, or after a quick exit (ZSEC-2)
  // Join opens that seat, which needs no bundle.
  const [check, setCheck] = useState<Check>("checking");
  const [bundle, setBundle] = useState<Bundle | null>(null);
  // Try again keeps the current screen, with a busy button, until the answer comes.
  const [rechecking, setRechecking] = useState(false);
  const h1 = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (check === "ready") h1.current?.focus();
  }, [check]);
  useEffect(() => {
    let live = true;
    void (async () => {
      if (await getSeat(code)) {
        if (live) setCheck("ready");
        return;
      }
      const r = await checkChatAvailability(code);
      if (!live) return;
      setRechecking(false);
      if (r.status !== "waiting") return setCheck(r.status);
      if (!r.bundle) return setCheck("no_bundle");
      if (!bundleMatchesInvite(code, r.bundle, invite.commitment)) return setCheck("mismatch");
      setBundle(r.bundle);
      setCheck("ready");
    })().catch((err: unknown) => {
      if (!live) return;
      setRechecking(false);
      setCheck(apiErrorKind(err) === "busy" ? "busy" : "not_ready");
    });
    // A slow check shows "not ready", never a Join without a checked bundle. A later answer
    // still lands: it can only add a Join button where there was none, so nothing moves under a tap.
    const slow = setTimeout(() => {
      setRechecking(false);
      setCheck((c) => (c === "checking" ? "not_ready" : c));
    }, SLOW_CHECK_MS);
    return () => {
      live = false;
      clearTimeout(slow);
    };
  }, [code, invite.commitment, attempt]);
  const noJoin = NO_JOIN[check];
  if (check === "checking") {
    return (
      <main className="center-screen ended-screen">
        <title>Join chat · BRNR</title>
        <meta name="robots" content="noindex" />
        <p className="wordmark ended-wordmark" translate="no" aria-hidden="true">BRNR</p>
        <p className="body-text" role="status">Checking the link…</p>
      </main>
    );
  }
  if (check === "not_ready" || check === "no_bundle" || check === "busy") {
    return (
      <Screen
        title={check === "busy" ? "Too many tries. Wait a minute, then try again." : "Not ready yet. Try again in a moment."}
        body={check === "no_bundle" ? "Their BRNR is still setting up this chat." : undefined}
        action={
          <Button
            loading={rechecking}
            onClick={() => {
              if (rechecking) return;
              setRechecking(true);
              setAttempt((a) => a + 1);
            }}
          >
            Try again
          </Button>
        }
      />
    );
  }
  if (noJoin)
    return <Screen title={noJoin[0]} body={noJoin[1]} action={<Button onClick={() => void navigate("/", { replace: true })}>Start a new chat</Button>} />;
  return (
    <main className="center-screen invite">
      <title>Join chat · BRNR</title>
      {/* Previewers may fetch /c (robots allows it, WQ-7); search engines shouldn't list it. */}
      <meta name="robots" content="noindex" />
      <p className="wordmark" aria-hidden="true" translate="no">BRNR</p>
      <h1 ref={h1} tabIndex={-1} className="ended-title">Someone invited you to a burner chat</h1>
      <ViewTransition name="chat-code">
        <p className="mono start-code" translate="no">{formatChatCode(code)}</p>
      </ViewTransition>
      <ul className="invite-facts body-text">
        <li>
          Only one person can join with this link. Anything the sender wrote while waiting arrives when you join, if their BRNR
          is still open.
        </li>
        <li>
          {ttl
            ? `This link says: ${burnLine(ttl).replace(/^./, (c) => c.toLowerCase())}`
            : BURN_CAP_HOURS}
        </li>
        <li>No app or account needed. Messages are end-to-end encrypted.</li>
      </ul>
      <Button
        icon={<ArrowRight size={18} className="icon-dir" />}
        iconEnd
        loading={joining}
        onClick={() => {
          setJoining(true);
          setFailed(false);
          // The seat secret and this chat's identity are made under a lock before the claim (D1),
          // with the checked bundle and the invite; opening the chat replaces this URL, fragment and all.
          // No bundle: this browser already holds the seat.
          void (bundle ? ensureSeat(code, { bundle, ...invite }) : Promise.resolve()).then(
            () => openChat(navigate, code),
            () => {
              setJoining(false);
              setFailed(true);
            },
          );
        }}
      >
        Join this chat
      </Button>
      <p className="error-text" role="alert">
        {failed ? "Couldn't join. This browser may not allow storage here. Try again." : ""}
      </p>
      {/* A new tab: leaving this one would keep the /c entry, invite and all, in history (SEC-7). */}
      <a href="https://brnr.ashwinsathian.com/privacy" target="_blank" rel="noopener noreferrer" className="settings-link">How BRNR handles your data</a>
    </main>
  );
}
