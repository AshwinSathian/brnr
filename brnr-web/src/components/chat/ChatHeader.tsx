import React, { useState } from "react";
import { ArrowLeft, Copy, Share2, Shield, Settings, MoreVertical, Loader2 } from "lucide-react";
import { formatChatCode } from "../../chatUtils";

type ConnectionStatus = "disconnected" | "connecting" | "connected" | "error";

type Props = {
  chatId: string;
  status: ConnectionStatus;
  onLeave: () => void;
  onPanicWipe: () => void;
  onShareCode?: () => void;
  onOpenSettings?: () => void;
  onShowSafety?: () => void;
};

const STATUS: Record<ConnectionStatus, { dot: string; label: string; pulse: boolean }> = {
  connecting:   { dot: "#D97706",           label: "Connecting…",      pulse: true  },
  connected:    { dot: "var(--success)",    label: "Encrypted",        pulse: false },
  disconnected: { dot: "var(--text-muted)", label: "Disconnected",     pulse: false },
  error:        { dot: "var(--danger)",     label: "Connection error", pulse: false },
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
  width: 38,
  height: 38,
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
}: Props): React.ReactElement {
  const [copied, setCopied] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const { dot, label, pulse } = STATUS[status];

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
          {status === "connecting" && (
            <Loader2
              size={10}
              style={{ animation: "spin 0.9s linear infinite", color: "#D97706", flexShrink: 0 }}
            />
          )}
        </div>
      </div>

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
  );
}
