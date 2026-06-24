import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { X, Moon, Sun, Monitor, Info, RotateCcw, AlertTriangle, ExternalLink } from "lucide-react";
import { useFocusTrap } from "../../hooks/useFocusTrap";
import { Toggle } from "../ui/Toggle";
import { Modal } from "../ui/Modal";
import { Button } from "../ui/Button";
import type { ThemeMode } from "../../state/preferences";
import { ChatEvents } from "@brnr/contracts";
import type { ReportConcernPayload } from "@brnr/contracts";

type ReportCategory = ReportConcernPayload["category"];

type Props = {
  open: boolean;
  onClose: () => void;
  themeMode: ThemeMode;
  soundEnabled: boolean;
  showReadReceipts: boolean;
  randomChatAvailable: boolean;
  onThemeChange: (mode: ThemeMode) => void;
  onSoundChange: (v: boolean) => void;
  onReadReceiptsChange: (v: boolean) => void;
  onRandomChatChange: (v: boolean) => void;
  onResetOnboarding: () => void;
  /** P6/D5: optional chat-level props (only when inside a chat) */
  chatId?: string;
  isRandomMatch?: boolean;
  onNextStranger?: () => void;
};

const THEME_OPTIONS: { mode: ThemeMode; label: string; icon: React.ReactNode }[] = [
  { mode: "dark",   label: "Dark",   icon: <Moon size={15} />    },
  { mode: "light",  label: "Light",  icon: <Sun size={15} />     },
  { mode: "system", label: "System", icon: <Monitor size={15} /> },
];

