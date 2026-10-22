import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { X, Moon, Sun, Monitor, Info, RotateCcw, AlertTriangle, ExternalLink, UserRound } from "lucide-react";
import { useFocusTrap } from "../../hooks/useFocusTrap";
import { Toggle } from "../ui/Toggle";
import type { ThemeMode } from "../../state/preferences";
import { NICKNAME_MAX_LEN } from "@brnr/contracts";

type Props = {
  open: boolean;
  onClose: () => void;
  themeMode: ThemeMode;
  soundEnabled: boolean;
  showReadReceipts: boolean;
  onThemeChange: (mode: ThemeMode) => void;
  onSoundChange: (v: boolean) => void;
  onReadReceiptsChange: (v: boolean) => void;
  onResetOnboarding: () => void;
  /** P6: optional chat-level prop (only when inside a chat) */
  chatId?: string;
  /** Chat-scoped nickname UI (only when inside a chat) */
  myNickname?: string | null;
  onSetNickname?: (nickname: string) => void;
  /** Opens the chat's report flow (ReportModal), which really sends a report. */
  onReport?: () => void;
};

const THEME_OPTIONS: { mode: ThemeMode; label: string; icon: React.ReactNode }[] = [
  { mode: "dark",   label: "Dark",   icon: <Moon size={15} />    },
  { mode: "light",  label: "Light",  icon: <Sun size={15} />     },
  { mode: "system", label: "System", icon: <Monitor size={15} /> },
];

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div style={{ marginBottom: 28 }}>
      <p
        style={{
          fontSize: 11,
          fontWeight: 700,
          letterSpacing: "0.08em",
          textTransform: "uppercase",
          color: "var(--text-muted)",
          marginBottom: 12,
        }}
      >
        {title}
      </p>
      <div
        style={{
          background: "var(--panel)",
          border: "1px solid var(--border)",
          borderRadius: "var(--r-lg)",
          overflow: "hidden",
        }}
      >
        {children}
      </div>
    </div>
  );
}

function Row({
  children,
  border = true,
}: {
  children: React.ReactNode;
  border?: boolean;
}): React.ReactElement {
  return (
    <div
      style={{
        padding: "14px 16px",
        borderBottom: border ? "1px solid var(--border)" : "none",
      }}
    >
      {children}
    </div>
  );
}

