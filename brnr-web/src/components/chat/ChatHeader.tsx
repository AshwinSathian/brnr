import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Ban, Copy, Flag, Share2, Shield, Settings, MoreVertical, Loader2 } from "lucide-react";
import { formatChatCode } from "../../chatUtils";
import { formatSafetyCode, safetyCodeFromGroups, type SafetyCode } from "../../crypto/safetyCode";
import { Modal } from "../ui/Modal";

type ConnectionStatus = "disconnected" | "connecting" | "connected" | "error";

// ── P5 Burn Clock hook ────────────────────────────────────────────────────────
type BurnUrgency = "normal" | "warning" | "critical";

export function useBurnClock(expiresAt: string | null): { label: string; urgency: BurnUrgency } {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!expiresAt) return;
    const msRemaining = new Date(expiresAt).getTime() - Date.now();
    const underFiveMin = msRemaining < 5 * 60 * 1000;
    const interval = setInterval(
      () => setNow(Date.now()),
      underFiveMin ? 1000 : 60_000,
    );
    return () => clearInterval(interval);
  }, [expiresAt, now]);

  if (!expiresAt) return { label: "Session", urgency: "normal" };

  const diffMs = new Date(expiresAt).getTime() - now;
  if (diffMs <= 0) return { label: "Burned", urgency: "critical" };

  const totalSec = Math.floor(diffMs / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  let label: string;
  let urgency: BurnUrgency;

  if (diffMs > 60 * 60 * 1000) {
    label = `${hrs}h ${mins}m`;
    urgency = "normal";
  } else if (diffMs > 15 * 60 * 1000) {
    label = `${mins}m`;
    urgency = "warning";
  } else {
    label = `${mins}m ${secs}s`;
    urgency = "critical";
  }

  return { label, urgency };
}
// ─────────────────────────────────────────────────────────────────────────────

type Props = {
  chatId: string;
  status: ConnectionStatus;
  onLeave: () => void;
  onPanicWipe: () => void;
  onShareCode?: () => void;
  onOpenSettings?: () => void;
  onShowSafety?: () => void;
  onReport?: () => void;
  onBlock?: () => void;
  /** Safety number groups (12 × 5 digits) for the pinned peer. */
  safetyGroups?: ReadonlyArray<string> | null;
  /** P5: ISO string when this chat expires; null = session-only */
  expiresAt?: string | null;
  /** D4: true when peer sent an event in the last 30s */
  peerActiveRecently?: boolean;
  /** Chat-scoped nickname the peer set for themselves, if any */
  peerNickname?: string | null;
};

const STATUS: Record<ConnectionStatus, { dot: string; label: string; pulse: boolean }> = {
  connecting:   { dot: "#D97706",           label: "Connecting…",      pulse: true  },
  connected:    { dot: "var(--success)",    label: "Encrypted",        pulse: false },
  disconnected: { dot: "var(--text-muted)", label: "Disconnected",     pulse: false },
  error:        { dot: "var(--danger)",     label: "Can't reach BRNR", pulse: false },
};


type MenuItemProps = {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  danger?: boolean;
  hasBorder?: boolean;
};

function MenuItem({ icon, label, onClick, danger = false, hasBorder = true }: MenuItemProps) {
  return (
    <button
      onClick={onClick}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        width: "100%",
        padding: "12px 16px",
        textAlign: "left",
        fontSize: 14,
        fontFamily: "var(--font-sans)",
        fontWeight: 400,
        color: danger ? "var(--danger)" : "var(--text-primary)",
        background: "none",
        border: "none",
        borderTop: hasBorder ? "1px solid var(--border)" : "none",
        cursor: "pointer",
        transition: "background 100ms",
      }}
      onMouseEnter={(e) => {
        (e.currentTarget as HTMLButtonElement).style.background = danger
          ? "rgba(255,59,48,0.08)"
          : "var(--panel)";
      }}
      onMouseLeave={(e) => {
        (e.currentTarget as HTMLButtonElement).style.background = "none";
      }}
    >
      <span style={{ display: "flex", opacity: 0.75 }}>{icon}</span>
      {label}
    </button>
  );
}

const iconBtnStyle: React.CSSProperties = {
  width: 44,
  height: 44,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  borderRadius: "var(--r-md)",
  background: "none",
  border: "none",
  color: "var(--text-muted)",
  cursor: "pointer",
  flexShrink: 0,
  transition: "color 150ms, background 150ms",
};

