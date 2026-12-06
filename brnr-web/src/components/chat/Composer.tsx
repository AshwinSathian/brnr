import React, { useRef, useState, useEffect, useCallback, useId } from "react";

/** The last threshold the count has reached: 20, 10 or 0, else null. */
function remainingThreshold(left: number): 20 | 10 | 0 | null {
  return left <= 0 ? 0 : left <= 10 ? 10 : left <= 20 ? 20 : null;
}
import { Send, Flame } from "lucide-react";
import { MAX_MESSAGE_LEN } from "@brnr/contracts";
import { isComposing } from "../ui/ime";
import { coarsePointer } from "../../lib/pointer";

type Props = {
  onSend: (text: string, opts?: { burnAfterReading?: boolean }) => void;
  onTypingStart?: () => void;
  onTypingStop?: () => void;
  disabled?: boolean;
  placeholder?: string;
  /** View once can't wait in the pre-join queue (D8), so it is off until the contact is here. */
  viewOnceDisabled?: boolean;
};

/** Touch screens get no autofocus (it would pop the keyboard over the log, CQ-19), and Return is a newline there. */
const coarse = coarsePointer();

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
  const [armed, setBurnMode] = useState(false);
  // A composer that turns off (they left, the chat can't connect) drops View once with it.
  const burnMode = armed && !disabled;
  const [focused, setFocused] = useState(false);
  const [whyNoViewOnce, setWhyNoViewOnce] = useState(false);
  // The contact left or isn't here yet: a view-once choice can't stand. Once they're here,
  // the reason it was off goes. Both happen while rendering, when the prop changes.
  const [wasViewOnceDisabled, setWasViewOnceDisabled] = useState(viewOnceDisabled);
  if (viewOnceDisabled !== wasViewOnceDisabled) {
    setWasViewOnceDisabled(viewOnceDisabled);
    if (viewOnceDisabled) setBurnMode(false);
    else setWhyNoViewOnce(false);
  }
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const reasonId = useId();
  // The counter speaks only when it crosses 20, 10 and 0 (A11Y-14), with the real count then.
  const [said, setSaid] = useState("");
  const lastStep = useRef<number | null>(null);
  useEffect(() => {
    const left = MAX_MESSAGE_LEN - text.length;
    const step = remainingThreshold(left);
    if (step !== lastStep.current) setSaid(step === null ? "" : `${left} characters left`);
    lastStep.current = step;
  }, [text]);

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
    // An IME's Enter confirms a candidate, not the message (keyCode 229: Safari's composing Enter).
    if (isComposing(e)) return;
    // On touch Return is a newline and the Send button sends, as in other messengers.
    if (e.key === "Enter" && !e.shiftKey && !coarse) {
      e.preventDefault();
      handleSend();
    }
  }

  return (
    <div className="composer">
      {burnMode && (
        // Compact (UX-20): one line, and the field itself shows the armed state.
        <p className="viewonce-hint helper">
          <Flame size={14} aria-hidden="true" />
          <span>View once: gone 2 s after they reveal it. They could still screenshot it.</span>
          <button type="button" className="link-btn" onClick={() => setBurnMode(false)}>
            Cancel
          </button>
        </p>
      )}
      <p className="helper viewonce-hint" role="status">
        {viewOnceDisabled && whyNoViewOnce ? "View once works after they join." : ""}
      </p>

      <div className="composer-row">
        <button
          type="button"
          className="icon-btn viewonce-btn"
          onClick={() => (viewOnceDisabled ? setWhyNoViewOnce(true) : setBurnMode((v) => !v))}
          aria-label="View once"
          aria-pressed={burnMode}
          // Focusable while unavailable, with its reason (A11Y-15).
          aria-disabled={viewOnceDisabled || undefined}
          // The whole composer is off (they left, or the chat can't connect): this goes with it.
          disabled={disabled}
          aria-describedby={viewOnceDisabled ? reasonId : undefined}
        >
          <Flame size={18} aria-hidden="true" />
        </button>

        <span id={reasonId} className="sr-only">View once works after they join.</span>
        <div className="composer-field" data-armed={burnMode || undefined}>
          <textarea
            ref={textareaRef}
            className="composer-input"
            value={text}
            // A longer paste is cut here by the browser, not dropped whole.
            maxLength={MAX_MESSAGE_LEN}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            onFocus={() => setFocused(true)}
            // No typing stop here: tapping Send blurs the field first, and the stop would go ahead
            // of the message that already says it. The session's 1.5 s pause sends it otherwise.
            onBlur={() => setFocused(false)}
            disabled={disabled}
            placeholder={burnMode ? "View once message…" : placeholder}
            rows={1}
            enterKeyHint={coarse ? "enter" : "send"}
            autoFocus={!coarse}
            style={showCounter ? { paddingInlineEnd: "3rem" } : undefined}
            aria-label="Message input"
          />
          {showCounter && (
            <span className={`composer-counter num${remaining <= 20 ? " composer-counter-low" : ""}`} aria-hidden="true">
              {remaining <= 20 ? `${remaining} left` : remaining}
            </span>
          )}
        </div>

        <span className="sr-only" role="status">{said}</span>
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
