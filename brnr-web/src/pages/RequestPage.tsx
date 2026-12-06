import React, { useEffect, useId, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Send } from "lucide-react";
import { DROP_MAX_TEXT, parseRequestLink, type DropState } from "@brnr/contracts";
import { sealTo } from "@brnr/contracts/seal";
import { dropStatus, putAnswer } from "../api/drops";
import { apiErrorKind } from "../api/client";
import { Button } from "../components/ui/Button";
import { DropScreen, Line } from "../components/DropScreen";

type Phase = "checking" | DropState | "missing" | "offline" | "sent";

/**
 * `/r#<dropId>.<pk>.<label>`: someone (a person, or an agent through brnr-mcp) asked for one
 * secret. It is sealed in this browser to the key in the link, so only whoever made the link can
 * open it; BRNR's server holds it sealed until they take it, at most a day. Opening the page only
 * checks the request is still open; nothing is sent before Send.
 */
export function RequestPage(): React.ReactElement {
  const { hash } = useLocation();
  const navigate = useNavigate();
  const link = useMemo(() => parseRequestLink(hash), [hash]);
  const [phase, setPhase] = useState<Phase>("checking");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const fieldId = useId();

  useEffect(() => {
    if (!link) return;
    let live = true;
    dropStatus(link.dropId).then(
      (s) => live && setPhase(s.kind === "request" ? s.state : "missing"),
      (err: unknown) => live && setPhase((err as { status?: number }).status === 410 ? "missing" : "offline"),
    );
    return () => {
      live = false;
    };
  }, [link]);

  const home = <Button onClick={() => void navigate("/", { replace: true })}>Go to BRNR</Button>;
  if (!link) return <DropScreen title="Request" heading="This link is damaged."><Line>Ask whoever sent it to copy the whole link again.</Line>{home}</DropScreen>;
  if (phase === "checking") return <DropScreen title="Request" heading="Checking the request…" />;
  if (phase === "sent")
    return (
      <DropScreen title="Sent" heading="Sent.">
        <Line>Only whoever made this link can open it. BRNR's server holds it encrypted until they do, at most a day.</Line>
        {home}
      </DropScreen>
    );
  if (phase === "filled" || phase === "done")
    return <DropScreen title="Request" heading="Someone already answered this request."><Line>A request link takes one answer. Ask for a new link if you still need to send something.</Line>{home}</DropScreen>;
  if (phase === "offline")
    return <DropScreen title="Request" heading="Can't reach BRNR."><Line>Check your connection, then reload this page.</Line></DropScreen>;
  if (phase !== "open")
    return <DropScreen title="Request" heading="This request has expired."><Line>Request links last up to a day. Ask for a new one.</Line>{home}</DropScreen>;

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!link || sending || !text) return;
    setSending(true);
    setError("");
    try {
      await putAnswer(link.dropId, sealTo(link.pk, text, { kind: "request", dropId: link.dropId }));
      setText("");
      setPhase("sent");
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 409) setPhase("filled");
      else if (status === 410) setPhase("gone");
      else setError(apiErrorKind(err) === "busy" ? "Too many tries from this network. Wait a minute, then try again." : "Couldn't send it. Check your connection, then try again.");
      setSending(false);
    }
  }

  return (
    <DropScreen title="Request" heading={link.label ? `Someone asked you for: ${link.label}` : "Someone asked you to send something"}>
      <ul className="invite-facts body-text">
        <li>It's encrypted in this browser, so only whoever made this link can read it.</li>
        <li>BRNR doesn't know who made this link. Only send it if you know who asked.</li>
      </ul>
      <form className="drop-form" onSubmit={(e) => void send(e)} noValidate>
        <label htmlFor={fieldId} className="section-label">Your answer</label>
        <textarea
          id={fieldId}
          className="field drop-text"
          value={text}
          maxLength={DROP_MAX_TEXT}
          rows={4}
          onChange={(e) => setText(e.target.value)}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          translate="no"
        />
        <Button type="submit" block icon={<Send size={18} />} loading={sending} aria-disabled={!text || undefined}>
          Send
        </Button>
        <p className="error-text" role="alert">{error}</p>
      </form>
    </DropScreen>
  );
}
