import React, { useEffect, useId, useRef, useState } from "react";
import { Bell, Copy, QrCode as QrIcon, Share2, TriangleAlert } from "lucide-react";
import type { ChatTtlOption } from "@brnr/contracts";
import { Button } from "../ui/Button";
import { QrCode } from "../ui/QrCode";
import { formatChatCode } from "../../lib/chatCode";
import type { NotifyState } from "../../lib/joinAlert";

const SLOW_LINK_MS = 10_000;

type Props = {
  chatId: string;
  chatTtl: ChatTtlOption | null;
  /** The invite link, null until the server holds the chat's bundle. */
  link: string | null;
  onShare: () => void;
  onCopyLink: () => void;
  notify: NotifyState;
  onNotify: () => void;
};

/**
 * The waiting room's card (L3, Appendix C): pinned above the log until the other seat fills.
 * It leads with the link, because only the link can join; the code comes last, so whoever
 * gets the link can check it's the right one. The QR sits behind a button at every width: one
 * that shows by default can be read from across a room or out of a screen share, and whoever
 * opens it first gets the seat.
 */
export function CodeCard({ chatId, chatTtl, link, onShare, onCopyLink, notify, onNotify }: Props): React.ReactElement {
  const [qrOpen, setQrOpen] = useState(false);
  const qrId = useId();
  // The opt-in button goes once answered: focus moves to the answer, not to <body>.
  const answer = useRef<HTMLParagraphElement>(null);
  const [asked, setAsked] = useState(false);
  // A link that takes this long is held up by the connection (the server must ack the bundle).
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (link) return;
    const t = setTimeout(() => setSlow(true), SLOW_LINK_MS);
    return () => clearTimeout(t);
  }, [link]);
  useEffect(() => {
    if (asked && notify !== "off") answer.current?.focus();
  }, [asked, notify]);
  return (
    <section className="card code-card" aria-labelledby={`${qrId}-t`}>
      <h2 id={`${qrId}-t`} className="code-card-title">Send this link to one person</h2>
      {/* Mounted throughout, so the link's arrival is announced. */}
      <p className={link ? "sr-only" : "helper"} role="status">
        {link ? "Link ready." : slow ? "Still preparing your link. Check your connection." : "Preparing your link…"}
      </p>
      {link && (
        <>
          <div className="start-row">
            <Button icon={<Share2 size={16} />} onClick={onShare}>Share link</Button>
            <Button variant="secondary" icon={<Copy size={16} />} onClick={onCopyLink}>Copy link</Button>
          </div>
          <button
            type="button"
            className="link-btn qr-toggle"
            aria-expanded={qrOpen}
            aria-controls={qrId}
            onClick={() => setQrOpen((v) => !v)}
          >
            <QrIcon size={16} aria-hidden="true" />
            {qrOpen ? "Hide QR code" : "Show QR code"}
          </button>
          <div id={qrId} className="qr-wrap" data-open={qrOpen}>
            <QrCode text={link} label="QR code of the invite link" />
          </div>
        </>
      )}
      {/* The header already says it's waiting (loupe #8: every line here costs a short phone). */}
      {chatTtl === "session" && <p className="helper">Keep this tab open until they join.</p>}
      <p className="helper code-card-warn">
        <TriangleAlert size={16} aria-hidden="true" />
        <span>Whoever opens it first gets the seat. The code on its own won't let them in.</span>
      </p>
      {notify === "off" && (
        <Button
          variant="text"
          icon={<Bell size={16} />}
          onClick={() => {
            setAsked(true);
            onNotify();
          }}
        >
          Tell me when they join
        </Button>
      )}
      {/* Focus moves here, so it's read once without a live region. */}
      <div>
        {notify === "on" && (
          <p ref={answer} tabIndex={-1} className="helper">
            We'll tell you when they join. This works while this tab stays open; phones may pause it.
          </p>
        )}
        {/* Only as the answer to asking here: a browser that blocked BRNR long ago isn't news. */}
        {notify === "blocked" && asked && (
          <p ref={answer} tabIndex={-1} className="helper">Notifications are off for BRNR in this browser.</p>
        )}
      </div>
      <p className="helper">
        They'll see the code{" "}
        <code className="mono code-card-code" translate="no" data-code>
          {formatChatCode(chatId)}
        </code>
        .
      </p>
    </section>
  );
}
