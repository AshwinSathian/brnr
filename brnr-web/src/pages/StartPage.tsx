import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CHAT_ID_REGEX, CHAT_TTL_OPTIONS, type ChatTtlOption } from "@brnr/contracts";
import { Plus, ArrowRight, Settings, Shuffle, Clock } from "lucide-react";
import { Button } from "../components/ui/Button";
import { AmbientBackground } from "../components/layout/AmbientBackground";
import { SettingsDrawer } from "../components/settings/SettingsDrawer";
import { usePreferences } from "../hooks/usePreferences";
import { checkChatAvailability } from "../api/chats";

const CODE_LEN = 12;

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
  const inputRef = useRef<HTMLInputElement>(null);

  // Handle deep link ?c=<chatId>
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const c = params.get("c");
    if (c && CHAT_ID_REGEX.test(c.toLowerCase())) {
      onJoin(c.toLowerCase(), "24h");
    }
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
    onJoin(trimmed, "24h");
  }

  function handleNew() {
    const id = generateId();
    onJoin(id, ttl);
  }

  function handlePaste() {
    void navigator.clipboard.readText().then((text) => {
      const lower = text.trim().toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, CODE_LEN);
      setCode(lower);
      if (CHAT_ID_REGEX.test(lower)) {
        void handleCheckCode(lower);
      }
    });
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
            minHeight: "100dvh",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            padding: "24px 20px 48px",
            position: "relative",
          }}
        >
          {/* Settings button */}
          <button
            onClick={() => setSettingsOpen(true)}
            style={{
              position: "fixed",
              top: 16,
              right: 16,
              width: 38,
              height: 38,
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
              <div style={{ display: "flex", gap: 6 }}>
                {CHAT_TTL_OPTIONS.map((option) => (
                  <button
                    key={option}
                    onClick={() => setTtl(option)}
                    style={{
                      flex: 1,
                      padding: "8px 4px",
                      borderRadius: "var(--r-md)",
                      background: ttl === option ? "rgba(255,92,58,0.12)" : "var(--panel2)",
                      border: `1.5px solid ${ttl === option ? "var(--fg)" : "var(--border)"}`,
                      color: ttl === option ? "var(--fg)" : "var(--text-muted)",
                      fontSize: 12,
                      fontWeight: ttl === option ? 700 : 400,
                      cursor: "pointer",
                      transition: "all 150ms",
                      textAlign: "center",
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

            {/* Start chat button */}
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

            {/* Random chat */}
            {prefs.randomChatAvailable && (
              <Button
                variant="secondary"
                size="lg"
                fullWidth
                onClick={() => navigate("/match")}
                icon={<Shuffle size={16} />}
                iconPosition="left"
              >
                Random chat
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
                  marginBottom: 8,
                }}
              >
                Chat code
              </label>

              <div style={{ position: "relative" }}>
                <input
                  ref={inputRef}
                  value={code}
                  onChange={(e) => handleCodeChange(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && isValid && chatStatus !== "full") handleJoin(); }}
                  placeholder="12-character code"
                  maxLength={CODE_LEN}
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  style={{
                    width: "100%",
                    padding: "10px 14px",
                    background: "var(--panel2)",
                    border: `1.5px solid ${codeError ? "var(--danger)" : isValid ? "var(--success)" : "var(--border)"}`,
                    borderRadius: "var(--r-lg)",
                    color: "var(--text-primary)",
                    fontSize: 16,
                    fontFamily: "var(--font-mono)",
                    letterSpacing: "0.1em",
                    textTransform: "uppercase",
                    outline: "none",
                    transition: "border-color 150ms",
                  }}
                />

                <button
                  onClick={handlePaste}
                  style={{
                    position: "absolute",
                    right: 10,
                    top: "50%",
                    transform: "translateY(-50%)",
                    fontSize: 12,
                    color: "var(--text-muted)",
                    background: "none",
                    border: "none",
                    cursor: "pointer",
                    padding: "2px 4px",
                  }}
                >
                  Paste
                </button>
              </div>

              {/* Status / error */}
              {codeError && (
                <p
                  style={{
                    fontSize: 12,
                    color: "var(--danger)",
                    marginTop: 6,
                  }}
                >
                  {codeError}
                </p>
              )}
              {!codeError && codeStatusLabel && (
                <p
                  style={{
                    fontSize: 12,
                    color: codeStatusLabel.color,
                    marginTop: 6,
                    display: "flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  {checking ? "Checking…" : codeStatusLabel.text}
                </p>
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
