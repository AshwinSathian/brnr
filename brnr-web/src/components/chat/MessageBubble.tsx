import React, { memo, useCallback, useEffect, useId, useLayoutEffect, useRef } from "react";
import { AlertCircle, Check, CheckCheck, Eye, Flame, Lock, MoreHorizontal } from "lucide-react";
import { MessageBodyType, sanitizeNickname } from "@brnr/contracts";
import type { ChatMessage } from "../../chat/state";
import { RenderCount } from "../../lib/renderCount";
import { coarsePointer } from "../../lib/pointer";
import { Linkified } from "./Linkified";
import { isEmojiOnly } from "./logModel";

type Props = {
  msg: ChatMessage;
  mine: boolean;
  /** First / last of a same-sender run: spacing and the tail. */
  isFirst: boolean;
  isLast: boolean;
  /** Our message the contact has read, or read past (receipts on). */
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
  /** "at 7:25 AM", "tomorrow at 7:25 AM": endsAtLabel's phrase (ZA11Y-4). */
  burnsAt: string | null;
  /** On a run's last bubble: when, and how far, the run's first message burns (it goes first). */
  groupStep: 0 | 1 | 2 | 3 | null;
  groupBurnsAt: string | null;
};

const focusComposer = () => document.querySelector<HTMLElement>('[aria-label="Message input"]')?.focus();
// One formatter for every bubble (ZCQ-2); "7:24 AM", not "07:24 AM" (ZUX-8).
const HM = new Intl.DateTimeFormat([], { hour: "numeric", minute: "2-digit" });
const time = (iso: string) => HM.format(new Date(iso));

/**
 * A focused message is going (a view once burned): focus moves to the next message's actions,
 * else the one before, else the composer, never to <body> (ZA11Y-3). Not to the composer on
 * touch: that would pop the keyboard over the log.
 */
