import React, { useEffect, useState, useCallback, useRef } from "react";
import { CHAT_ID_REGEX, CHAT_TTL_OPTIONS, type ChatTtlOption } from "@brnr/contracts";
import { Plus, ArrowRight, Settings, Link, CheckCircle } from "lucide-react";
import { Button } from "../components/ui/Button";
import { RadioGroup } from "../components/ui/RadioGroup";
import { formatChatCode } from "../chatUtils";
import { SettingsDrawer } from "../components/settings/SettingsDrawer";
import { usePreferences } from "../hooks/usePreferences";
import { checkChatAvailability } from "../api/chats";
import { isChatCodeBlocked } from "../state/blockedChats";

const BLOCKED_CHAT_MESSAGE = "You blocked this chat. It can't be rejoined on this device.";

const CODE_LEN = 12;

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
    const raw = e.target.value.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, CODE_LEN);
    onChange(raw);
  }, [onChange]);

  const handlePaste = useCallback((e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const raw = e.clipboardData.getData("text").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, CODE_LEN);
    onChange(raw);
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
        maxLength={CODE_LEN}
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

// Mirror API format: 6 random bytes → 12 lowercase hex chars
function generateId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(6)))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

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
  "session": "Gone when you both leave, or after 24 hours",
};

type ChatStatus = "idle" | "open" | "waiting" | "full" | "error";

type Props = {
  onJoin: (chatId: string, ttl?: ChatTtlOption) => void;
};

export function StartPage({ onJoin }: Props): React.ReactElement {
  const {
    prefs,
    setTheme,
    setShowReadReceipts,
  } = usePreferences();

  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const [ttl, setTtl] = useState<ChatTtlOption>("24h");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [chatStatus, setChatStatus] = useState<ChatStatus>("idle");
  const [checking, setChecking] = useState(false);

  // New chat created state
  const [newChatId, setNewChatId] = useState<string | null>(null);
  const enterChatRef = useRef<HTMLButtonElement>(null);
  // "Start a chat" unmounts when the ready card replaces it; keep keyboard
  // and screen-reader users in place by moving focus to the next action.
  useEffect(() => {
    if (newChatId) enterChatRef.current?.focus();
  }, [newChatId]);
  const [linkCopied, setLinkCopied] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);

  // Handle deep link ?c=<chatId>
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const c = params.get("c");
    if (!c || !CHAT_ID_REGEX.test(c.toLowerCase())) return;
    const lower = c.toLowerCase();
    void (async () => {
      // Zero server round-trip: local block-list check happens before we
      // ever attempt to connect.
      if (await isChatCodeBlocked(lower)) {
        setCode(lower);
        setCodeError(BLOCKED_CHAT_MESSAGE);
        return;
      }
      onJoin(lower, "24h");
    })();
  }, [onJoin]);

  const trimmed = code.trim().toLowerCase();
  const isValid = CHAT_ID_REGEX.test(trimmed);

  async function handleCheckCode(chatId: string) {
    setChecking(true);
    setChatStatus("idle");
    try {
      const avail = await checkChatAvailability(chatId as Parameters<typeof checkChatAvailability>[0]);
      if (avail.status === "full") {
        setChatStatus("full");
        setCodeError("This chat is full. It already has 2 people.");
      } else {
        setChatStatus(avail.status as "open" | "waiting");
        setCodeError("");
      }
    } catch {
      setChatStatus("error");
    } finally {
      setChecking(false);
    }
  }

  function handleCodeChange(val: string) {
    const lower = val.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, CODE_LEN);
    setCode(lower);
    setCodeError("");
    setChatStatus("idle");
    if (!CHAT_ID_REGEX.test(lower)) return;
    void (async () => {
      // Zero server round-trip: skip the availability check entirely if
      // this device has blocked the code.
      if (await isChatCodeBlocked(lower)) {
        setChatStatus("error");
        setCodeError(BLOCKED_CHAT_MESSAGE);
        return;
      }
      void handleCheckCode(lower);
    })();
  }

  async function handleJoin() {
    if (!isValid) {
      setCodeError("Codes are 12 characters, letters and numbers.");
      return;
    }
    if (chatStatus === "full") {
      setCodeError("This chat is full.");
      return;
    }
    if (await isChatCodeBlocked(trimmed)) {
      setCodeError(BLOCKED_CHAT_MESSAGE);
      return;
    }
    onJoin(trimmed, ttl);
  }

  function handleNew() {
    const id = generateId();
    setNewChatId(id);
  }

  async function copyShareLink(chatId: string) {
    const url = `${window.location.origin}/c/${chatId}`;
    await navigator.clipboard.writeText(url);
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 2500);
  }

  async function copyCode(chatId: string) {
    await navigator.clipboard.writeText(chatId.toUpperCase());
    setCodeCopied(true);
    setTimeout(() => setCodeCopied(false), 2500);
  }

  async function copyJoinLink(chatId: string) {
    const url = `${window.location.origin}/c/${chatId}`;
    await navigator.clipboard.writeText(url);
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 2500);
  }

  const codeStatusLabel = {
    idle:    null,
    open:    { text: "Available", color: "var(--success)" },
    waiting: { text: "Someone's waiting", color: "var(--text-primary)" },
    full:    { text: "Chat full", color: "var(--danger)" },
    error:   { text: "Couldn't check. You can still try.", color: "var(--text-muted)" },
  }[chatStatus];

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

          {newChatId ? (
            <div className="card start-ready">
              <p className="start-ready-title">
                <CheckCircle size={18} aria-hidden="true" />
                Your chat is ready
              </p>
              <p className="mono start-code">{formatChatCode(newChatId)}</p>
              <div className="start-row">
                <Button variant="secondary" icon={<Link size={16} />} onClick={() => void copyShareLink(newChatId)}>
                  {linkCopied ? "Link copied!" : "Copy invite link"}
                </Button>
                <Button variant="secondary" onClick={() => void copyCode(newChatId)}>
                  {codeCopied ? "Copied!" : "Copy code"}
                </Button>
              </div>
              <Button
                ref={enterChatRef}
                block
                icon={<ArrowRight size={18} className="icon-dir" />}
                iconEnd
                onClick={() => onJoin(newChatId, ttl)}
              >
                Enter chat
              </Button>
            </div>
          ) : (
            <Button block icon={<Plus size={18} />} onClick={handleNew}>
              Start a chat
            </Button>
          )}

          <div className="start-divider helper">Or join with a code</div>

          <div className="card">
            <label className="section-label start-label">Chat code</label>
            <SegmentedCodeInput
              value={code}
              onChange={handleCodeChange}
              onSubmit={handleJoin}
              isValid={isValid && !codeError}
              hasError={!!codeError || chatStatus === "full"}
            />
            {codeError && <p className="error-text start-gap">{codeError}</p>}
            {!codeError && codeStatusLabel && (
              <p className="helper start-gap" style={{ color: codeStatusLabel.color }}>
                {checking ? "Checking…" : codeStatusLabel.text}
              </p>
            )}
            {isValid && !codeError && !checking && (
              <Button variant="text" icon={<Link size={14} />} onClick={() => void copyJoinLink(trimmed)}>
                {linkCopied ? "Link copied!" : "Copy invite link"}
              </Button>
            )}
            <Button
              variant="secondary"
              block
              className="start-gap"
              disabled={!isValid || chatStatus === "full"}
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
