import React, { useEffect, useId, useRef, useState } from "react";
import { Check, CheckCheck, Copy, Flag, Flame, Lock, Trash2, AlertCircle } from "lucide-react";
import { Menu, MenuItem, MenuSeparator } from "../ui/Menu";
import { MessageBodyType, sanitizeNickname } from "@brnr/contracts";
import type { ChatMessage } from "../../chat/state";
import { VIEW_ONCE_MS, viewOnceCanStart } from "../../lib/viewOnce";

const REACTION_EMOJIS = ['🔥', '❤️', '😂', '💀', '👁️'] as const;

type Props = {
  msg: ChatMessage;
  mine: boolean;
  isFirst?: boolean;  // first message in a same-sender group
  isLast?: boolean;   // last message in a same-sender group (show tail + time)
  showTime?: boolean; // explicit override — defaults to isLast
  peerSeenMessageId: string | null;
  onDelete?: (messageId: string) => void;
  /** Send a Not sent message again. */
  onRetry?: (clientMessageId: string) => void;
  /** No contact yet: queued messages wait for them to join (D8). */
  waitingForContact?: boolean;
  /** Report this (received) message. */
  onReport?: (messageId: string) => void;
  onBurn?: (messageId: string) => void;
  onReadReceipt?: (messageId: string) => void;
  showReadReceipts: boolean;
  reactions?: string[];
  onReact?: (emoji: string) => void;
  /** Chat-scoped nickname the sender set for themselves, shown above the first bubble of a peer's group. */
  senderNickname?: string | null;
};

/** 18px corners with a 5px tail on the sender's side; logical, so RTL mirrors it. */
function bubbleRadius(mine: boolean, isFirst: boolean, isLast: boolean): React.CSSProperties {
  const B = 18;
  const T = 5;
  return mine
    ? { borderRadius: B, borderStartEndRadius: isFirst ? B : T, borderEndEndRadius: isLast ? T : B }
    : { borderRadius: B, borderStartStartRadius: isFirst ? B : T, borderEndStartRadius: isLast ? T : B };
}

