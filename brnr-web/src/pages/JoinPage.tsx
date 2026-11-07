import React, { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import type { ChatTtlOption } from "@brnr/contracts";
import { Button } from "../components/ui/Button";
import { ensureSeat, getSeat } from "../crypto/e2ee";
import { formatChatCode, parseInvite } from "../lib/chatCode";
import { openChat } from "../lib/openChat";
import { hiddenByExit } from "../lib/quickExit";
import { BURN_CAP_HOURS, burnLine } from "../lib/ttlCopy";

type Invite = { code: string; ttl: ChatTtlOption | null };

/**
 * `/c#<code>.<ttl>`, the invite page (D5, UX-10). The code and timer come from the fragment,
 * which never leaves the browser, and the URL becomes `/c` at once. Nothing touches the
 * network before the tap, so a link previewer can't take the seat. The timer is the
 * creator's claim, shown as-is; the server's is the one that counts.
 */
export function JoinPage(): React.ReactElement {
  const location = useLocation();
  const navigate = useNavigate();
  const invite = useMemo<Invite | null>(
    () => (location.hash ? parseInvite(location.hash) : null) ?? (location.state as { invite?: Invite } | null)?.invite ?? null,
    [location.hash, location.state],
  );
  const code = invite?.code ?? null;

  useEffect(() => {
    if (location.hash) void navigate("/c", { replace: true, state: { invite } });
  }, [location.hash, invite, navigate]);

  // This browser already holds a seat here (local check only): go straight in. Not after a
  // quick exit: a link from the browser's history then needs the tap below (ZSEC-2).
  useEffect(() => {
    if (!code) return;
    let live = true;
    void getSeat(code).then((seat) => {
      if (live && seat && !seat.closed && !hiddenByExit(seat)) openChat(navigate, code);
    });
    return () => {
      live = false;
    };
  }, [code, navigate]);

  if (!code) {
    return (
      <main className="center-screen">
        <title>Join chat · BRNR</title>
        <meta name="robots" content="noindex" />
        <h1 className="ended-title">This link has no chat code.</h1>
        <p className="body-text ended-body">Ask your contact to send it again.</p>
        <Button onClick={() => void navigate("/", { replace: true })}>Start a new chat</Button>
      </main>
    );
  }

  // A new invite pasted into this tab starts clean (no old error or spinner).
  return <InviteBody key={code} code={code} ttl={invite?.ttl ?? null} />;
}

function InviteBody({ code, ttl }: Invite): React.ReactElement {
  const navigate = useNavigate();
  const [joining, setJoining] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <main className="center-screen invite">
      <title>Join chat · BRNR</title>
      {/* Previewers may fetch /c (robots allows it, WQ-7); search engines shouldn't list it. */}
      <meta name="robots" content="noindex" />
      <p className="wordmark" aria-hidden="true" translate="no">BRNR</p>
      <h1 className="ended-title">Someone invited you to a burner chat</h1>
      <p className="mono start-code" translate="no">{formatChatCode(code)}</p>
      <ul className="invite-facts body-text">
        <li>
          Only one person can join with this link. Anything they wrote while waiting arrives when you join, if their BRNR
          is still open.
        </li>
        <li>
          {ttl
            ? `Your contact's link says: ${burnLine(ttl).replace(/^./, (c) => c.toLowerCase())}`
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
          // The seat secret and this chat's identity are made under a lock before the claim (D1).
          void ensureSeat(code).then(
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
      {/* replace: the /c entry would otherwise keep the code in history state (SEC-7). */}
      <Link to="/privacy" replace className="settings-link">How BRNR handles your data</Link>
    </main>
  );
}
