import React, { useEffect, useRef, useState } from "react";
import { MessageBubble } from "../components/MessageBubble";
import { useChatSession } from "../hooks/useChatSession";
import type { ChatId } from "@brnr/contracts";

type Props = {
  chatId: ChatId;
  onLeave: () => void;
};

const MAX_LEN = 1000;

const s: Record<string, React.CSSProperties> = {
  page: {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    height: "100dvh",
    background: "#09090b",
    maxWidth: 680,
    margin: "0 auto",
    width: "100%",
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "12px 16px",
    borderBottom: "1px solid #27272a",
    background: "#09090b",
    position: "sticky" as const,
    top: 0,
    zIndex: 10,
  },
  headerLeft: { display: "flex", flexDirection: "column" as const, gap: 2 },
  headerTitle: {
    fontWeight: 700,
    fontSize: 16,
    color: "#fafafa",
    letterSpacing: 2,
    fontFamily: "monospace",
  },
  headerStatus: { fontSize: 12, color: "#71717a" },
  headerActions: { display: "flex", gap: 8, alignItems: "center" },
  copyBtn: {
    background: "transparent",
    border: "1px solid #3f3f46",
    borderRadius: 8,
    padding: "5px 12px",
    color: "#a1a1aa",
    fontSize: 13,
    cursor: "pointer",
  },
  leaveBtn: {
    background: "transparent",
    border: "none",
    color: "#71717a",
    fontSize: 13,
    cursor: "pointer",
    padding: "5px 8px",
  },
  banner: {
    padding: "8px 16px",
    fontSize: 13,
    textAlign: "center" as const,
    borderBottom: "1px solid #27272a",
  },
  messages: {
    flex: 1,
    overflowY: "auto" as const,
    padding: "16px",
    display: "flex",
    flexDirection: "column" as const,
    gap: 8,
  },
  empty: {
    flex: 1,
    display: "flex",
    flexDirection: "column" as const,
    alignItems: "center",
    justifyContent: "center",
    color: "#52525b",
    fontSize: 14,
    gap: 8,
  },
  composer: {
    padding: "12px 16px",
    borderTop: "1px solid #27272a",
    display: "flex",
    gap: 10,
    alignItems: "flex-end",
    background: "#09090b",
  },
  input: {
    flex: 1,
    background: "#18181b",
    border: "1px solid #3f3f46",
    borderRadius: 12,
    padding: "10px 14px",
    color: "#fafafa",
    fontSize: 15,
    resize: "none" as const,
    outline: "none",
    maxHeight: 120,
    lineHeight: 1.4,
    fontFamily: "inherit",
  },
  sendBtn: {
    background: "linear-gradient(135deg,#7C3AED,#5B21B6)",
    border: "none",
    borderRadius: 10,
    width: 40,
    height: 40,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
    flexShrink: 0,
    color: "#fff",
    fontSize: 18,
    padding: 0,
  },
  encryptedBadge: {
    display: "flex",
    alignItems: "center",
    gap: 5,
    color: "#52525b",
    fontSize: 11,
    padding: "4px 0",
    justifyContent: "center" as const,
  },
};

const STATUS_LABELS: Record<string, string> = {
  connecting: "Connecting…",
  connected: "Connected · end-to-end encrypted",
  disconnected: "Not connected",
  error: "Connection error",
};

const STATUS_COLORS: Record<string, string> = {
  connecting: "#a16207",
  connected: "#15803d",
  disconnected: "#71717a",
  error: "#b91c1c",
};

export function ChatPage({ chatId, onLeave }: Props): React.ReactElement {
  const { state, sendMessage } = useChatSession(chatId);
  const [text, setText] = useState("");
  const [copied, setCopied] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const identity = state.identity;
  const canSend = text.trim().length > 0 && text.trim().length <= MAX_LEN && state.status === "connected";

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [state.messages.length]);

  function handleSend() {
    const trimmed = text.trim();
    if (!trimmed || !canSend) return;
    sendMessage(trimmed);
    setText("");
    textareaRef.current?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  function handleCopyCode() {
    void navigator.clipboard.writeText(chatId).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  // Update URL for deep-link sharing
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("c", chatId);
    window.history.replaceState(null, "", url.toString());

    return () => {
      const u = new URL(window.location.href);
      u.searchParams.delete("c");
      window.history.replaceState(null, "", u.toString());
    };
  }, [chatId]);

  return (
    <div style={s.page}>
      <header style={s.header}>
        <div style={s.headerLeft}>
          <span style={s.headerTitle}>{chatId}</span>
          <span style={{ ...s.headerStatus, color: STATUS_COLORS[state.status] ?? "#71717a" }}>
            {STATUS_LABELS[state.status] ?? state.status}
          </span>
        </div>
        <div style={s.headerActions}>
          <button style={s.copyBtn} onClick={handleCopyCode}>
            {copied ? "Copied!" : "Copy code"}
          </button>
          <button style={s.leaveBtn} onClick={onLeave} aria-label="Leave chat">
            Leave
          </button>
        </div>
      </header>

      {state.status === "connecting" && (
        <div style={{ ...s.banner, color: "#a16207", background: "#451a03" }}>
          Connecting…
        </div>
      )}
      {state.status === "error" && (
        <div style={{ ...s.banner, color: "#f87171", background: "#450a0a" }}>
          Connection failed. Try refreshing.
        </div>
      )}

      <div style={s.messages}>
        {state.messages.length === 0 ? (
          <div style={s.empty}>
            <span>🔒</span>
            <span>No messages yet.</span>
            <span style={{ fontSize: 12 }}>Share the code above to invite someone.</span>
          </div>
        ) : (
          state.messages.map((msg) => (
            <MessageBubble
              key={msg.messageId}
              msg={msg}
              mine={msg.senderDeviceId === identity?.deviceId}
            />
          ))
        )}
        <div ref={bottomRef} />
      </div>

      <div style={s.encryptedBadge}>
        🔒 End-to-end encrypted · messages are ephemeral
      </div>

      <div style={s.composer}>
        <textarea
          ref={textareaRef}
          style={s.input}
          rows={1}
          placeholder="Message"
          value={text}
          maxLength={MAX_LEN}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          autoFocus
        />
        <button
          style={{ ...s.sendBtn, opacity: canSend ? 1 : 0.4 }}
          onClick={handleSend}
          disabled={!canSend}
          aria-label="Send message"
        >
          ➤
        </button>
      </div>
    </div>
  );
}