export function SettingsDrawer({
  open,
  onClose,
  themeMode,
  soundEnabled,
  showReadReceipts,
  onThemeChange,
  onSoundChange,
  onReadReceiptsChange,
  onResetOnboarding,
  chatId,
  myNickname,
  onSetNickname,
  onReport,
}: Props): React.ReactElement | null {
  const [nicknameDraft, setNicknameDraft] = useState(myNickname ?? "");

  useEffect(() => {
    setNicknameDraft(myNickname ?? "");
  }, [myNickname, open]);

  const drawerRef = useRef<HTMLDivElement>(null);
  useFocusTrap(drawerRef, open);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKey);
    // Lock scroll on #root (not body) — body.overflow is unreliable on iOS
    const rootEl = document.getElementById("root");
    if (rootEl) rootEl.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handleKey);
      if (rootEl) rootEl.style.overflow = "";
    };
  }, [open, onClose]);


  if (!open) return null;

  return (
    <>
    <div
      style={{ position: "fixed", inset: 0, zIndex: 800 }}
    >
      {/* Backdrop */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: "var(--overlay)",
          backdropFilter: "blur(4px)",
          animation: "fadeIn 200ms var(--ease-out) both",
        }}
        onClick={onClose}
      />

      {/* Drawer panel */}
      <div
        ref={drawerRef}
        role="dialog"
        aria-labelledby="settings-title"
        aria-modal="true"
        style={{
          position: "absolute",
          top: 0,
          right: 0,
          bottom: 0,
          width: "min(360px, 90vw)",
          background: "var(--bg)",
          borderLeft: "1px solid var(--border)",
          overflowY: "auto",
          animation: "slideInRight 280ms var(--ease-out) both",
          boxShadow: "var(--shadow-lg)",
          display: "flex",
          flexDirection: "column",
        }}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "calc(16px + env(safe-area-inset-top, 0px)) 20px 16px",
            borderBottom: "1px solid var(--border)",
            position: "sticky",
            top: 0,
            background: "var(--bg)",
            zIndex: 1,
          }}
        >
          <h2 id="settings-title" style={{ fontSize: 17, fontWeight: 700, color: "var(--text-primary)" }}>
            Settings
          </h2>
          <button
            onClick={onClose}
            style={{
              width: 44,
              height: 44,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              borderRadius: "50%",
              background: "var(--panel2)",
              border: "none",
              color: "var(--text-muted)",
              cursor: "pointer",
            }}
            aria-label="Close settings"
          >
            <X size={16} />
          </button>
        </div>

        {/* Content */}
        <div style={{ padding: "24px 20px", flex: 1 }}>
          {/* Appearance */}
          <Section title="Appearance">
            <div style={{ padding: "12px 16px" }}>
              <p style={{ fontSize: 13, color: "var(--text-muted)", marginBottom: 10 }}>
                Theme
              </p>
              <div style={{ display: "flex", gap: 8 }}>
                {THEME_OPTIONS.map(({ mode, label, icon }) => (
                  <button
                    key={mode}
                    onClick={() => onThemeChange(mode)}
                    style={{
                      flex: 1,
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      gap: 6,
                      padding: "10px 8px",
                      minHeight: 56,
                      borderRadius: "var(--r-md)",
                      background: themeMode === mode ? "rgba(255,92,58,0.12)" : "var(--panel2)",
                      border: `1.5px solid ${themeMode === mode ? "var(--fg)" : "var(--border)"}`,
                      color: themeMode === mode ? "var(--fg)" : "var(--text-muted)",
                      cursor: "pointer",
                      fontSize: 12,
                      fontWeight: themeMode === mode ? 600 : 400,
                      transition: "all 150ms",
                      fontFamily: "var(--font-sans)",
                    }}
                  >
                    {icon}
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </Section>

          {/* Sound & notifications */}
          <Section title="Sound">
            <Row border={false}>
              <Toggle
                checked={soundEnabled}
                onChange={onSoundChange}
                label="Sound effects"
                description="Sounds for new messages and chat events"
              />
            </Row>
          </Section>

          {/* Privacy */}
          <Section title="Privacy">
            <Row border={false}>
              <Toggle
                checked={showReadReceipts}
                onChange={onReadReceiptsChange}
                label="Read receipts"
                description="Send yours and see when they read your messages"
              />
            </Row>
          </Section>

          {/* About */}
          <Section title="About">
            <Row>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <Info size={16} color="var(--text-muted)" />
                <div>
                  <p style={{ fontSize: 14, color: "var(--text-primary)", fontWeight: 500 }}>BRNR</p>
                  <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 1 }}>
                    Burner chats for two. No accounts.
                  </p>
                </div>
              </div>
            </Row>
            <Row>
              <button
                onClick={() => { onResetOnboarding(); onClose(); }}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  width: "100%",
                  minHeight: 44,
                  background: "none",
                  border: "none",
                  color: "var(--text-muted)",
                  fontSize: 14,
                  cursor: "pointer",
                  padding: 0,
                  textAlign: "left",
                  fontFamily: "var(--font-sans)",
                }}
              >
                <RotateCcw size={15} />
                Reset onboarding
              </button>
            </Row>
            <Row border={false}>
              <Link
                to="/privacy"
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  color: "var(--text-muted)",
                  fontSize: 14,
                  minHeight: 44,
                  textDecoration: "none",
                }}
              >
                <ExternalLink size={15} />
                Privacy policy
              </Link>
            </Row>
          </Section>

          {/* Chat-scoped nickname — ephemeral, not persisted beyond this chat */}
          {chatId && onSetNickname && (
            <Section title="Nickname">
              <Row border={false}>
                <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 10 }}>
                  Shown only in this chat. It isn't end-to-end encrypted, so our server can see it.
                </p>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <UserRound size={15} color="var(--text-muted)" style={{ flexShrink: 0 }} />
                  <input
                    type="text"
                    value={nicknameDraft}
                    onChange={(e) => setNicknameDraft(e.target.value.slice(0, NICKNAME_MAX_LEN))}
                    onBlur={() => onSetNickname(nicknameDraft)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        onSetNickname(nicknameDraft);
                        (e.target as HTMLInputElement).blur();
                      }
                    }}
                    placeholder="Your nickname in this chat"
                    maxLength={NICKNAME_MAX_LEN}
                    style={{
                      flex: 1,
                      minHeight: 40,
                      padding: "8px 12px",
                      borderRadius: "var(--r-md)",
                      border: "1px solid var(--border)",
                      background: "var(--panel2)",
                      color: "var(--text-primary)",
                      fontSize: 14,
                      fontFamily: "var(--font-sans)",
                    }}
                  />
                </div>
              </Row>
            </Section>
          )}

          {/* P6 — Report a concern (only inside a chat) */}
          {chatId && (
            <Section title="Safety">
              <Row border={false}>
                <button
                  onClick={() => { onClose(); onReport?.(); }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    width: "100%",
                    minHeight: 44,
                    background: "none",
                    border: "none",
                    color: "var(--danger)",
                    fontSize: 14,
                    cursor: "pointer",
                    padding: 0,
                    textAlign: "left",
                    fontFamily: "var(--font-sans)",
                  }}
                >
                  <AlertTriangle size={15} />
                  Report a concern
                </button>
              </Row>
            </Section>
          )}

          <p style={{ fontSize: 12, color: "var(--text-muted)", textAlign: "center", lineHeight: 1.5 }}>
            No accounts · End-to-end encrypted · Not independently audited
          </p>
        </div>
      </div>
    </div>

    </>
  );
}
