import React, { useEffect, useId, useRef, useState } from "react";
import { Bell, Copy, QrCode as QrIcon, Share2, TriangleAlert } from "lucide-react";
import type { ChatTtlOption } from "@brnr/contracts";
import { Button } from "../ui/Button";
import { QrCode } from "../ui/QrCode";
import { formatChatCode } from "../../lib/chatCode";
import type { NotifyState } from "../../lib/joinAlert";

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
 * The QR sits behind a button at every width: one that shows by default can be read from
 * across a room or out of a screen share, and whoever opens it first gets the seat.
 */
export function CodeCard({ chatId, chatTtl, link, onShare, onCopyLink, notify, onNotify }: Props): React.ReactElement {
  const [qrOpen, setQrOpen] = useState(false);
  const qrId = useId();
  // The opt-in button goes once answered: focus moves to the answer, not to <body>.
  const answer = useRef<HTMLParagraphElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current && notify !== "off") answer.current?.focus();
  }, [notify]);
  return (
    <section className="card code-card" aria-labelledby={`${qrId}-t`}>
      <h2 id={`${qrId}-t`} className="section-label">Your code</h2>
      <p className="mono code-card-code" translate="no" data-code>
        {formatChatCode(chatId)}
      </p>
      {link ? (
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
      ) : (
        <p className="helper" role="status">Preparing your link…</p>
      )}
      {/* The header already says it's waiting (loupe #8: every line here costs a short phone). */}
      {chatTtl === "session" && <p className="helper">Keep this tab open until they join.</p>}
      <p className="helper code-card-warn">
        <TriangleAlert size={16} aria-hidden="true" />
        <span>The first person to join with this link gets the seat. Send it to one person.</span>
      </p>
      {notify === "off" && (
        <Button
          variant="text"
          icon={<Bell size={16} />}
          onClick={() => {
            asked.current = true;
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
        {notify === "blocked" && (
          <p ref={answer} tabIndex={-1} className="helper">Notifications are off for BRNR in this browser.</p>
        )}
      </div>
    </section>
  );
}
