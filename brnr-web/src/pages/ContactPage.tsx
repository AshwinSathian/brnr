import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { MessageCircle } from "lucide-react";
import { KNOCK_NOTE_MAX, parseAliasLink, type ChatTtlOption } from "@brnr/contracts";
import { createChat } from "../api/chats";
import { dropStatus } from "../api/drops";
import { apiErrorKind } from "../api/client";
import { Button } from "../components/ui/Button";
import { RadioGroup } from "../components/ui/RadioGroup";
import { DropScreen, Line } from "../components/DropScreen";
import { savePending } from "../lib/links";
import { openChat } from "../lib/openChat";
import { createProof } from "../lib/turnstile";
import { burnLine, TTL_LABEL } from "../lib/ttlCopy";

/** "Until you both leave" would end before they open it: they may answer hours later. */
const TTLS: ChatTtlOption[] = ["1h", "4h", "24h"];

type Phase = "checking" | "open" | "paused" | "gone" | "offline";

/**
 * `/a#<dropId>.<pk>`, a contact link: someone put it in a bio or a listing. Starting here makes
 * an ordinary chat (Turnstile and the day's cap apply); once its invite exists, the chat page
 * seals it, with the note, to the key in this link and knocks (lib/useKnock). The owner's BRNR
 * opens the knock and joins through the normal invite page. Nothing is sent before Start.
 */
export function ContactPage(): React.ReactElement {
  const { hash } = useLocation();
  const navigate = useNavigate();
  const link = useMemo(() => parseAliasLink(hash), [hash]);
  const [phase, setPhase] = useState<Phase>("checking");
  const [note, setNote] = useState("");
  const [ttl, setTtl] = useState<ChatTtlOption>("24h");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);
  const challengeRef = useRef<HTMLDivElement>(null);
  const noteId = useId();

  useEffect(() => {
    if (!link) return;
    let live = true;
    dropStatus(link.dropId).then(
      (s) => live && setPhase(s.kind !== "alias" ? "gone" : s.state === "paused" ? "paused" : s.state === "open" ? "open" : "gone"),
      (err: unknown) => live && setPhase((err as { status?: number }).status === 410 ? "gone" : "offline"),
    );
    return () => {
      live = false;
    };
  }, [link]);

  const home = <Button onClick={() => void navigate("/", { replace: true })}>Go to BRNR</Button>;
  if (!link) return <DropScreen title="Contact link" heading="This link is damaged."><Line>Copy the whole link again.</Line>{home}</DropScreen>;
  if (phase === "checking") return <DropScreen title="Contact link" heading="Checking the link…" />;
  if (phase === "paused")
    return <DropScreen title="Contact link" heading="This contact link is paused."><Line>Its owner isn't taking new chats right now. Try again later.</Line>{home}</DropScreen>;
  if (phase === "gone")
    return <DropScreen title="Contact link" heading="This contact link is closed."><Line>Its owner closed it, or it hasn't been used in 30 days.</Line>{home}</DropScreen>;
  if (phase === "offline")
    return <DropScreen title="Contact link" heading="Can't reach BRNR."><Line>Check your connection, then reload this page.</Line></DropScreen>;

  async function start(e: React.FormEvent) {
    e.preventDefault();
    if (!link || starting) return;
    setStarting(true);
    setError("");
    try {
      const chatId = await createChat(ttl, await createProof(challengeRef.current!, setAsking));
      await savePending({ chatId, dropId: link.dropId, pk: link.pk, note: note.trim() });
      openChat(navigate, chatId);
    } catch (err) {
      const { code, message } = (err ?? {}) as { code?: string; message?: string };
      setError(
        message === "TURNSTILE" || code === "CHALLENGE"
          ? "Couldn't confirm a person is starting this chat. Reload the page, then try again."
          : apiErrorKind(err) === "busy"
            ? "BRNR is busy. Wait a minute, then try again."
            : "Couldn't start the chat. Check your connection, then try again.",
      );
      setStarting(false);
    }
  }

  return (
    <DropScreen title="Contact link" heading="Start a private chat with whoever shared this link">
      <ul className="invite-facts body-text">
        <li>They get a notice and join when they open it. You don't share a number or an account.</li>
        <li>Messages are end-to-end encrypted, and the chat ends within a day.</li>
      </ul>
      <form className="drop-form" onSubmit={(e) => void start(e)} noValidate>
        <label htmlFor={noteId} className="section-label">First message (optional)</label>
        <textarea
          id={noteId}
          className="field drop-text"
          value={note}
          maxLength={KNOCK_NOTE_MAX}
          rows={3}
          placeholder="Say who you are and what it's about"
          onChange={(e) => setNote(e.target.value)}
        />
        <RadioGroup
          className="ttl-fuse"
          legend="Messages burn after"
          value={ttl}
          onChange={setTtl}
          options={TTLS.map((o) => ({ value: o, label: TTL_LABEL[o] }))}
        />
        <p className="helper" aria-live="polite">{burnLine(ttl)}</p>
        <Button type="submit" block icon={<MessageCircle size={18} />} loading={starting}>
          Start the chat
        </Button>
        <div className="start-challenge" data-asking={asking || undefined}>
          {asking && <p className="helper" role="status">One quick check: tick the box to start your chat.</p>}
          <div ref={challengeRef} />
        </div>
        <p className="error-text" role="alert">{error}</p>
      </form>
    </DropScreen>
  );
}
