import React, { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import { Button } from "../components/ui/Button";
import { ensureSeat, getSeat } from "../crypto/e2ee";
import { normalizeChatCode } from "@brnr/contracts";
import { formatChatCode } from "../lib/chatCode";
import { openChat } from "../lib/openChat";

/**
 * `/c#<code>`, the share link (D5). The code is read from the fragment, which never leaves
 * the browser, and the URL becomes `/c` at once. Nothing touches the network before the tap,
 * so a link previewer can't take the seat.
 */
export function JoinPage(): React.ReactElement {
  const location = useLocation();
  const navigate = useNavigate();
  const code = useMemo(
    () => normalizeChatCode(location.hash.slice(1)) ?? (location.state as { code?: string } | null)?.code ?? null,
    [location.hash, location.state],
  );
  const [joining, setJoining] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (location.hash) navigate("/c", { replace: true, state: { code } });
  }, [location.hash, code, navigate]);

  // This browser already holds a seat here (local check only): go straight in.
  useEffect(() => {
    if (!code) return;
    let live = true;
    void getSeat(code).then((seat) => {
      if (live && seat && !seat.closed) openChat(navigate, code);
    });
    return () => {
      live = false;
    };
  }, [code, navigate]);

  if (!code) {
    return (
      <main className="center-screen">
        <h1 className="ended-title">This link has no chat code.</h1>
        <p className="body-text ended-body">Ask your contact to send it again.</p>
        <Button onClick={() => navigate("/", { replace: true })}>Start a new chat</Button>
      </main>
    );
  }

  return (
    <main className="center-screen">
      <p className="wordmark" aria-hidden="true">BRNR</p>
      <h1 className="ended-title">Join chat</h1>
      <p className="mono start-code">{formatChatCode(code)}</p>
      <p className="body-text ended-body">You're joining a chat for two. Messages are end-to-end encrypted.</p>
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
        Join chat
      </Button>
      <p className="error-text" role="alert">
        {failed ? "Couldn't join. This browser may not allow storage here. Try again." : ""}
      </p>
    </main>
  );
}
