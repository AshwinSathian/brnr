import React, { useState, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { CHAT_TTL_OPTIONS, type ChatTtlOption } from "@brnr/contracts";
import { Plus, ArrowRight, Settings } from "lucide-react";
import { Button } from "../components/ui/Button";
import { RadioGroup } from "../components/ui/RadioGroup";
import { SettingsDrawer } from "../components/settings/SettingsDrawer";
import { usePreferences } from "../hooks/usePreferences";
import { checkChatAvailability, createChat } from "../api/chats";
import { ensureSeat, getSeat } from "../crypto/e2ee";
import { normalizeChatCode } from "@brnr/contracts";
import { openChat } from "../lib/openChat";

const CODE_LEN = 12;

/** What the field keeps of typed or pasted text: a whole link or code normalised, else 12 chars. */
function toCodeChars(raw: string): string {
  return (
    normalizeChatCode(raw) ??
    raw.toLowerCase().replace(/[^0-9a-z]/g, "").replace(/o/g, "0").replace(/[il]/g, "1").slice(0, CODE_LEN)
  );
}

// ── Segmented code input ────────────────────────────────────────────────────
// 12 chars displayed as 3 groups of 4 monospace boxes.

type SegmentedInputProps = {
  value: string;
  onChange: (v: string) => void;
  onSubmit?: () => void;
  isValid: boolean;
  hasError: boolean;
};

function SegmentedCodeInput({ value, onChange, onSubmit, isValid, hasError }: SegmentedInputProps) {
  const hiddenRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);

  const handleChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    onChange(toCodeChars(e.target.value));
  }, [onChange]);

  const handlePaste = useCallback((e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    onChange(toCodeChars(e.clipboardData.getData("text")));
  }, [onChange]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      onSubmit?.();
    }
  }, [onSubmit]);

  const borderColor = hasError
    ? "var(--danger)"
    : isValid
    ? "var(--success)"
    : focused
    ? "var(--accent)"
    : "var(--border-control)";

  return (
    <div
      style={{ position: "relative", cursor: "text" }}
      onClick={() => hiddenRef.current?.focus()}
    >
      {/* Invisible real input — captures typing & paste */}
      <input
        ref={hiddenRef}
        type="text"
        inputMode="text"
        value={value}
        onChange={handleChange}
        onPaste={handlePaste}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={handleKeyDown}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        style={{
          position: "absolute",
          inset: 0,
          opacity: 0,
          width: "100%",
          height: "100%",
          cursor: "text",
          fontSize: "var(--text-base)",
          zIndex: 1,
        }}
        aria-label="Chat code"
        aria-invalid={hasError || undefined}
        aria-describedby="code-error"
      />

      {/* Visual 12 boxes in 3 groups of 4 */}
      <div
        style={{
          display: "flex",
          gap: 8,
          pointerEvents: "none",
        }}
      >
        {[0, 1, 2].map((group) => (
          <div
            key={group}
            style={{
              display: "flex",
              gap: "clamp(2px, 1vw, 4px)",
              flex: 1,
              minWidth: 0,
              padding: "clamp(7px, 2vw, 10px) clamp(4px, 1.5vw, 8px)",
              background: "var(--panel2)",
              border: `1.5px solid ${borderColor}`,
              borderRadius: "var(--r-lg)",
              transition: "border-color 150ms",
              justifyContent: "center",
            }}
          >
            {[0, 1, 2, 3].map((pos) => {
              const charIdx = group * 4 + pos;
              const ch = value[charIdx];
              const isActive = focused && charIdx === value.length;

              return (
                <div
                  key={pos}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: "clamp(28px, 8vw, 34px)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontFamily: "var(--font-mono)",
                    fontSize: "clamp(0.875rem, 4.5vw, 1.125rem)",
                    fontWeight: 500,
                    letterSpacing: 0,
                    color: isValid ? "var(--success)" : "var(--text-primary)",
                    transition: "color 150ms",
                  }}
                >
                  {ch ? (
                    ch.toUpperCase()
                  ) : isActive ? (
                    <span
                      style={{
                        display: "block",
                        width: 2,
                        height: 22,
                        background: "var(--accent)",
                        borderRadius: 1,
                      }}
                    />
                  ) : (
                    <span
                      style={{
                        display: "block",
                        width: 14,
                        height: 2,
                        background: "var(--border-control)",
                        borderRadius: 1,
                      }}
                    />
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
// ────────────────────────────────────────────────────────────────────────────

const TTL_LABELS: Record<ChatTtlOption, string> = {
  "1h":      "1 hour",
  "4h":      "4 hours",
  "24h":     "24 hours",
  "session": "This session",
};

const TTL_DESC: Record<ChatTtlOption, string> = {
  "1h":      "Our server burns each message 1 hour after it's sent",
  "4h":      "Our server burns each message 4 hours after it's sent",
  "24h":     "Our server burns each message 24 hours after it's sent",
  "session": "Gone 10 minutes after you've both left, or 24 hours after it started.",
};

export function StartPage(): React.ReactElement {
  const navigate = useNavigate();
  const {
    prefs,
    setTheme,
    setShowReadReceipts,
  } = usePreferences();

  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const [ttl, setTtl] = useState<ChatTtlOption>("24h");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");

  const normalized = normalizeChatCode(code);

  /** Normalise → (this browser's own seat: straight in) → availability → claim on /chat. */
  async function handleJoin() {
    if (!normalized) {
      setCodeError("Codes are 12 characters, letters and numbers.");
      return;
    }
    setChecking(true);
    try {
      if (await getSeat(normalized)) return openChat(navigate, normalized, { replace: false });
      const status = await checkChatAvailability(normalized);
      if (status === "not_found") setCodeError("No chat with that code. Check it with your contact.");
      else if (status === "unavailable") setCodeError("That chat already has two people, or it has ended.");
      else {
        await ensureSeat(normalized);
        openChat(navigate, normalized, { replace: false });
      }
    } catch {
      setCodeError("Couldn't check that code. Try again.");
    } finally {
      setChecking(false);
    }
  }

  async function handleNew() {
    setCreating(true);
    setCreateError("");
    try {
      openChat(navigate, await createChat(ttl));
    } catch {
      setCreateError("Couldn't start a chat. Check your connection, then try again.");
      setCreating(false);
    }
  }

  return (
    <>
      <main className="start">
        <button
          type="button"
          className="icon-btn icon-btn-round start-settings"
          onClick={() => setSettingsOpen(true)}
          aria-label="Settings"
        >
          <Settings size={18} aria-hidden="true" />
        </button>

        <header className="start-hero">
          <h1 className="wordmark">BRNR</h1>
          <p className="start-tagline">Burner chats for two</p>
          <p className="body-text">No accounts. End-to-end encrypted. Messages gone within 24 hours.</p>
        </header>

        <div className="start-stack">
          <div className="card">
            <RadioGroup
              legend="Messages expire after"
              value={ttl}
              onChange={setTtl}
              options={CHAT_TTL_OPTIONS.map((o) => ({ value: o, label: TTL_LABELS[o] }))}
            />
            <p className="helper start-gap">{TTL_DESC[ttl]}</p>
          </div>

          <Button block icon={<Plus size={18} />} loading={creating} onClick={() => void handleNew()}>
            Start a chat
          </Button>
          <p className="error-text" role="alert">{createError}</p>

          <div className="start-divider helper">Or join with a code</div>

          <div className="card">
            <label className="section-label start-label">Chat code</label>
            <SegmentedCodeInput
              value={code}
              onChange={(v) => {
                setCode(v);
                setCodeError("");
              }}
              onSubmit={() => void handleJoin()}
              isValid={!!normalized && !codeError}
              hasError={!!codeError}
            />
            <p id="code-error" className={codeError ? "error-text start-gap" : "error-text"} role="alert">
              {codeError}
            </p>
            <Button
              variant="secondary"
              block
              className="start-gap"
              loading={checking}
              onClick={() => void handleJoin()}
              icon={<ArrowRight size={16} className="icon-dir" />}
              iconEnd
            >
              Join chat
            </Button>
          </div>

          <p className="helper start-foot">Create a chat, share the code, start talking.</p>
        </div>
      </main>

      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        themeMode={prefs.themeMode}
        showReadReceipts={prefs.showReadReceipts}
        onThemeChange={setTheme}
        onReadReceiptsChange={setShowReadReceipts}
      />
    </>
  );
}
