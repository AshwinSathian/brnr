import React, { useRef, useState, useEffect, useCallback } from "react";
import { Send, Flame } from "lucide-react";
import { MAX_MESSAGE_LEN } from "@brnr/contracts";

type Props = {
  onSend: (text: string, opts?: { burnAfterReading?: boolean }) => void;
  onTypingStart?: () => void;
  onTypingStop?: () => void;
  disabled?: boolean;
  placeholder?: string;
  /** View once can't wait in the pre-join queue (D8), so it is off until the contact is here. */
  viewOnceDisabled?: boolean;
};

const COUNTER_WARNING_THRESHOLD = 80;
const MAX_ROWS = 5;

export function Composer({
  onSend,
  onTypingStart,
  onTypingStop,
  disabled = false,
  placeholder = "Message",
  viewOnceDisabled = false,
}: Props): React.ReactElement {
  const [text, setText] = useState("");
  const [burnMode, setBurnMode] = useState(false);
  // The contact left or isn't here yet: a view-once choice can't stand.
  useEffect(() => {
    if (viewOnceDisabled) setBurnMode(false);
  }, [viewOnceDisabled]);
  const [focused, setFocused] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const remaining = MAX_MESSAGE_LEN - text.length;
  const canSend = text.trim().length > 0 && !disabled;
  const showCounter = focused && remaining <= COUNTER_WARNING_THRESHOLD;

  // Auto-resize textarea
  const resize = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    const cs = getComputedStyle(ta);
    const maxH = parseFloat(cs.lineHeight) * MAX_ROWS + parseFloat(cs.paddingBlockStart) + parseFloat(cs.paddingBlockEnd);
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
    onSend(text.trim(), { burnAfterReading: burnMode && !viewOnceDisabled });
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
    <div className="composer">
      {burnMode && (
        <div className="banner">
          <Flame size={14} className="banner-icon" aria-hidden="true" />
          <span>View once: their BRNR deletes it 2 seconds after it shows on their screen. They could still screenshot it.</span>
          <button type="button" className="link-btn" onClick={() => setBurnMode(false)}>
            Cancel
          </button>
        </div>
      )}

      <div className="composer-row">
        <button
          type="button"
          className="icon-btn viewonce-btn"
          onClick={() => setBurnMode((v) => !v)}
          title={viewOnceDisabled ? "View once works after your contact joins" : "View once"}
          aria-label="View once"
          aria-pressed={burnMode}
          disabled={viewOnceDisabled}
        >
          <Flame size={18} aria-hidden="true" />
        </button>

        <div className="composer-field">
          <textarea
            ref={textareaRef}
            className="composer-input"
            value={text}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            onFocus={() => setFocused(true)}
            onBlur={() => { setFocused(false); onTypingStop?.(); }}
            disabled={disabled}
            placeholder={placeholder}
            rows={1}
            autoFocus={!isMobile}
            style={showCounter ? { paddingInlineEnd: "3rem" } : undefined}
            aria-label="Message input"
          />
          {showCounter && (
            <span className={`composer-counter num${remaining <= 20 ? " composer-counter-low" : ""}`} aria-live="polite">
              {remaining <= 20 ? `${remaining} left` : remaining}
            </span>
          )}
        </div>

        <button
          type="button"
          className="send-btn"
          onClick={handleSend}
          disabled={!canSend}
          aria-label="Send message"
        >
          <Send size={18} className="icon-dir" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
