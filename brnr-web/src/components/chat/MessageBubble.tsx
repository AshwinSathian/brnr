import React, { useEffect, useRef, useState } from "react";
import { Check, CheckCheck, Ellipsis, Flag, Flame, Lock, Trash2, AlertCircle } from "lucide-react";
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

function bubbleRadius(mine: boolean, isFirst: boolean, isLast: boolean): string {
  const B = 18; // base radius
  const T = 5;  // tail corner (small)

  if (mine) {
    // Tail at bottom-right. Top-right small when continuing from above.
    const topLeft    = B;
    const topRight   = isFirst ? B : T;
    const bottomRight = isLast ? T : B;
    const bottomLeft  = B;
    return `${topLeft}px ${topRight}px ${bottomRight}px ${bottomLeft}px`;
  } else {
    // Tail at bottom-left. Top-left small when continuing from above.
    const topLeft    = isFirst ? B : T;
    const topRight   = B;
    const bottomRight = B;
    const bottomLeft  = isLast ? T : B;
    return `${topLeft}px ${topRight}px ${bottomRight}px ${bottomLeft}px`;
  }
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function ReadReceipt({
  mine,
  messageId,
  peerSeenMessageId,
  pending,
}: {
  mine: boolean;
  messageId: string;
  peerSeenMessageId: string | null;
  pending?: boolean;
}): React.ReactElement | null {
  if (!mine) return null;
  const seen = peerSeenMessageId === messageId;
  if (pending) {
    return (
      <span style={{ color: "rgba(255,255,255,0.3)", display: "flex" }}>
        <Check size={12} />
      </span>
    );
  }
  if (seen) {
    return (
      <span style={{ color: "rgba(255,255,255,0.7)", display: "flex" }}>
        <CheckCheck size={12} />
      </span>
    );
  }
  return (
    <span style={{ color: "rgba(255,255,255,0.4)", display: "flex" }}>
      <Check size={12} />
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
  const [contextMenu, setContextMenu] = useState(false);
  const [reactionPickerVisible, setReactionPickerVisible] = useState(false);
  const [burned, setBurned] = useState(false);
  const bubbleRef = useRef<HTMLDivElement>(null);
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

  // Close context menu on outside click
  useEffect(() => {
    if (!contextMenu) return;
    const handler = () => setContextMenu(false);
    document.addEventListener("click", handler);
    return () => document.removeEventListener("click", handler);
  }, [contextMenu]);

  // Close reaction picker on outside click
  useEffect(() => {
    if (!reactionPickerVisible) return;
    const handler = () => setReactionPickerVisible(false);
    document.addEventListener("click", handler);
    return () => document.removeEventListener("click", handler);
  }, [reactionPickerVisible]);

  if (burned) return null;

  const displayText = msg.plaintext ?? null;
  const failed = !!msg.sendFailed;
  const pending = !!msg.pending && mine;
  const decryptFailed = !msg.plaintext && msg.bodyType === MessageBodyType.E2EE;

  const bubbleColor = mine ? "var(--fg)" : "var(--panel)";
  const textColor = mine ? "#fff" : "var(--text-primary)";
  const borderRadius = bubbleRadius(mine, isFirst, isLast);

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (onReact) {
      setReactionPickerVisible(true);
    } else {
      setContextMenu(true);
    }
  };

  const handleLongPress = {
    onPointerDown: () => {
      longPressTimer.current = setTimeout(() => {
        if (onReact) {
          setReactionPickerVisible(true);
        } else {
          setContextMenu(true);
        }
      }, 500);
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
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: mine ? "flex-end" : "flex-start",
        animation: "bubbleIn 200ms var(--ease-out) both",
        position: "relative",
        marginTop: isFirst ? "var(--msg-gap-ungrouped)" : "var(--msg-gap-grouped)",
      }}
    >
      {/* Chat-scoped sender nickname, above the first bubble of a peer's group */}
      {!mine && isFirst && senderNickname && (
        <div
          style={{
            fontSize: 11,
            fontWeight: 600,
            color: "var(--text-muted)",
            marginBottom: 3,
            marginLeft: 4,
          }}
        >
          {senderNickname}
        </div>
      )}
      {/* Burn after reading indicator */}
      {msg.burnAfterReading && !mine && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 4,
            fontSize: 11,
            color: "var(--fg)",
            marginBottom: 4,
            fontWeight: 500,
          }}
        >
          <Flame size={11} />
          Burns after reading
        </div>
      )}
      {msg.burnAfterReading && mine && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 4,
            fontSize: 11,
            color: "rgba(255,255,255,0.6)",
            marginBottom: 4,
            fontWeight: 500,
          }}
        >
          <Flame size={11} />
          Burn after reading
        </div>
      )}

      {/* Bubble */}
      <div
        onContextMenu={handleContextMenu}
        {...handleLongPress}
        style={{
          maxWidth: "min(72%, 480px)",
          padding: "10px 14px",
          background: bubbleColor,
          color: textColor,
          borderRadius,
          fontSize: 15,
          lineHeight: 1.5,
          wordBreak: "break-word",
          cursor: "default",
          border: mine ? "none" : "1px solid var(--border)",
          opacity: failed ? 0.6 : 1,
          boxShadow: mine ? "0 2px 8px rgba(255,92,58,0.2)" : undefined,
        }}
      >
        {/* Decryption failed */}
        {decryptFailed && (
          <span
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              color: "var(--text-muted)",
              fontStyle: "italic",
              fontSize: 13,
            }}
          >
            <Lock size={13} />
            Can't read this yet. Waiting for keys…
          </span>
        )}

        {/* Plain text */}
        {!decryptFailed && displayText && (
          <span>{displayText}</span>
        )}

        {/* Failed badge */}
        {failed && (
          <span
            style={{
              display: "flex",
              alignItems: "center",
              gap: 4,
              fontSize: 11,
              color: "var(--danger)",
              marginTop: 4,
            }}
          >
            <AlertCircle size={11} />
            Not sent
          </span>
        )}
      </div>

      {/* Reactions row */}
      {reactions && reactions.length > 0 && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 4,
            marginTop: 4,
            alignSelf: mine ? "flex-end" : "flex-start",
          }}
        >
          {reactions.map((emoji, i) => (
            <span
              key={i}
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 14,
                padding: "2px 6px",
                background: "var(--panel2)",
                border: "1px solid var(--border)",
                borderRadius: "var(--r-full)",
                lineHeight: 1,
              }}
            >
              {emoji}
            </span>
          ))}
        </div>
      )}

      {/* Reaction picker */}
      {reactionPickerVisible && onReact && (
        <div
          style={{
            position: "absolute",
            zIndex: 600,
            bottom: "calc(100% + 6px)",
            ...(mine ? { right: 0 } : { left: 0 }),
            display: "flex",
            gap: 6,
            padding: "8px 10px",
            background: "var(--panel2)",
            border: "1px solid var(--border)",
            borderRadius: "var(--r-full)",
            boxShadow: "var(--shadow-lg)",
            backdropFilter: "blur(12px)",
            WebkitBackdropFilter: "blur(12px)",
            animation: "scaleIn 120ms var(--ease-out) both",
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {REACTION_EMOJIS.map((emoji) => (
            <button
              key={emoji}
              onClick={() => {
                onReact(emoji);
                setReactionPickerVisible(false);
              }}
              style={{
                fontSize: 20,
                background: "none",
                border: "none",
                cursor: "pointer",
                padding: "2px 4px",
                borderRadius: "var(--r-sm)",
                transition: "transform 100ms",
                lineHeight: 1,
              }}
              onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.transform = "scale(1.25)"; }}
              onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.transform = "scale(1)"; }}
            >
              {emoji}
            </button>
          ))}
          {(displayText || (mine && onDelete) || (!mine && onReport)) && (
            // Right-click and long-press open this picker, so the copy/delete menu hangs off it.
            <button
              aria-label="More actions"
              onClick={() => {
                setReactionPickerVisible(false);
                setContextMenu(true);
              }}
              style={{
                display: "flex",
                alignItems: "center",
                background: "none",
                border: "none",
                cursor: "pointer",
                padding: "2px 4px",
                borderRadius: "var(--r-sm)",
                color: "var(--text-muted)",
              }}
            >
              <Ellipsis size={20} />
            </button>
          )}
        </div>
      )}

      {/* Meta row — only shown on last bubble in a group */}
      {shouldShowTime && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 4,
            marginTop: 3,
            paddingLeft: mine ? 0 : 4,
            paddingRight: mine ? 4 : 0,
          }}
        >
          <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
            {formatTime(msg.createdAt)}
          </span>
          {showReadReceipts && (
            <ReadReceipt
              mine={mine}
              messageId={msg.messageId}
              peerSeenMessageId={peerSeenMessageId}
              pending={pending}
            />
          )}
        </div>
      )}

      {/* Context menu — anchored to the bubble like the reaction picker. position: fixed would
          resolve against a transformed ancestor and land outside the chat column. */}
      {contextMenu && (
        <div
          style={{
            position: "absolute",
            top: "calc(100% + 4px)",
            ...(mine ? { right: 0 } : { left: 0 }),
            zIndex: 500,
            background: "var(--panel2)",
            border: "1px solid var(--border)",
            borderRadius: "var(--r-lg)",
            overflow: "hidden",
            boxShadow: "var(--shadow-lg)",
            backdropFilter: "blur(12px)",
            WebkitBackdropFilter: "blur(12px)",
            animation: "scaleIn 130ms var(--ease-out) both",
            minWidth: 172,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {displayText && (
            <button
              onClick={() => {
                void navigator.clipboard.writeText(displayText);
                setContextMenu(false);
              }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                width: "100%",
                padding: "12px 16px",
                textAlign: "left",
                fontSize: 14,
                color: "var(--text-primary)",
                cursor: "pointer",
                background: "none",
                border: "none",
                transition: "background 100ms",
                fontFamily: "var(--font-sans)",
              }}
              onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "var(--panel)"; }}
              onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "none"; }}
            >
              Copy text
            </button>
          )}
          {mine && onDelete && (
            <button
              onClick={() => {
                onDelete(msg.messageId);
                setContextMenu(false);
              }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                width: "100%",
                padding: "12px 16px",
                textAlign: "left",
                fontSize: 14,
                color: "var(--danger)",
                cursor: "pointer",
                background: "none",
                border: "none",
                borderTop: "1px solid var(--border)",
                transition: "background 100ms",
                fontFamily: "var(--font-sans)",
              }}
              onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "rgba(255,59,48,0.08)"; }}
              onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "none"; }}
            >
              <Trash2 size={13} />
              Delete for both
            </button>
          )}
          {!mine && onReport && (
            <button
              onClick={() => {
                onReport(msg.messageId);
                setContextMenu(false);
              }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                width: "100%",
                padding: "12px 16px",
                textAlign: "left",
                fontSize: 14,
                color: "var(--danger)",
                cursor: "pointer",
                background: "none",
                border: "none",
                borderTop: displayText ? "1px solid var(--border)" : "none",
                transition: "background 100ms",
                fontFamily: "var(--font-sans)",
              }}
              onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "rgba(255,59,48,0.08)"; }}
              onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "none"; }}
            >
              <Flag size={13} />
              Report
            </button>
          )}
        </div>
      )}
    </div>
  );
}