/** The buttons that pressed this unmount with it; keep keyboard focus somewhere useful. */
function focusComposer(): void {
  document.querySelector<HTMLElement>('[aria-label="Message input"]')?.focus();
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function ReadReceipt({
  messageId,
  peerSeenMessageId,
}: {
  messageId: string;
  peerSeenMessageId: string | null;
}): React.ReactElement {
  const seen = peerSeenMessageId === messageId;
  return (
    <span className="meta receipt" aria-label={seen ? "Seen" : "Sent"}>
      {seen ? <CheckCheck size={12} aria-hidden="true" /> : <Check size={12} aria-hidden="true" />}
    </span>
  );
}

export function MessageBubble({
  msg,
  mine,
  isFirst = true,
  isLast = true,
  showTime,
  peerSeenMessageId,
  onDelete,
  onRetry,
  waitingForContact = false,
  onReport,
  onBurn,
  onReadReceipt,
  showReadReceipts,
  reactions,
  onReact,
  senderNickname = null,
}: Props): React.ReactElement | null {
  const shouldShowTime = showTime ?? isLast;
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const textId = useId();
  const bubbleRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const pressing = useRef(false);
  const hasCalledReceipt = useRef(false);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // View once (D13): the 2 s timer runs only while the text is readable, at least half
  // the bubble is on screen and the page is visible.
  useEffect(() => {
    if (!msg.burnAfterReading || mine || msg.plaintext === null) return;
    const el = bubbleRef.current;
    if (!el) return;
    let ratio = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = () => {
      const go = viewOnceCanStart({ plaintext: msg.plaintext, visibleRatio: ratio, hidden: document.hidden });
      if (go && !timer) timer = setTimeout(() => onBurn?.(msg.messageId), VIEW_ONCE_MS);
      if (!go && timer) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const obs = new IntersectionObserver(
      ([entry]) => {
        ratio = entry.intersectionRatio;
        check();
      },
      { threshold: [0, 0.5, 1] },
    );
    obs.observe(el);
    document.addEventListener("visibilitychange", check);
    return () => {
      obs.disconnect();
      document.removeEventListener("visibilitychange", check);
      if (timer) clearTimeout(timer);
    };
  }, [msg.burnAfterReading, msg.plaintext, mine, msg.messageId, onBurn]);

  // Send read receipt when bubble enters view
  useEffect(() => {
    if (mine || hasCalledReceipt.current || !onReadReceipt) return;
    const el = bubbleRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !hasCalledReceipt.current) {
          hasCalledReceipt.current = true;
          onReadReceipt(msg.messageId);
          obs.disconnect();
        }
      },
      { threshold: 0.5 },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [mine, msg.messageId, onReadReceipt]);

  // Clear long-press timer on unmount
  useEffect(() => {
    return () => {
      if (longPressTimer.current) clearTimeout(longPressTimer.current);
    };
  }, []);

  const displayText = msg.plaintext ?? null;
  const failed = !!msg.sendFailed;
  const pending = !!msg.pending && mine;
  const queued = !!msg.queued && mine;
  const decryptFailed = msg.plaintext === null && msg.bodyType === MessageBodyType.E2EE;

  const radius = bubbleRadius(mine, isFirst, isLast);
  const canDelete = mine && !!onDelete;
  const canReport = !mine && !!onReport;
  const hasMenu = !!onReact || !!displayText || canDelete || canReport;

  // Open only after the press ends: a popover shown while a finger or button is down is
  // light-dismissed by the release, and the release could land on an item.
  const openMenu = () => {
    if (!hasMenu) return;
    const show = () => setTimeout(() => setMenuOpen(true), 0);
    if (!pressing.current) return show();
    const done = () => {
      window.removeEventListener("pointerup", done);
      window.removeEventListener("pointercancel", done);
      show();
    };
    window.addEventListener("pointerup", done);
    window.addEventListener("pointercancel", done);
  };

  const handleLongPress = {
    onPointerDown: () => {
      pressing.current = true;
      const release = () => {
        pressing.current = false;
        window.removeEventListener("pointerup", release, true);
        window.removeEventListener("pointercancel", release, true);
      };
      window.addEventListener("pointerup", release, true);
      window.addEventListener("pointercancel", release, true);
      longPressTimer.current = setTimeout(openMenu, 500);
    },
    onPointerCancel: () => {
      if (longPressTimer.current) {
        clearTimeout(longPressTimer.current);
        longPressTimer.current = null;
      }
    },
    onPointerUp: () => {
      if (longPressTimer.current) {
        clearTimeout(longPressTimer.current);
        longPressTimer.current = null;
      }
    },
    onPointerLeave: () => {
      if (longPressTimer.current) {
        clearTimeout(longPressTimer.current);
        longPressTimer.current = null;
      }
    },
  };

  return (
    <div
      ref={bubbleRef}
      className={`msg ${mine ? "msg-mine" : "msg-theirs"}`}
      style={{ marginBlockStart: isFirst ? "var(--msg-gap-ungrouped)" : "var(--msg-gap-grouped)" }}
    >
      {!mine && isFirst && senderNickname && sanitizeNickname(senderNickname) && (
        <div className="meta msg-nick" dir="auto">
          {sanitizeNickname(senderNickname)}
        </div>
      )}
      {msg.burnAfterReading && (
        <div className="meta msg-flag">
          <Flame size={12} aria-hidden="true" />
          {!mine ? "View once" : msg.burned ? "Burned" : "Not opened yet"}
        </div>
      )}

      <div
        ref={anchorRef}
        onContextMenu={(e) => {
          if (!hasMenu) return;
          e.preventDefault();
          openMenu();
        }}
        {...handleLongPress}
        className={[
          "bubble",
          mine ? "bubble-mine" : "bubble-theirs",
          decryptFailed && "bubble-unreadable",
          failed && "bubble-failed",
        ].filter(Boolean).join(" ")}
        style={radius}
      >
        {decryptFailed && (
          <span className="msg-inline">
            <Lock size={14} aria-hidden="true" />
            {msg.retrying ? "Couldn't read this message. Trying again…" : "Can't read this yet. Waiting for keys…"}
          </span>
        )}
        {!decryptFailed && displayText && <span id={textId}>{displayText}</span>}
      </div>

      {failed && (
        <span className="error-text msg-inline msg-failed">
          <AlertCircle size={12} aria-hidden="true" />
          {msg.failReason === "view_once"
            ? "Not sent. View once can't wait for your contact to join."
            : msg.failReason === "full"
              ? "Not sent. Up to 20 messages can wait for your contact."
              : "Not sent"}
          {onRetry && msg.clientMessageId && msg.failReason !== "view_once" && (
            <button
              type="button"
              className="link-btn"
              aria-describedby={textId}
              onClick={() => {
                onRetry(msg.clientMessageId!);
                focusComposer();
              }}
            >
              Retry
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              className="link-btn"
              aria-describedby={textId}
              onClick={() => {
                onDelete(msg.messageId);
                focusComposer();
              }}
            >
              Delete
            </button>
          )}
        </span>
      )}
      {queued && <span className="meta msg-inline">{waitingForContact ? "Sends when they join" : "Waiting to send"}</span>}
      {pending && <span className="meta msg-inline">Sending…</span>}

      {reactions && reactions.length > 0 && (
        <div className="msg-reactions">
          {reactions.map((emoji, i) => (
            <span key={i} className="reaction-chip">{emoji}</span>
          ))}
        </div>
      )}

      {shouldShowTime && (
        <div className="msg-meta">
          <span className="meta num">{formatTime(msg.createdAt)}</span>
          {showReadReceipts && mine && !pending && !queued && !failed && (
            <ReadReceipt messageId={msg.messageId} peerSeenMessageId={peerSeenMessageId} />
          )}
        </div>
      )}

      {hasMenu && (
        <Menu
          id={menuId}
          label="Message actions"
          open={menuOpen}
          onOpenChange={setMenuOpen}
          anchorRef={anchorRef}
          align={mine ? "end" : "start"}
        >
          {onReact && (
            <div className="menu-reactions" role="group" aria-label="Reactions">
              {REACTION_EMOJIS.map((emoji) => (
                <MenuItem
                  key={emoji}
                  className="menu-reaction"
                  aria-label={`React with ${emoji}`}
                  onSelect={() => onReact(emoji)}
                >
                  {emoji}
                </MenuItem>
              ))}
            </div>
          )}
          {displayText && (
            <MenuItem icon={<Copy size={16} />} onSelect={() => void navigator.clipboard.writeText(displayText)}>
              Copy text
            </MenuItem>
          )}
          {(canDelete || canReport) && <MenuSeparator />}
          {/* Report isn't destructive (UX-19); the destructive item comes last. */}
          {canReport && (
            <MenuItem icon={<Flag size={16} />} onSelect={() => onReport!(msg.messageId)}>
              Report
            </MenuItem>
          )}
          {canDelete && (
            <MenuItem icon={<Trash2 size={16} />} danger onSelect={() => onDelete!(msg.messageId)}>
              Delete for both
            </MenuItem>
          )}
        </Menu>
      )}
    </div>
  );
}
