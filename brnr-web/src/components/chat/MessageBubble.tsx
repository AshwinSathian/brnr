import React, { useEffect, useId, useRef, useState } from "react";
import { Check, CheckCheck, Copy, Flag, Flame, Lock, Trash2, AlertCircle } from "lucide-react";
import { Menu, MenuItem, MenuSeparator } from "../ui/Menu";
import { MessageBodyType } from "@brnr/contracts";
import type { DecryptedMessage } from "../../hooks/useChatSession";

const REACTION_EMOJIS = ['🔥', '❤️', '😂', '💀', '👁️'] as const;

type Props = {
  msg: DecryptedMessage;
  mine: boolean;
  isFirst?: boolean;  // first message in a same-sender group
  isLast?: boolean;   // last message in a same-sender group (show tail + time)
  showTime?: boolean; // explicit override — defaults to isLast
  peerSeenMessageId: string | null;
  onDelete?: (messageId: string) => void;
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
  const [burned, setBurned] = useState(false);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const pressing = useRef(false);
  const hasCalledReceipt = useRef(false);
  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Burn after reading: if this is a received message with burnAfterReading, trigger burn after view
  useEffect(() => {
    if (!msg.burnAfterReading || mine || burned) return;
    const timer = setTimeout(() => {
      setBurned(true);
      onBurn?.(msg.messageId);
    }, 2000);
    return () => clearTimeout(timer);
  }, [msg.burnAfterReading, mine, burned, msg.messageId, onBurn]);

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

  if (burned) return null;

  const displayText = msg.plaintext ?? null;
  const failed = !!msg.sendFailed;
  const pending = !!msg.pending && mine;
  const decryptFailed = !msg.plaintext && msg.bodyType === MessageBodyType.E2EE;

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
      {!mine && isFirst && senderNickname && <div className="meta msg-nick">{senderNickname}</div>}
      {msg.burnAfterReading && (
        <div className="meta msg-flag">
          <Flame size={12} aria-hidden="true" />
          {mine ? "Burn after reading" : "Burns after reading"}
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
            Can't read this yet. Waiting for keys…
          </span>
        )}
        {!decryptFailed && displayText && <span>{displayText}</span>}
      </div>

      {failed && (
        <span className="error-text msg-inline msg-failed">
          <AlertCircle size={12} aria-hidden="true" />
          Not sent
        </span>
      )}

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
          {showReadReceipts && mine && !pending && (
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
          {canDelete && (
            <MenuItem icon={<Trash2 size={16} />} danger onSelect={() => onDelete!(msg.messageId)}>
              Delete for both
            </MenuItem>
          )}
          {canReport && (
            <MenuItem icon={<Flag size={16} />} danger onSelect={() => onReport!(msg.messageId)}>
              Report
            </MenuItem>
          )}
        </Menu>
      )}
    </div>
  );
}
