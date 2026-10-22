import React, { useRef, useState, useEffect, useCallback } from "react";
import { Send, Flame, X } from "lucide-react";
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

// D3 — Quick phrase chips
const QUICK_PHRASES = ["👋 Hey", "ok", "lol", "brb", "gotta go", "🔥"];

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
    setBurnMode(false);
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
        borderTop: "1px solid var(--border)",
        background: "var(--bg)",
        flexShrink: 0,
        paddingBottom: "var(--safe-area-bottom)",
      }}
    >
      {/* D3 — Quick phrase chips (only when text is empty and not disabled) */}
      {text.length === 0 && !disabled && (
        <div
          style={{
            display: "flex",
            gap: 8,
            overflowX: "auto",
            padding: "8px 10px 0",
            scrollbarWidth: "none",
            WebkitOverflowScrolling: "touch",
          }}
        >
          {QUICK_PHRASES.map((phrase) => (
            <button
              key={phrase}
              onClick={() => { onSend(phrase); }}
              style={{
                flexShrink: 0,
                padding: "6px 14px",
                minHeight: 44,
                borderRadius: "var(--r-full)",
                background: "var(--panel)",
                border: "1px solid var(--border)",
                color: "var(--text-muted)",
                fontSize: 13,
                fontWeight: 500,
                cursor: "pointer",
                whiteSpace: "nowrap",
                transition: "all 120ms",
                fontFamily: "var(--font-sans)",
              }}
              onMouseEnter={(e) => {
                (e.currentTarget as HTMLButtonElement).style.background = "var(--panel2)";
                (e.currentTarget as HTMLButtonElement).style.color = "var(--text-primary)";
                (e.currentTarget as HTMLButtonElement).style.borderColor = "var(--fg)";
              }}
              onMouseLeave={(e) => {
                (e.currentTarget as HTMLButtonElement).style.background = "var(--panel)";
                (e.currentTarget as HTMLButtonElement).style.color = "var(--text-muted)";
                (e.currentTarget as HTMLButtonElement).style.borderColor = "var(--border)";
              }}
            >
              {phrase}
            </button>
          ))}
        </div>
      )}

      {/* Burn-after-reading banner */}
      {burnMode && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 7,
            padding: "7px 14px",
            background: "rgba(255,92,58,0.07)",
            borderBottom: "1px solid rgba(255,92,58,0.15)",
            fontSize: 12,
            fontWeight: 500,
            color: "var(--fg)",
            animation: "burnSlideIn 200ms var(--ease-out) both",
          }}
        >
          <Flame size={12} style={{ flexShrink: 0 }} />
          <span style={{ flex: 1 }}>Burn after reading: your next message burns 2s after it shows on their screen</span>
          <button
            onClick={() => setBurnMode(false)}
            aria-label="Cancel burn mode"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: 22,
              height: 22,
              borderRadius: "50%",
              background: "rgba(255,92,58,0.15)",
              border: "none",
              color: "var(--fg)",
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            <X size={12} />
          </button>
        </div>
      )}

      <div
        style={{
          display: "flex",
          alignItems: "flex-end",
          gap: 8,
          padding: "8px 10px 10px",
        }}
      >
        {/* Burn toggle */}
        <button
          onClick={() => setBurnMode((v) => !v)}
          title={burnMode ? "Burn after reading: ON" : "Burn after reading: OFF"}
          aria-label="Toggle burn after reading"
          aria-pressed={burnMode}
          style={{
            width: 36,
            height: 36,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            borderRadius: "var(--r-md)",
            background: burnMode ? "rgba(255,92,58,0.15)" : "var(--panel)",
            border: `1.5px solid ${burnMode ? "rgba(255,92,58,0.5)" : "var(--border)"}`,
            color: burnMode ? "var(--fg)" : "var(--text-muted)",
            cursor: "pointer",
            transition: "all 200ms",
            flexShrink: 0,
          }}
        >
          <Flame size={15} />
        </button>

        {/* Textarea container */}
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
              paddingRight: showCounter ? "42px" : "14px",
              color: disabled ? "var(--text-muted)" : "var(--text-primary)",
              fontSize: 16,
              lineHeight: "22px",
              fontFamily: "var(--font-sans)",
              maxHeight: `${22 * MAX_ROWS + 24}px`,
              overflowY: "auto",
            }}
            aria-label="Message input"
          />

          {/* Character counter inside textarea */}
          {showCounter && (
            <span
              style={{
                position: "absolute",
                bottom: 8,
                right: 10,
                fontSize: 11,
                color: counterColor,
                fontWeight: 600,
                pointerEvents: "none",
                lineHeight: 1,
              }}
            >
              {remaining}
            </span>
          )}
        </div>

        {/* Send button */}
        <button
          onClick={handleSend}
          disabled={!canSend}
          aria-label="Send message"
          style={{
            width: 40,
            height: 40,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            borderRadius: "50%",
            background: canSend ? "var(--fg)" : "var(--panel)",
            border: `1.5px solid ${canSend ? "transparent" : "var(--border)"}`,
            color: canSend ? "#fff" : "var(--text-muted)",
            cursor: canSend ? "pointer" : "not-allowed",
            transition: "all 220ms var(--ease-out)",
            transform: canSend ? "scale(1)" : "scale(0.88)",
            boxShadow: canSend ? "0 2px 14px rgba(255,92,58,0.4)" : "none",
            flexShrink: 0,
          }}
          onMouseDown={(e) => {
            if (!canSend) return;
            (e.currentTarget as HTMLButtonElement).style.transform = "scale(0.90)";
          }}
          onMouseUp={(e) => {
            (e.currentTarget as HTMLButtonElement).style.transform = canSend ? "scale(1)" : "scale(0.88)";
          }}
        >
          <Send size={16} style={{ transform: "translateX(1px)" }} />
        </button>
      </div>
    </div>
  );
}