function keepFocus(li: HTMLElement) {
  const btn = (el: Element | null) => el?.querySelector<HTMLElement>(".msg-actions-btn");
  let next: Element | null = li.nextElementSibling;
  while (next && !btn(next)) next = next.nextElementSibling;
  let prev: Element | null = li.previousElementSibling;
  while (prev && !btn(prev)) prev = prev.previousElementSibling;
  const to = btn(next) ?? btn(prev);
  if (to) to.focus();
  else if (!coarsePointer()) focusComposer();
}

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
  groupStep,
  groupBurnsAt,
}: Props): React.ReactElement {
  const firstOfRun = groupBurnsAt !== null && groupBurnsAt !== burnsAt;
  // The glyph shows once per run, on its last bubble, for the run's first message (ZUX-4).
  const glyphStep = groupStep ?? step;
  const burnWords = firstOfRun ? `Burns from ${groupBurnsAt.replace(/^at /, "")}` : burnsAt ? `Burns ${burnsAt}` : "";
  const textId = useId();
  const touched = useRef(false);
  const failed = !!msg.sendFailed;
  const pending = !!msg.pending && mine;
  const queued = !!msg.queued && mine;
  const unreadable = msg.plaintext === null && msg.bodyType === MessageBodyType.E2EE;
  // A burned view once: a text-free ash line keeps its place (the text is gone from state).
  const ash = !!msg.burned;
  const hiddenViewOnce = !mine && !!msg.burnAfterReading && !revealed && !unreadable && !ash;
  const text = hiddenViewOnce || ash ? null : msg.plaintext;
  const emoji = !unreadable && isEmojiOnly(text);
  const nick = !mine && isFirst && senderNickname ? sanitizeNickname(senderNickname) : "";
  // After "reveal" the button is gone: focus goes to the text, not to <body> (2.4.3).
  const bubble = useRef<HTMLDivElement>(null);
  const wasHidden = useRef(hiddenViewOnce);
  useEffect(() => {
    if (wasHidden.current && !hiddenViewOnce && (!document.activeElement || document.activeElement === document.body)) bubble.current?.focus();
    wasHidden.current = hiddenViewOnce;
  }, [hiddenViewOnce]);
  // Leaving while focus is inside (a burned view once): keep the keyboard user's place. A
  // layout cleanup runs before React removes the node, so its neighbours are still there.
  const item = useRef<HTMLLIElement>(null);
  const itemRef = useCallback(
    (el: HTMLLIElement | null) => {
      item.current = el;
      if (!mine) observe(el);
    },
    [mine, observe],
  );
  useLayoutEffect(() => {
    const li = item.current;
    return () => {
      if (li && li.contains(document.activeElement)) keepFocus(li);
    };
  }, []);
  // Burned in place (the ash line has no controls): the same move, so focus never rests on ash.
  useLayoutEffect(() => {
    const li = item.current;
    if (ash && li && li.contains(document.activeElement)) keepFocus(li);
  }, [ash]);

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
      ref={itemRef}
      data-id={msg.messageId}
      data-revealed={revealed || undefined}
      // Our own messages, their receipts and reactions aren't news: only additions from the
      // contact are announced (A11Y-2).
      aria-live={mine ? "off" : undefined}
      className={`msg ${mine ? "msg-mine" : "msg-theirs"}${isFirst ? " msg-first" : ""}`}
      data-selected={selected || undefined}
      data-pending={pending || queued || undefined}
      onContextMenu={(e) => {
        if (ash || (text === null && !mine)) return;
        e.preventDefault();
        onOpenActions(msg.messageId, e.currentTarget.querySelector<HTMLElement>(".bubble") ?? e.currentTarget);
      }}
      onKeyDown={(e) => {
        // Shift+F10 and the ContextMenu key open the actions for the message in focus.
        if (hiddenViewOnce || ash) return;
        if ((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu") {
          e.preventDefault();
          onOpenActions(msg.messageId, e.currentTarget.querySelector<HTMLElement>(".bubble") ?? e.currentTarget);
        }
      }}
    >
      <span className="sr-only">{mine ? "You: " : nick ? `Them (says they're ${nick}): ` : "Them: "}</span>
      {nick && (
        <div className="meta msg-nick" dir="auto" aria-hidden="true">
          {nick}
        </div>
      )}
      {msg.burnAfterReading && !ash && (
        <div className="meta msg-flag">
          <Flame size={12} aria-hidden="true" />
          {mine ? "View once · not opened yet" : "View once"}
        </div>
      )}
      <div className="msg-body">
      <div
        className={["bubble", mine ? "bubble-mine" : "bubble-theirs", unreadable && "bubble-unreadable", failed && "bubble-failed", ash && "bubble-ash"]
          .filter(Boolean)
          .join(" ")}
        ref={bubble}
        data-step={ash ? undefined : (step ?? undefined)}
        data-emoji={emoji || undefined}
        tabIndex={revealed ? -1 : undefined}
        dir="auto"
        // Touch: a tap selects (O5, UX-7); the action bar above the composer takes over. On the
        // click, after the tap's compatibility mousedown, so the bar's focus sticks (ZA11Y-7).
        onPointerUp={(e) => {
          touched.current = e.pointerType === "touch";
        }}
        onClick={() => {
          if (touched.current && !hiddenViewOnce) onSelect(msg.messageId);
          touched.current = false;
        }}
      >
        {unreadable && (
          <span className="msg-inline">
            <Lock size={14} aria-hidden="true" />
            {msg.retrying
              ? "Couldn't read this message. Trying again…"
              : msg.unreadable
                ? mine
                  ? "Sent before this page reloaded. It can't be shown again."
                  : "Couldn't decrypt this message."
                : "Can't read this yet. Waiting for keys…"}
          </span>
        )}
        {hiddenViewOnce && (
          <button type="button" className="link-btn viewonce-reveal" onClick={() => onReveal(msg.messageId)}>
            <Eye size={16} aria-hidden="true" />
            Show message. It burns 2 seconds after.
          </button>
        )}
        {ash && (
          <span className="msg-inline">
            <Flame size={14} aria-hidden="true" />
            {mine ? "Opened · burned" : "View once · burned"}
          </span>
        )}
        {text !== null && !unreadable && (
          // A revealed view once is read by the focus move; the log doesn't say it again (ZA11Y-3).
          <span id={textId} className="msg-text" aria-live={!mine && msg.burnAfterReading ? "off" : undefined}>
            <Linkified text={text} />
          </span>
        )}
        {state && <span className="sr-only"> {state}</span>}
      </div>
        {/* Beside the bubble, not under it: on a pointer it shows on hover and takes no row. */}
        {!hiddenViewOnce && !ash && (text !== null || mine) && (
          <button
            type="button"
            className="msg-actions-btn"
            aria-haspopup="menu"
            aria-label="Message actions"
            // Which message, for a list of buttons out of context (ZA11Y-5).
            aria-describedby={text !== null && !unreadable ? textId : undefined}
            onClick={(e) => onOpenActions(msg.messageId, e.currentTarget)}
          >
            <MoreHorizontal size={16} aria-hidden="true" />
          </button>
        )}
      </div>

      {failed && (
        <span className="error-text msg-inline msg-failed" aria-hidden={false}>
          <AlertCircle size={12} aria-hidden="true" />
          {msg.failReason === "view_once"
            ? "Not sent. View once can't wait for them to join."
            : msg.failReason === "full"
              ? "Not sent. Up to 20 messages can wait for them."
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

      {isLast && (
      <div className="msg-meta" aria-live="off">
        {/* Sent time first, then when it burns: two times, never side by side unexplained. */}
        <span className="meta num">{time(msg.createdAt)}</span>
        {glyphStep !== null && !ash && (
          // Once per run, both sides (UX-5, ZUX-4): a ring that empties clockwise. In words too,
          // for screen readers; shown at step 3.
          <span className="burn-glyph" data-step={glyphStep} title={burnWords || undefined}>
            {/* A ring that empties a quarter a step, by shape as well as colour. */}
            <svg aria-hidden="true" className="burn-ring" viewBox="0 0 12 12" width="12" height="12">
              <circle className="burn-ring-track" cx="6" cy="6" r="4.5" />
              <circle className="burn-ring-fill" cx="6" cy="6" r="4.5" pathLength="4" />
            </svg>
            {/* One node whose class changes at step 3, so the log never sees an addition. */}
            <span className={glyphStep === 3 ? "meta" : "sr-only"}>{burnWords}</span>
          </span>
        )}
        {showReadReceipts && mine && !failed && (
          // Text, not an aria-label on a span (A11Y-5); mounted once, then only its text changes.
          <span className="meta receipt">
            {pending || queued ? null : seen ? <CheckCheck size={12} aria-hidden="true" /> : <Check size={12} aria-hidden="true" />}
            <span className="sr-only">{pending || queued ? "" : seen ? "Seen" : "Sent"}</span>
          </span>
        )}
      </div>
      )}
    </li>
    </RenderCount>
  );
}

export const MessageBubble = memo(Bubble);
