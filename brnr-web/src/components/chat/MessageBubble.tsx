import React, { memo, useEffect, useRef } from "react";
import { AlertCircle, Check, CheckCheck, Eye, Flame, Lock, MoreHorizontal } from "lucide-react";
import { MessageBodyType, sanitizeNickname } from "@brnr/contracts";
import type { ChatMessage } from "../../chat/state";
import { RenderCount } from "../../lib/renderCount";

type Props = {
  msg: ChatMessage;
  mine: boolean;
  /** First / last of a same-sender run: spacing and the tail. */
  isFirst: boolean;
  isLast: boolean;
  /** Our message the contact has seen last (receipts on). */
  seen: boolean;
  showReadReceipts: boolean;
  /** No contact yet: queued messages wait for them to join (D8). */
  waitingForContact: boolean;
  /** One chip per person; the same array while unchanged, so memo holds. */
  reactions: ReadonlyArray<string>;
  senderNickname: string | null;
  /** Received view once: revealed, so the text shows and its 2 s run. */
  revealed: boolean;
  selected: boolean;
  /** Stable callbacks, keyed by id (CQ-3): a bubble re-renders only when its own data changes. */
  onRetry: (clientMessageId: string) => void;
  onDeleteUnsent: (messageId: string) => void;
  onReveal: (messageId: string) => void;
  onOpenActions: (messageId: string, anchor: HTMLElement) => void;
  onSelect: (messageId: string) => void;
  /** The list's shared IntersectionObserver (read receipts). */
  observe: (el: HTMLElement | null) => void;
  /** How far it has burned (0 fresh … 3 nearly ash), and when it goes; null while unsent (L7). */
  step: 0 | 1 | 2 | 3 | null;
  burnsAt: string | null;
  /** On a run's last bubble: when the run's first message burns, if it differs (it goes first). */
  groupBurnsAt: string | null;
};

function radius(mine: boolean, isFirst: boolean, isLast: boolean): React.CSSProperties {
  const B = 18;
  const T = 5;
  return mine
    ? { borderRadius: B, borderStartEndRadius: isFirst ? B : T, borderEndEndRadius: isLast ? T : B }
    : { borderRadius: B, borderStartStartRadius: isFirst ? B : T, borderEndStartRadius: isLast ? T : B };
}