const REPORT_CATEGORIES: { value: ReportCategory; label: string }[] = [
  { value: "SPAM",          label: "Spam" },
  { value: "THREATENING",   label: "Threatening content" },
  { value: "INAPPROPRIATE", label: "Inappropriate content" },
  { value: "OTHER",         label: "Other" },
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
  randomChatAvailable,
  onThemeChange,
  onSoundChange,
  onReadReceiptsChange,
  onRandomChatChange,
  onResetOnboarding,
  chatId,
  isRandomMatch = false,
  onNextStranger,
}: Props): React.ReactElement | null {
  const [reportOpen, setReportOpen] = useState(false);
  const [reportCategory, setReportCategory] = useState<ReportCategory | null>(null);
  const [reportSent, setReportSent] = useState(false);
  const [nextConfirmOpen, setNextConfirmOpen] = useState(false);

  const drawerRef = useRef<HTMLDivElement>(null);
  useFocusTrap(drawerRef, open && !reportOpen && !nextConfirmOpen);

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

  function handleReport() {
    if (!reportCategory || !chatId) return;
    // Emit via a global socket reference isn't available here, so we use a
    // CustomEvent that ChatPage can intercept, or we emit directly if a ref is
    // passed. For now, dispatch a DOM custom event as the simplest approach.
    const payload: ReportConcernPayload = { chatId: chatId as ReportConcernPayload["chatId"], category: reportCategory };
    window.dispatchEvent(new CustomEvent(ChatEvents.ReportConcern, { detail: payload }));
    setReportSent(true);
  }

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
                description="Play sounds for messages and events"
              />
            </Row>
          </Section>

          {/* Privacy */}
          <Section title="Privacy">
            <Row>
              <Toggle
                checked={showReadReceipts}
                onChange={onReadReceiptsChange}
                label="Read receipts"
                description="Show when you've seen messages"
              />
            </Row>
            <Row border={false}>
              <Toggle
                checked={randomChatAvailable}
                onChange={onRandomChatAvailable => { onRandomChatChange(onRandomChatAvailable); }}
                label="Random chat"
                description="Allow random matching with strangers"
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
                    Burner chats. No accounts. No history.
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
                Privacy Policy
              </Link>
            </Row>
          </Section>

          {/* P6 — Report a concern (only inside a chat) */}
          {chatId && (
            <Section title="Safety">
              <Row border={false}>
                <button
                  onClick={() => { setReportOpen(true); setReportSent(false); setReportCategory(null); }}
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
            Zero PII · AGPLv3 · End-to-end encrypted
          </p>
        </div>

        {/* D5 — Next 🔥 button (only for random matches) */}
        {isRandomMatch && randomChatAvailable && onNextStranger && (
          <div
            style={{
              padding: "16px 20px calc(16px + env(safe-area-inset-bottom, 0px))",
              borderTop: "1px solid var(--border)",
              background: "var(--bg)",
            }}
          >
            <button
              onClick={() => setNextConfirmOpen(true)}
              style={{
                width: "100%",
                padding: "16px",
                minHeight: 56,
                background: "var(--fg)",
                border: "none",
                borderRadius: "var(--r-lg)",
                color: "#fff",
                fontSize: 16,
                fontWeight: 700,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                fontFamily: "var(--font-sans)",
              }}
            >
              Next 🔥
            </button>
          </div>
        )}
      </div>
    </div>

    {/* P6 — Report concern modal */}
    <Modal
      open={reportOpen}
      onClose={() => setReportOpen(false)}
      title="Report a concern"
    >
      {reportSent ? (
        <div style={{ textAlign: "center", padding: "20px 0" }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>✅</div>
          <p style={{ fontSize: 16, fontWeight: 700, color: "var(--text-primary)", marginBottom: 8 }}>
            Report received
          </p>
          <p style={{ fontSize: 14, color: "var(--text-muted)", lineHeight: 1.5 }}>
            Thank you for helping keep BRNR safe.
          </p>
          <button
            onClick={() => setReportOpen(false)}
            style={{
              marginTop: 24,
              padding: "12px 32px",
              minHeight: 44,
              background: "var(--panel2)",
              border: "1px solid var(--border)",
              borderRadius: "var(--r-lg)",
              color: "var(--text-primary)",
              fontSize: 14,
              fontWeight: 600,
              cursor: "pointer",
              fontFamily: "var(--font-sans)",
            }}
          >
            Done
          </button>
        </div>
      ) : (
        <>
          <p style={{ fontSize: 14, color: "var(--text-muted)", marginBottom: 16, lineHeight: 1.5 }}>
            Select the type of concern:
          </p>
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 20 }}>
            {REPORT_CATEGORIES.map(({ value, label }) => (
              <button
                key={value}
                onClick={() => setReportCategory(value)}
                style={{
                  padding: "14px 16px",
                  minHeight: 48,
                  borderRadius: "var(--r-lg)",
                  background: reportCategory === value ? "rgba(255,59,48,0.1)" : "var(--panel2)",
                  border: `1.5px solid ${reportCategory === value ? "var(--danger)" : "var(--border)"}`,
                  color: reportCategory === value ? "var(--danger)" : "var(--text-primary)",
                  textAlign: "left",
                  fontSize: 14,
                  fontWeight: reportCategory === value ? 600 : 400,
                  cursor: "pointer",
                  transition: "all 150ms",
                  fontFamily: "var(--font-sans)",
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div style={{ display: "flex", gap: 10 }}>
            <Button
              variant="secondary"
              size="md"
              fullWidth
              onClick={() => setReportOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              size="md"
              fullWidth
              disabled={!reportCategory}
              onClick={handleReport}
            >
              Send report
            </Button>
          </div>
        </>
      )}
    </Modal>

    {/* D5 — Next stranger confirmation modal */}
    <Modal
      open={nextConfirmOpen}
      onClose={() => setNextConfirmOpen(false)}
      title="Find a new stranger?"
    >
      <p style={{ fontSize: 14, color: "var(--text-muted)", lineHeight: 1.6, marginBottom: 20 }}>
        Leave this conversation and find a new stranger? This will permanently end the current chat.
      </p>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <button
          onClick={() => {
            setNextConfirmOpen(false);
            onClose();
            onNextStranger?.();
          }}
          style={{
            padding: "16px",
            minHeight: 56,
            background: "var(--fg)",
            border: "none",
            borderRadius: "var(--r-lg)",
            color: "#fff",
            fontSize: 16,
            fontWeight: 700,
            cursor: "pointer",
            fontFamily: "var(--font-sans)",
          }}
        >
          Next 🔥
        </button>
        <Button
          variant="secondary"
          size="md"
          fullWidth
          onClick={() => setNextConfirmOpen(false)}
        >
          Cancel
        </Button>
      </div>
    </Modal>
    </>
  );
}
