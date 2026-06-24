import React, { useEffect, useState, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { CHAT_ID_REGEX, CHAT_TTL_OPTIONS, type ChatTtlOption } from "@brnr/contracts";
import { Plus, ArrowRight, Settings, Clock, Link } from "lucide-react";
import { Button } from "../components/ui/Button";
import { AmbientBackground } from "../components/layout/AmbientBackground";
import { SettingsDrawer } from "../components/settings/SettingsDrawer";
import { usePreferences } from "../hooks/usePreferences";
import { checkChatAvailability } from "../api/chats";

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
    ? "var(--fg)"
    : "var(--border)";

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
          fontSize: 16,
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
                    fontSize: "clamp(14px, 4.5vw, 18px)",
                    fontWeight: 700,
                    letterSpacing: 0,
                    color: isValid ? "var(--success)" : "var(--text-primary)",
                    textTransform: "uppercase",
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
                        background: "var(--fg)",
                        borderRadius: 1,
                        animation: "blink 1s step-end infinite",
                      }}
                    />
                  ) : (
                    <span
                      style={{
                        display: "block",
                        width: 14,
                        height: 2,
                        background: "var(--border)",
                        borderRadius: 1,
                        opacity: 0.6,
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
  "1h":      "Messages expire in 1 hr",
  "4h":      "Messages expire in 4 hrs",
  "24h":     "Messages expire in 24 hrs",
  "session": "Deleted when everyone leaves",
};

type ChatStatus = "idle" | "open" | "waiting" | "full" | "error";

type Props = {
  onJoin: (chatId: string, ttl?: ChatTtlOption) => void;
};

export function StartPage({ onJoin }: Props): React.ReactElement {
  const navigate = useNavigate();
  const {
    prefs,
    setTheme,
    setSoundEnabled,
    setShowReadReceipts,
    setRandomChatAvailable,
    setOnboardingCompleted,
  } = usePreferences();

  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const [ttl, setTtl] = useState<ChatTtlOption>("24h");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [chatStatus, setChatStatus] = useState<ChatStatus>("idle");
  const [checking, setChecking] = useState(false);

  // New chat created state
  const [newChatId, setNewChatId] = useState<string | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);
  const [randomMatchOptIn, setRandomMatchOptIn] = useState(false);
  const autoNavTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Handle deep link ?c=<chatId>
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const c = params.get("c");
    if (c && CHAT_ID_REGEX.test(c.toLowerCase())) {
      onJoin(c.toLowerCase(), "24h");
    }
  }, [onJoin]);

  // Auto-navigate after new chat created
  useEffect(() => {
    if (!newChatId) return;
    autoNavTimerRef.current = setTimeout(() => {
      onJoin(newChatId, ttl);
    }, 5000);
    return () => {
      if (autoNavTimerRef.current) clearTimeout(autoNavTimerRef.current);
    };
  }, [newChatId, ttl, onJoin]);

  const trimmed = code.trim().toLowerCase();
  const isValid = CHAT_ID_REGEX.test(trimmed);

  async function handleCheckCode(chatId: string) {
    setChecking(true);
    setChatStatus("idle");
    try {
      const avail = await checkChatAvailability(chatId as Parameters<typeof checkChatAvailability>[0]);
      if (avail.status === "full") {
        setChatStatus("full");
        setCodeError("This chat is full (2/2 participants)");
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
    if (CHAT_ID_REGEX.test(lower)) {
      void handleCheckCode(lower);
    }
  }

  function handleJoin() {
    if (!isValid) {
      setCodeError("Must be a 12-character alphanumeric code.");
      return;
    }
    if (chatStatus === "full") {
      setCodeError("This chat is full.");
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

  function handleRandomMatch() {
    if (!prefs.randomChatAvailable) {
      setRandomMatchOptIn(true);
    } else {
      navigate("/match");
    }
  }

  const codeStatusLabel = {
    idle:    null,
    open:    { text: "Available", color: "var(--success)" },
    waiting: { text: "Someone's waiting", color: "var(--fg)" },
    full:    { text: "Chat full", color: "var(--danger)" },
    error:   { text: "Couldn't check — try anyway", color: "var(--text-muted)" },
  }[chatStatus];

  return (
    <>
      <AmbientBackground intensity="medium">
        <div
          className="page-enter"
          style={{
            minHeight: "calc(100dvh - env(safe-area-inset-top, 0px))",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            padding: "calc(24px + env(safe-area-inset-top, 0px)) 20px calc(48px + env(safe-area-inset-bottom, 0px))",
            position: "relative",
          }}
        >
          {/* Settings button */}
          <button
            onClick={() => setSettingsOpen(true)}
            style={{
              position: "fixed",
              top: "calc(16px + env(safe-area-inset-top, 0px))",
              right: 16,
              width: 44,
              height: 44,
              borderRadius: "50%",
              background: "var(--panel)",
              border: "1px solid var(--border)",
              color: "var(--text-muted)",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 50,
              transition: "all 150ms",
            }}
            onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.color = "var(--text-primary)"; (e.currentTarget as HTMLButtonElement).style.background = "var(--panel2)"; }}
            onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.color = "var(--text-muted)"; (e.currentTarget as HTMLButtonElement).style.background = "var(--panel)"; }}
            aria-label="Settings"
          >
            <Settings size={17} />
          </button>

          {/* Logo + tagline */}
          <div style={{ textAlign: "center", marginBottom: 36 }}>
            <div
              className="gradient-text"
              style={{
                fontFamily: "var(--font-mono)",
                fontSize: "clamp(52px, 12vw, 72px)",
                fontWeight: 900,
                letterSpacing: "-0.05em",
                lineHeight: 1,
                marginBottom: 10,
              }}
            >
              BRNR
            </div>
            <p
              style={{
                fontSize: "var(--text-md)",
                fontWeight: 600,
                color: "var(--text-primary)",
                marginBottom: 4,
              }}
            >
              New private chat
            </p>
            <p style={{ fontSize: 13, color: "var(--text-muted)" }}>
              No accounts. No history. Encrypted end-to-end.
            </p>
          </div>

          {/* Main card */}
          <div
            style={{
              width: "100%",
              maxWidth: 400,
              display: "flex",
              flexDirection: "column",
              gap: 16,
            }}
          >
            {/* P2 — Random match hero */}
            {!randomMatchOptIn ? (
              <div
                style={{
                  background: "linear-gradient(135deg, rgba(255,92,58,0.12) 0%, rgba(255,92,58,0.06) 100%)",
                  border: "1.5px solid rgba(255,92,58,0.3)",
                  borderRadius: "var(--r-xl)",
                  padding: "20px 20px 16px",
                }}
              >
                <button
                  onClick={handleRandomMatch}
                  style={{
                    width: "100%",
                    padding: "16px",
                    borderRadius: "var(--r-lg)",
                    background: "var(--fg)",
                    border: "none",
                    color: "#fff",
                    fontSize: 17,
                    fontWeight: 700,
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 10,
                    transition: "all 150ms",
                    minHeight: 56,
                    fontFamily: "var(--font-sans)",
                  }}
                  onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.opacity = "0.9"; }}
                  onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.opacity = "1"; }}
                >
                  <span style={{ fontSize: 20 }}>🔥</span>
                  Meet a stranger
                </button>
                <p style={{ fontSize: 12, color: "var(--text-muted)", textAlign: "center", marginTop: 10 }}>
                  Drop into an encrypted random conversation
                </p>
              </div>
            ) : (
              /* Inline opt-in confirmation */
              <div
                style={{
                  background: "rgba(255,92,58,0.08)",
                  border: "1.5px solid rgba(255,92,58,0.3)",
                  borderRadius: "var(--r-xl)",
                  padding: "20px",
                }}
              >
                <p style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)", marginBottom: 6 }}>
                  🔥 Enable random chat?
                </p>
                <p style={{ fontSize: 13, color: "var(--text-muted)", marginBottom: 16, lineHeight: 1.5 }}>
                  You'll be matched with a random stranger. Fully encrypted and anonymous.
                </p>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    onClick={() => {
                      setRandomChatAvailable(true);
                      navigate("/match");
                    }}
                    style={{
                      flex: 1,
                      padding: "12px",
                      background: "var(--fg)",
                      border: "none",
                      borderRadius: "var(--r-md)",
                      color: "#fff",
                      fontSize: 14,
                      fontWeight: 600,
                      cursor: "pointer",
                      minHeight: 44,
                      fontFamily: "var(--font-sans)",
                    }}
                  >
                    Enable + Go 🔥
                  </button>
                  <button
                    onClick={() => setRandomMatchOptIn(false)}
                    style={{
                      flex: 1,
                      padding: "12px",
                      background: "var(--panel2)",
                      border: "1px solid var(--border)",
                      borderRadius: "var(--r-md)",
                      color: "var(--text-muted)",
                      fontSize: 14,
                      fontWeight: 500,
                      cursor: "pointer",
                      minHeight: 44,
                      fontFamily: "var(--font-sans)",
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {/* Separator */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                color: "var(--text-muted)",
                fontSize: 12,
              }}
            >
              <div style={{ flex: 1, height: 1, background: "var(--border)" }} />
              Or start your own
              <div style={{ flex: 1, height: 1, background: "var(--border)" }} />
            </div>

            {/* TTL selector */}
            <div
              style={{
                background: "var(--panel)",
                border: "1px solid var(--border)",
                borderRadius: "var(--r-xl)",
                padding: "16px 18px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: 12,
                  fontWeight: 600,
                  color: "var(--text-muted)",
                  textTransform: "uppercase",
                  letterSpacing: "0.06em",
                  marginBottom: 10,
                }}
              >
                <Clock size={12} />
                Messages expire after
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {CHAT_TTL_OPTIONS.map((option) => (
                  <button
                    key={option}
                    onClick={() => setTtl(option)}
                    style={{
                      flex: "1 1 calc(50% - 3px)",
                      minWidth: 0,
                      padding: "8px 6px",
                      minHeight: 44,
                      borderRadius: "var(--r-md)",
                      background: ttl === option ? "rgba(255,92,58,0.12)" : "var(--panel2)",
                      border: `1.5px solid ${ttl === option ? "var(--fg)" : "var(--border)"}`,
                      color: ttl === option ? "var(--fg)" : "var(--text-muted)",
                      fontSize: 12,
                      fontWeight: ttl === option ? 700 : 400,
                      cursor: "pointer",
                      transition: "all 150ms",
                      textAlign: "center",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      fontFamily: "var(--font-sans)",
                    }}
                  >
                    {TTL_LABELS[option]}
                  </button>
                ))}
              </div>
              <p style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 8 }}>
                {TTL_DESC[ttl]}
              </p>
            </div>

            {/* P1 — New chat created state OR start button */}
            {newChatId ? (
              <div
                style={{
                  background: "var(--panel)",
                  border: "1.5px solid var(--success)",
                  borderRadius: "var(--r-xl)",
                  padding: "20px 18px",
                  animation: "fadeSlideUp 280ms var(--ease-out) both",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                  <span style={{ fontSize: 16 }}>✅</span>
                  <p style={{ fontSize: 14, fontWeight: 700, color: "var(--success)" }}>Chat created!</p>
                </div>
                <p
                  style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: 20,
                    fontWeight: 700,
                    letterSpacing: "0.12em",
                    color: "var(--text-primary)",
                    marginBottom: 14,
                    marginTop: 8,
                  }}
                >
                  {newChatId.toUpperCase().match(/.{4}/g)?.join(" · ")}
                </p>

                <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                  <button
                    onClick={() => void copyShareLink(newChatId)}
                    style={{
                      flex: 1,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 6,
                      padding: "10px",
                      minHeight: 44,
                      background: linkCopied ? "rgba(48,209,88,0.12)" : "rgba(255,92,58,0.1)",
                      border: `1.5px solid ${linkCopied ? "var(--success)" : "rgba(255,92,58,0.3)"}`,
                      borderRadius: "var(--r-md)",
                      color: linkCopied ? "var(--success)" : "var(--fg)",
                      fontSize: 13,
                      fontWeight: 600,
                      cursor: "pointer",
                      transition: "all 150ms",
                      fontFamily: "var(--font-sans)",
                    }}
                  >
                    <Link size={14} />
                    {linkCopied ? "Link copied!" : "🔗 Copy invite link"}
                  </button>
                  <button
                    onClick={() => void copyCode(newChatId)}
                    style={{
                      flex: 1,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 6,
                      padding: "10px",
                      minHeight: 44,
                      background: codeCopied ? "rgba(48,209,88,0.12)" : "var(--panel2)",
                      border: `1px solid ${codeCopied ? "var(--success)" : "var(--border)"}`,
                      borderRadius: "var(--r-md)",
                      color: codeCopied ? "var(--success)" : "var(--text-muted)",
                      fontSize: 13,
                      fontWeight: 600,
                      cursor: "pointer",
                      transition: "all 150ms",
                      fontFamily: "var(--font-sans)",
                    }}
                  >
                    {codeCopied ? "Copied!" : "Copy code"}
                  </button>
                </div>

                <button
                  onClick={() => {
                    if (autoNavTimerRef.current) clearTimeout(autoNavTimerRef.current);
                    onJoin(newChatId, ttl);
                  }}
                  style={{
                    width: "100%",
                    padding: "14px",
                    minHeight: 44,
                    background: "var(--fg)",
                    border: "none",
                    borderRadius: "var(--r-lg)",
                    color: "#fff",
                    fontSize: 15,
                    fontWeight: 700,
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                    fontFamily: "var(--font-sans)",
                  }}
                >
                  Enter chat →
                </button>
                <p style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "center", marginTop: 8 }}>
                  Auto-entering in 5 seconds…
                </p>
              </div>
            ) : (
              <Button
                variant="primary"
                size="lg"
                fullWidth
                onClick={handleNew}
                icon={<Plus size={18} />}
                iconPosition="left"
              >
                Start new chat
              </Button>
            )}

            {/* Divider */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                color: "var(--text-muted)",
                fontSize: 12,
              }}
            >
              <div style={{ flex: 1, height: 1, background: "var(--border)" }} />
              Or join with a code
              <div style={{ flex: 1, height: 1, background: "var(--border)" }} />
            </div>

            {/* Code input */}
            <div
              style={{
                background: "var(--panel)",
                border: "1px solid var(--border)",
                borderRadius: "var(--r-xl)",
                padding: "16px 18px",
              }}
            >
              <label
                style={{
                  display: "block",
                  fontSize: 12,
                  fontWeight: 600,
                  color: "var(--text-muted)",
                  textTransform: "uppercase",
                  letterSpacing: "0.06em",
                  marginBottom: 10,
                }}
              >
                Chat code
              </label>

              <SegmentedCodeInput
                value={code}
                onChange={handleCodeChange}
                onSubmit={handleJoin}
                isValid={isValid && !codeError}
                hasError={!!codeError || chatStatus === "full"}
              />

              {/* Status / error */}
              {codeError && (
                <p style={{ fontSize: 12, color: "var(--danger)", marginTop: 8 }}>
                  {codeError}
                </p>
              )}
              {!codeError && codeStatusLabel && (
                <p
                  style={{
                    fontSize: 12,
                    color: codeStatusLabel.color,
                    marginTop: 8,
                    display: "flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  {checking ? "Checking…" : codeStatusLabel.text}
                </p>
              )}

              {/* P1 — Copy link for join flow */}
              {isValid && !codeError && !checking && (
                <div style={{ marginTop: 8 }}>
                  <button
                    onClick={() => void copyJoinLink(trimmed)}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      background: "none",
                      border: "none",
                      color: linkCopied ? "var(--success)" : "var(--text-muted)",
                      fontSize: 12,
                      cursor: "pointer",
                      padding: "4px 0",
                      fontFamily: "var(--font-sans)",
                      minHeight: 44,
                    }}
                  >
                    <Link size={12} />
                    {linkCopied ? "Link copied!" : "🔗 Copy invite link"}
                  </button>
                </div>
              )}

              <div style={{ marginTop: 12 }}>
                <Button
                  variant="secondary"
                  size="md"
                  fullWidth
                  disabled={!isValid || chatStatus === "full"}
                  loading={checking}
                  onClick={handleJoin}
                  icon={<ArrowRight size={15} />}
                  iconPosition="right"
                >
                  Join chat
                </Button>
              </div>
            </div>

            {/* Footer */}
            <p
              style={{
                fontSize: 12,
                color: "var(--text-muted)",
                textAlign: "center",
                lineHeight: 1.5,
              }}
            >
              Create a chat, share the code, start talking.
            </p>
          </div>
        </div>
      </AmbientBackground>

      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        themeMode={prefs.themeMode}
        soundEnabled={prefs.soundEnabled}
        showReadReceipts={prefs.showReadReceipts}
        randomChatAvailable={prefs.randomChatAvailable}
        onThemeChange={setTheme}
        onSoundChange={setSoundEnabled}
        onReadReceiptsChange={setShowReadReceipts}
        onRandomChatChange={setRandomChatAvailable}
        onResetOnboarding={() => setOnboardingCompleted(false)}
      />
    </>
  );
}