const focusComposer = () => document.querySelector<HTMLElement>('[aria-label="Message input"]')?.focus();
const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** One message as a list item of the log (L5, A11Y-1/2/3). */
function Bubble({
  msg,
  mine,
  isFirst,
  isLast,
  seen,
  showReadReceipts,
  waitingForContact,
  reactions,
  senderNickname,
  revealed,
  selected,
  onRetry,
  onDeleteUnsent,
  onReveal,
  onOpenActions,
  onSelect,
  observe,
  step,
  burnsAt,
  groupBurnsAt,
}: Props): React.ReactElement {
  const firstOfRun = groupBurnsAt !== null && groupBurnsAt !== burnsAt;
  const failed = !!msg.sendFailed;
  const pending = !!msg.pending && mine;
  const queued = !!msg.queued && mine;
  const unreadable = msg.plaintext === null && msg.bodyType === MessageBodyType.E2EE;
  const hiddenViewOnce = !mine && !!msg.burnAfterReading && !revealed && !unreadable;
  const text = hiddenViewOnce ? null : msg.plaintext;
  const nick = !mine && isFirst && senderNickname ? sanitizeNickname(senderNickname) : "";
  // After "reveal" the button is gone: focus goes to the text, not to <body> (2.4.3).
  const bubble = useRef<HTMLDivElement>(null);
  const wasHidden = useRef(hiddenViewOnce);
  useEffect(() => {
    if (wasHidden.current && !hiddenViewOnce && (!document.activeElement || document.activeElement === document.body)) bubble.current?.focus();
    wasHidden.current = hiddenViewOnce;
  }, [hiddenViewOnce]);

  // The state, in words (A11Y-3, A11Y-5): what a sighted person reads from the meta line.
  const state = failed
    ? "Not sent."
    : queued
      ? waitingForContact
        ? "Sends when they join."
        : "Waiting to send."
      : pending
        ? "Sending…"
        : "";

  return (
    <RenderCount id={msg.messageId}>
    <li
      ref={mine ? undefined : observe}
      data-id={msg.messageId}
      data-revealed={revealed || undefined}
      // Our own messages, their receipts and reactions aren't news: only additions from the
      // contact are announced (A11Y-2).
      aria-live={mine ? "off" : undefined}
      className={`msg ${mine ? "msg-mine" : "msg-theirs"}${isFirst ? " msg-first" : ""}`}
      data-selected={selected || undefined}
      onContextMenu={(e) => {
        if (text === null && !mine) return;
        e.preventDefault();
        onOpenActions(msg.messageId, e.currentTarget.querySelector<HTMLElement>(".bubble") ?? e.currentTarget);
      }}
      onKeyDown={(e) => {
        // Shift+F10 and the ContextMenu key open the actions for the message in focus.
        if (hiddenViewOnce) return;
        if ((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu") {
          e.preventDefault();
          onOpenActions(msg.messageId, e.currentTarget.querySelector<HTMLElement>(".bubble") ?? e.currentTarget);
        }
      }}
    >
      <span className="sr-only">{mine ? "You: " : nick ? `Your contact (says they're ${nick}): ` : "Your contact: "}</span>
      {nick && (
        <div className="meta msg-nick" dir="auto" aria-hidden="true">
          {nick}
        </div>
      )}
      {msg.burnAfterReading && (
        <div className="meta msg-flag">
          <Flame size={12} aria-hidden="true" />
          {!mine ? "View once" : msg.burned ? "Burned" : "Not opened yet"}
        </div>
      )}
      <div
        className={["bubble", mine ? "bubble-mine" : "bubble-theirs", unreadable && "bubble-unreadable", failed && "bubble-failed"]
          .filter(Boolean)
          .join(" ")}
        ref={bubble}
        data-step={step ?? undefined}
        tabIndex={revealed ? -1 : undefined}
        style={radius(mine, isFirst, isLast)}
        dir="auto"
        // Touch: a tap selects (O5, UX-7); the action bar above the composer takes over.
        onPointerUp={(e) => {
          if (e.pointerType === "touch" && !hiddenViewOnce) onSelect(msg.messageId);
        }}
      >
        {unreadable && (
          <span className="msg-inline">
            <Lock size={14} aria-hidden="true" />
            {msg.retrying ? "Couldn't read this message. Trying again…" : "Can't read this yet. Waiting for keys…"}
          </span>
        )}
        {hiddenViewOnce && (
          <button type="button" className="link-btn viewonce-reveal" onClick={() => onReveal(msg.messageId)}>
            <Eye size={16} aria-hidden="true" />
            Show message. It burns 2 seconds after.
          </button>
        )}
        {text !== null && !unreadable && <span className="msg-text">{text}</span>}
        {state && <span className="sr-only"> {state}</span>}
      </div>

      {failed && (
        <span className="error-text msg-inline msg-failed" aria-hidden={false}>
          <AlertCircle size={12} aria-hidden="true" />
          {msg.failReason === "view_once"
            ? "Not sent. View once can't wait for your contact to join."
            : msg.failReason === "full"
              ? "Not sent. Up to 20 messages can wait for your contact."
              : "Not sent"}
          {msg.clientMessageId && msg.failReason !== "view_once" && (
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                onRetry(msg.clientMessageId!);
                focusComposer();
              }}
            >
              Retry
            </button>
          )}
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              onDeleteUnsent(msg.messageId);
              focusComposer();
            }}
          >
            Delete
          </button>
        </span>
      )}
      {(queued || pending) && (
        <span className="meta msg-inline" aria-hidden="true">
          {pending ? "Sending…" : waitingForContact ? "Sends when they join" : "Waiting to send"}
        </span>
      )}

      {reactions.length > 0 && (
        <div className="msg-reactions" aria-live="off">
          <span className="sr-only">Reactions: </span>
          {reactions.map((emoji, i) => (
            <span key={i} className="reaction-chip">
              {emoji}
            </span>
          ))}
        </div>
      )}

      <div className="msg-meta" aria-live="off">
        {/* Sent time first, then when it burns: two times, never side by side unexplained. */}
        {isLast && <span className="meta num">{time(msg.createdAt)}</span>}
        {step !== null && (
          // Every bubble, both sides (UX-5): four bars that empty, by shape as well as colour.
          <span className="burn-glyph" data-step={step} title={burnsAt ? `Burns at ${burnsAt}` : undefined}>
            <span aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </span>
            {/* In words once per run of messages (the last), so a screen reader isn't told every time. */}
            {/* One node whose class changes at step 3, so the log never sees an addition. */}
            {isLast && (
              <span className={step === 3 ? "meta" : "sr-only"}>
                {firstOfRun ? "Burns from " : "Burns at "}
                {groupBurnsAt ?? burnsAt}
              </span>
            )}
          </span>
        )}
        {isLast && showReadReceipts && mine && !failed && (
          // Text, not an aria-label on a span (A11Y-5); mounted once, then only its text changes.
          <span className="meta receipt">
            {pending || queued ? null : seen ? <CheckCheck size={12} aria-hidden="true" /> : <Check size={12} aria-hidden="true" />}
            <span className="sr-only">{pending || queued ? "" : seen ? "Seen" : "Sent"}</span>
          </span>
        )}
        {!hiddenViewOnce && (text !== null || mine) && (
          <button
            type="button"
            className="msg-actions-btn"
            aria-haspopup="menu"
            aria-label="Message actions"
            onClick={(e) => onOpenActions(msg.messageId, e.currentTarget)}
          >
            <MoreHorizontal size={16} aria-hidden="true" />
          </button>
        )}
      </div>
    </li>
    </RenderCount>
  );
}

export const MessageBubble = memo(Bubble);
