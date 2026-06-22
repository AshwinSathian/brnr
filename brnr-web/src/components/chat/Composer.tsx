import React, { useRef, useState, useEffect, useCallback } from "react";
import { Send, Flame } from "lucide-react";
import { MAX_MESSAGE_LEN } from "@brnr/contracts";

type Props = {
  onSend: (text: string, opts?: { burnAfterReading?: boolean }) => void;
  onTypingStart?: () => void;
  onTypingStop?: () => void;
  disabled?: boolean;
  placeholder?: string;
};

const COUNTER_WARNING_THRESHOLD = 80;
const MAX_ROWS = 5;

export function Composer({
  onSend,
  onTypingStart,
  onTypingStop,
  disabled = false,
  placeholder = "Message",
}: Props): React.ReactElement {
  const [text, setText] = useState("");
  const [burnMode, setBurnMode] = useState(false);
  const [focused, setFocused] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const remaining = MAX_MESSAGE_LEN - text.length;
  const canSend = text.trim().length > 0 && !disabled;
  const showCounter = focused && remaining <= COUNTER_WARNING_THRESHOLD;
  const counterColor =
    remaining <= 20 ? "var(--danger)" : remaining <= 80 ? "#D97706" : "var(--text-muted)";

  // Auto-resize textarea
  const resize = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    const lineH = parseInt(getComputedStyle(ta).lineHeight || "22");
    const maxH = lineH * MAX_ROWS + 24;
    ta.style.height = `${Math.min(ta.scrollHeight, maxH)}px`;
  }, []);

  useEffect(() => { resize(); }, [text, resize]);

  function handleChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    const val = e.target.value;
    if (val.length > MAX_MESSAGE_LEN) return;
    setText(val);
    if (val.trim().length > 0) {
      onTypingStart?.();
    } else {
      onTypingStop?.();
    }
  }

  function handleSend() {
    if (!canSend) return;
    onSend(text.trim(), { burnAfterReading: burnMode });
    setText("");
    onTypingStop?.();
    textareaRef.current?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  const isMobile =
    typeof window !== "undefined" &&
    /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

  return (
    <div
      style={{
        padding: "8px 12px 12px",
        borderTop: "1px solid var(--border)",
        background: "var(--bg)",
        position: "relative",
      }}
    >
      {/* Character counter */}
      {showCounter && (
        <div
          style={{
            position: "absolute",
            top: -20,
            right: 16,
            fontSize: 11,
            color: counterColor,
            fontWeight: 500,
            pointerEvents: "none",
          }}
        >
          {remaining}
        </div>
      )}

      <div
        style={{
          display: "flex",
          alignItems: "flex-end",
          gap: 8,
        }}
      >
        {/* Burn after reading toggle */}
        <button
          onClick={() => setBurnMode((v) => !v)}
          title={burnMode ? "Burn after reading: ON" : "Burn after reading: OFF"}
          style={{
            width: 36,
            height: 36,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            borderRadius: "var(--r-md)",
            background: burnMode ? "rgba(255,92,58,0.15)" : "var(--panel)",
            border: `1px solid ${burnMode ? "rgba(255,92,58,0.4)" : "var(--border)"}`,
            color: burnMode ? "var(--fg)" : "var(--text-muted)",
            cursor: "pointer",
            transition: "all 200ms",
            flexShrink: 0,
          }}
          aria-label="Toggle burn after reading"
        >
          <Flame size={15} />
        </button>

        {/* Textarea */}
        <div
          style={{
            flex: 1,
            position: "relative",
            background: "var(--panel)",
            border: `1.5px solid ${focused ? "var(--fg)" : "var(--border)"}`,
            borderRadius: "var(--r-xl)",
            transition: "border-color 200ms",
            display: "flex",
            alignItems: "flex-end",
          }}
        >
          <textarea
            ref={textareaRef}
            value={text}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            onFocus={() => setFocused(true)}
            onBlur={() => { setFocused(false); onTypingStop?.(); }}
            disabled={disabled}
            placeholder={placeholder}
            rows={1}
            autoFocus={!isMobile}
            style={{
              flex: 1,
              background: "transparent",
              border: "none",
              outline: "none",
              resize: "none",
              padding: "10px 14px",
              color: disabled ? "var(--text-muted)" : "var(--text-primary)",
              fontSize: 15,
              lineHeight: "22px",
              fontFamily: "var(--font-sans)",
              maxHeight: `${22 * MAX_ROWS + 24}px`,
              overflowY: "auto",
            }}
            aria-label="Message input"
          />

          {/* Burn mode indicator pill inside textarea */}
          {burnMode && (
            <span
              style={{
                position: "absolute",
                bottom: 8,
                right: 10,
                fontSize: 10,
                fontWeight: 600,
                color: "var(--fg)",
                background: "rgba(255,92,58,0.12)",
                padding: "2px 6px",
                borderRadius: "var(--r-full)",
                letterSpacing: "0.03em",
                pointerEvents: "none",
              }}
            >
              BURN
            </span>
          )}
        </div>

        {/* Send button */}
        <button
          onClick={handleSend}
          disabled={!canSend}
          aria-label="Send message"
          style={{
            width: 44,
            height: 44,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            borderRadius: "50%",
            background: canSend ? "var(--fg)" : "var(--panel)",
            border: `1.5px solid ${canSend ? "transparent" : "var(--border)"}`,
            color: canSend ? "#fff" : "var(--text-muted)",
            cursor: canSend ? "pointer" : "not-allowed",
            transition: "all 200ms var(--ease-out)",
            transform: canSend ? "scale(1)" : "scale(0.92)",
            boxShadow: canSend ? "0 2px 12px rgba(255,92,58,0.35)" : "none",
            flexShrink: 0,
          }}
          onMouseDown={(e) => {
            if (!canSend) return;
            (e.currentTarget as HTMLButtonElement).style.transform = "scale(0.92)";
          }}
          onMouseUp={(e) => {
            (e.currentTarget as HTMLButtonElement).style.transform = "scale(1)";
          }}
        >
          <Send size={17} style={{ transform: "translateX(1px)" }} />
        </button>
      </div>

      {/* Enter to send hint */}
      {focused && !isMobile && (
        <p
          style={{
            fontSize: 11,
            color: "var(--text-muted)",
            textAlign: "center",
            marginTop: 6,
            opacity: 0.7,
          }}
        >
          Enter to send · Shift+Enter for newline
        </p>
      )}
    </div>
  );
}