export function ChatHeader({
  chatId,
  status,
  onLeave,
  onPanicWipe,
  onShareCode,
  onOpenSettings,
  onShowSafety,
  onReport,
  onBlock,
  safetyGroups,
  expiresAt = null,
  peerActiveRecently = false,
  peerNickname = null,
}: Props): React.ReactElement {
  const [copied, setCopied] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [safetyCode, setSafetyCode] = useState<SafetyCode | null>(null);
  const [safetyModalOpen, setSafetyModalOpen] = useState(false);
  const [burnExplainerOpen, setBurnExplainerOpen] = useState(false);

  // P5 — burn clock
  const { label: burnLabel, urgency: burnUrgency } = useBurnClock(expiresAt);
  const burnColor =
    burnUrgency === "critical"
      ? "var(--danger)"
      : burnUrgency === "warning"
      ? "#D97706"
      : "var(--text-muted)";

  useEffect(() => {
    setSafetyCode(safetyGroups ? safetyCodeFromGroups(safetyGroups) : null);
  }, [safetyGroups]);

  const { dot, pulse } = STATUS[status];
  // Connected is not encrypted yet: there is nothing to encrypt to until the contact's keys arrive.
  const label = status === "connected" && !safetyGroups ? "Connected" : STATUS[status].label;

  async function handleShare() {
    const url = `${window.location.origin}/?c=${chatId}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: "Join my BRNR chat", url });
        onShareCode?.();
      } catch (err) {
        // AbortError = user dismissed share sheet — not an error
        if (err instanceof Error && err.name !== "AbortError") throw err;
      }
    } else {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      onShareCode?.();
    }
  }

  async function handleCopy() {
    await navigator.clipboard.writeText(chatId.toUpperCase());
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  function closeMenu() { setMenuOpen(false); }

  return (
    <>
    <header
      style={{
        display: "flex",
        alignItems: "center",
        padding: "0 8px 0 4px",
        height: "var(--header-h)",
        borderBottom: "1px solid var(--border)",
        background: "var(--bg)",
        backdropFilter: "blur(16px)",
        WebkitBackdropFilter: "blur(16px)",
        position: "sticky",
        top: 0,
        zIndex: 100,
        gap: 2,
      }}
    >
      {/* ← Leave */}
      <button
        onClick={onLeave}
        aria-label="Leave chat"
        style={iconBtnStyle}
        onMouseEnter={(e) => {
          (e.currentTarget as HTMLButtonElement).style.color = "var(--text-primary)";
          (e.currentTarget as HTMLButtonElement).style.background = "var(--panel)";
        }}
        onMouseLeave={(e) => {
          (e.currentTarget as HTMLButtonElement).style.color = "var(--text-muted)";
          (e.currentTarget as HTMLButtonElement).style.background = "none";
        }}
      >
        <ArrowLeft size={20} />
      </button>

      {/* Identity */}
      <div style={{ flex: 1, minWidth: 0, padding: "0 4px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <div
            style={{
              fontFamily: "var(--font-mono)",
              fontWeight: 700,
              fontSize: 14,
              color: "var(--text-primary)",
              letterSpacing: "0.08em",
              lineHeight: 1.15,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {formatChatCode(chatId)}
          </div>

          {/* D4 — Peer activity pulsing dot */}
          {peerActiveRecently && (
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: "50%",
                background: "var(--fg)",
                display: "inline-block",
                flexShrink: 0,
                animation: "statusPulse 1.8s ease-in-out infinite",
              }}
              title="Active recently"
            />
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 5, marginTop: 3 }}>
          <span
            style={{
              width: 6,
              height: 6,
              borderRadius: "50%",
              background: dot,
              display: "block",
              flexShrink: 0,
              animation: pulse ? "statusPulse 1.4s ease-in-out infinite" : "none",
            }}
          />
          <span
            style={{
              fontSize: 11,
              color: status === "connected" ? "var(--text-muted)" : dot,
              fontWeight: 500,
              lineHeight: 1,
            }}
          >
            {label}
          </span>
          {peerNickname && (
            <span
              style={{
                fontSize: 11,
                color: "var(--text-muted)",
                fontWeight: 500,
                lineHeight: 1,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              · {peerNickname}
            </span>
          )}
          {status === "connecting" && (
            <Loader2
              size={10}
              style={{ animation: "spin 0.9s linear infinite", color: "#D97706", flexShrink: 0 }}
            />
          )}

          {/* P5 — Burn clock */}
          <span
            style={{
              display: "flex",
              alignItems: "center",
              gap: 3,
              marginLeft: 4,
              fontSize: 11,
              color: burnColor,
              fontWeight: burnUrgency !== "normal" ? 600 : 400,
              animation:
                burnUrgency === "critical"
                  ? "pulse 1.2s ease-in-out infinite"
                  : burnUrgency === "warning"
                  ? "pulse 2s ease-in-out infinite"
                  : "none",
            }}
          >
            <span style={{ fontSize: 11 }}>🔥</span>
            {burnLabel}
          </span>
          {/* Safety code emoji chips */}
          {safetyCode && (
            <button
              onClick={() => setSafetyModalOpen(true)}
              title="Check safety number"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 2,
                background: "none",
                border: "none",
                cursor: "pointer",
                padding: "1px 4px",
                borderRadius: "var(--r-sm)",
                marginLeft: 4,
                opacity: 0.75,
                transition: "opacity 150ms",
              }}
              onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.opacity = "1"; }}
              onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.opacity = "0.75"; }}
            >
              {safetyCode.emojis.map((emoji, i) => (
                <span key={i} style={{ fontSize: 11, lineHeight: 1 }}>{emoji}</span>
              ))}
            </button>
          )}
        </div>
      </div>

      {/* T4 — Burn explainer button */}
      <button
        onClick={() => setBurnExplainerOpen(true)}
        aria-label="What happens when this chat burns?"
        title="What happens when this chat burns?"
        style={{
          ...iconBtnStyle,
          fontSize: 15,
        }}
        onMouseEnter={(e) => {
          (e.currentTarget as HTMLButtonElement).style.color = "var(--text-primary)";
          (e.currentTarget as HTMLButtonElement).style.background = "var(--panel)";
        }}
        onMouseLeave={(e) => {
          (e.currentTarget as HTMLButtonElement).style.color = "var(--text-muted)";
          (e.currentTarget as HTMLButtonElement).style.background = "none";
        }}
      >
        ⓘ
      </button>

      {/* Share */}
      <button
        onClick={handleShare}
        aria-label="Share chat"
        title={copied ? "Link copied!" : "Share chat"}
        style={{
          ...iconBtnStyle,
          color: copied ? "var(--success)" : "var(--text-muted)",
        }}
        onMouseEnter={(e) => {
          (e.currentTarget as HTMLButtonElement).style.color = copied ? "var(--success)" : "var(--text-primary)";
          (e.currentTarget as HTMLButtonElement).style.background = "var(--panel)";
        }}
        onMouseLeave={(e) => {
          (e.currentTarget as HTMLButtonElement).style.color = copied ? "var(--success)" : "var(--text-muted)";
          (e.currentTarget as HTMLButtonElement).style.background = "none";
        }}
      >
        <Share2 size={17} />
      </button>

      {/* ⋮ Overflow menu */}
      <div style={{ position: "relative" }}>
        <button
          onClick={() => setMenuOpen((v) => !v)}
          aria-label="More options"
          aria-expanded={menuOpen}
          style={{
            ...iconBtnStyle,
            color: menuOpen ? "var(--text-primary)" : "var(--text-muted)",
            background: menuOpen ? "var(--panel)" : "none",
          }}
        >
          <MoreVertical size={18} />
        </button>

        {menuOpen && (
          <>
            <div style={{ position: "fixed", inset: 0, zIndex: 400 }} onClick={closeMenu} />
            <div
              style={{
                position: "absolute",
                right: 0,
                top: "calc(100% + 4px)",
                zIndex: 500,
                background: "var(--panel2)",
                border: "1px solid var(--border)",
                borderRadius: "var(--r-lg)",
                overflow: "hidden",
                boxShadow: "var(--shadow-lg)",
                minWidth: 200,
                animation: "scaleIn 140ms var(--ease-out) both",
                transformOrigin: "top right",
              }}
            >
              <MenuItem
                icon={<Copy size={14} />}
                label={copied ? "Copied!" : "Copy code"}
                onClick={() => { void handleCopy().then(closeMenu); }}
                hasBorder={false}
              />
              {onShowSafety && (
                <MenuItem
                  icon={<Shield size={14} />}
                  label="Safety number"
                  onClick={() => { closeMenu(); onShowSafety!(); }}
                />
              )}
              {onOpenSettings && (
                <MenuItem
                  icon={<Settings size={14} />}
                  label="Settings"
                  onClick={() => { closeMenu(); onOpenSettings!(); }}
                />
              )}
              {onReport && (
                <MenuItem
                  icon={<Flag size={14} />}
                  label="Report"
                  onClick={() => { closeMenu(); onReport!(); }}
                />
              )}
              {onBlock && (
                <MenuItem
                  icon={<Ban size={14} />}
                  label="Block chat"
                  onClick={() => { closeMenu(); onBlock!(); }}
                  danger
                />
              )}
              <MenuItem
                icon={<span style={{ fontSize: 13 }}>🔥</span>}
                label="Wipe chat"
                onClick={() => { closeMenu(); onPanicWipe(); }}
                danger
              />
            </div>
          </>
        )}
      </div>
    </header>

    {/* Safety code verification modal */}
    <Modal
      open={safetyModalOpen}
      onClose={() => setSafetyModalOpen(false)}
      title="Check safety number"
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          padding: "12px 16px",
          background: "var(--panel2)",
          borderRadius: "var(--r-lg)",
          marginBottom: 16,
        }}
      >
        <Shield size={20} color="var(--fg)" />
        <div>
          <p style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)" }}>
            End-to-end encrypted
          </p>
          <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 2 }}>
            You and your contact get the same safety number from your two keys.
          </p>
        </div>
      </div>
      <p style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.6, marginBottom: 16 }}>
        Read these 12 groups of digits to your contact over a call or in person. If every digit
        matches, no one has swapped in their own keys. Compare the digits; the emoji below are a
        quick shorthand for the same number.
      </p>
      {safetyCode && (
        <div
          style={{
            padding: "16px",
            background: "var(--panel2)",
            borderRadius: "var(--r-lg)",
            border: "1px solid var(--border)",
            textAlign: "center",
          }}
        >
          <p
            style={{
              fontFamily: "var(--font-mono, monospace)",
              fontSize: 16,
              letterSpacing: 1,
              color: "var(--text-primary)",
              whiteSpace: "pre-line",
              margin: 0,
            }}
          >
            {formatSafetyCode(safetyCode)}
          </p>
          <div style={{ display: "flex", justifyContent: "center", gap: 8, marginTop: 14, fontSize: 22 }}>
            {safetyCode.emojis.map((emoji, i) => (
              <span key={i} title={`Emoji ${i + 1}`}>{emoji}</span>
            ))}
          </div>
        </div>
      )}
    </Modal>

    {/* T4 — Burn explainer modal */}
    <Modal
      open={burnExplainerOpen}
      onClose={() => setBurnExplainerOpen(false)}
      title="What happens when this chat burns?"
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
          <span style={{ fontSize: 22, flexShrink: 0 }}>💬</span>
          <div>
            <p style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)", marginBottom: 3 }}>
              Messages
            </p>
            <p style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.5 }}>
              Gone from our server when the timer runs out. Never more than 24 hours.
            </p>
          </div>
        </div>

        <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
          <span style={{ fontSize: 22, flexShrink: 0 }}>🔑</span>
          <div>
            <p style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)", marginBottom: 3 }}>
              Your encryption keys
            </p>
            <p style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.5 }}>
              Your private keys stay in this browser and never reach our server. Clearing site data removes them.
            </p>
          </div>
        </div>

        <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
          <span style={{ fontSize: 22, flexShrink: 0 }}>🔥</span>
          <div>
            <p style={{ fontSize: 14, fontWeight: 600, color: "var(--text-primary)", marginBottom: 3 }}>
              After the burn
            </p>
            <p style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.5 }}>
              No one can get the messages back, including us.
            </p>
          </div>
        </div>

        <div
          style={{
            padding: "12px 16px",
            background: "var(--panel2)",
            borderRadius: "var(--r-lg)",
            border: "1px solid var(--border)",
            marginTop: 4,
          }}
        >
          <Link
            to="/privacy"
            style={{ fontSize: 13, color: "var(--fg)", fontWeight: 500 }}
          >
            Read the privacy policy →
          </Link>
        </div>
      </div>
    </Modal>
    </>
  );
}
