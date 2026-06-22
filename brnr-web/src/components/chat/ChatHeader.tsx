import React, { useState } from "react";
import { Copy, Share2, LogOut, Shield, Settings, Wifi, WifiOff, Loader2 } from "lucide-react";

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

const STATUS_CONFIG: Record<
  ConnectionStatus,
  { label: string; color: string; icon: React.ReactNode }
> = {
  connecting: {
    label: "Connecting…",
    color: "#D97706",
    icon: <Loader2 size={11} style={{ animation: "spin 0.9s linear infinite" }} />,
  },
  connected: {
    label: "Encrypted · connected",
    color: "var(--success)",
    icon: <Wifi size={11} />,
  },
  disconnected: {
    label: "Disconnected",
    color: "var(--text-muted)",
    icon: <WifiOff size={11} />,
  },
  error: {
    label: "Connection error",
    color: "var(--danger)",
    icon: <WifiOff size={11} />,
  },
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

  const { label, color, icon } = STATUS_CONFIG[status];

  async function handleCopy() {
    await navigator.clipboard.writeText(chatId);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleShare() {
    const shareUrl = `${window.location.origin}/?c=${chatId}`;
    if (navigator.share) {
      await navigator.share({ title: "Join my BRNR chat", url: shareUrl });
    } else {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
    onShareCode?.();
  }

  return (
    <header
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "0 16px",
        height: "var(--header-h)",
        borderBottom: "1px solid var(--border)",
        background: "var(--bg)",
        position: "sticky",
        top: 0,
        zIndex: 100,
        backdropFilter: "blur(12px)",
      }}
    >
      {/* Left: chat identity */}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontFamily: "var(--font-mono)",
            fontWeight: 700,
            fontSize: 15,
            color: "var(--text-primary)",
            letterSpacing: "0.08em",
            lineHeight: 1.2,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {chatId.toUpperCase()}
        </div>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 5,
            color,
            fontSize: 11,
            fontWeight: 500,
            marginTop: 2,
          }}
        >
          {icon}
          {label}
        </div>
      </div>

      {/* Right: action buttons */}
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        {/* Copy code */}
        <button
          onClick={handleCopy}
          title={copied ? "Copied!" : "Copy chat code"}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 5,
            padding: "6px 10px",
            background: copied ? "rgba(48,209,88,0.1)" : "var(--panel)",
            border: `1px solid ${copied ? "rgba(48,209,88,0.3)" : "var(--border)"}`,
            borderRadius: "var(--r-md)",
            color: copied ? "var(--success)" : "var(--text-muted)",
            fontSize: 12,
            fontWeight: 500,
            cursor: "pointer",
            transition: "all 200ms",
            whiteSpace: "nowrap",
          }}
        >
          <Copy size={13} />
          <span className="hidden-xs">{copied ? "Copied!" : "Copy code"}</span>
        </button>

        {/* Share */}
        <button
          onClick={handleShare}
          title="Share chat link"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: 36,
            height: 36,
            borderRadius: "var(--r-md)",
            background: "var(--panel)",
            border: "1px solid var(--border)",
            color: "var(--text-muted)",
            cursor: "pointer",
            transition: "all 150ms",
          }}
          onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.color = "var(--text-primary)"; }}
          onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.color = "var(--text-muted)"; }}
        >
          <Share2 size={15} />
        </button>

        {/* Safety number */}
        {onShowSafety && (
          <button
            onClick={onShowSafety}
            title="Verify identity"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: 36,
              height: 36,
              borderRadius: "var(--r-md)",
              background: "var(--panel)",
              border: "1px solid var(--border)",
              color: "var(--text-muted)",
              cursor: "pointer",
              transition: "all 150ms",
            }}
            onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.color = "var(--fg)"; }}
            onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.color = "var(--text-muted)"; }}
          >
            <Shield size={15} />
          </button>
        )}

        {/* Settings */}
        {onOpenSettings && (
          <button
            onClick={onOpenSettings}
            title="Settings"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: 36,
              height: 36,
              borderRadius: "var(--r-md)",
              background: "var(--panel)",
              border: "1px solid var(--border)",
              color: "var(--text-muted)",
              cursor: "pointer",
              transition: "all 150ms",
            }}
            onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.color = "var(--text-primary)"; }}
            onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.color = "var(--text-muted)"; }}
          >
            <Settings size={15} />
          </button>
        )}

        {/* Leave / overflow menu */}
        <div style={{ position: "relative" }}>
          <button
            onClick={() => setMenuOpen((v) => !v)}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: 36,
              height: 36,
              borderRadius: "var(--r-md)",
              background: "var(--panel)",
              border: "1px solid var(--border)",
              color: "var(--text-muted)",
              cursor: "pointer",
              transition: "all 150ms",
            }}
            onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.color = "var(--text-primary)"; }}
            onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.color = "var(--text-muted)"; }}
            aria-label="Chat options"
            title="Chat options"
          >
            <LogOut size={15} />
          </button>

          {menuOpen && (
            <>
              <div
                style={{ position: "fixed", inset: 0, zIndex: 400 }}
                onClick={() => setMenuOpen(false)}
              />
              <div
                style={{
                  position: "absolute",
                  right: 0,
                  top: "calc(100% + 6px)",
                  zIndex: 500,
                  background: "var(--panel2)",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--r-lg)",
                  overflow: "hidden",
                  boxShadow: "var(--shadow-lg)",
                  minWidth: 172,
                  animation: "scaleIn 150ms var(--ease-out) both",
                }}
              >
                <button
                  onClick={() => { setMenuOpen(false); onLeave(); }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    width: "100%",
                    padding: "12px 16px",
                    textAlign: "left",
                    fontSize: 14,
                    color: "var(--text-primary)",
                    background: "none",
                    border: "none",
                    cursor: "pointer",
                    transition: "background 100ms",
                  }}
                  onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "var(--panel)"; }}
                  onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "none"; }}
                >
                  <LogOut size={14} />
                  Leave chat
                </button>
                <button
                  onClick={() => { setMenuOpen(false); onPanicWipe(); }}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    width: "100%",
                    padding: "12px 16px",
                    textAlign: "left",
                    fontSize: 14,
                    color: "var(--danger)",
                    background: "none",
                    border: "none",
                    borderTop: "1px solid var(--border)",
                    cursor: "pointer",
                    transition: "background 100ms",
                  }}
                  onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "rgba(255,59,48,0.08)"; }}
                  onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "none"; }}
                >
                  <span style={{ fontSize: 14 }}>🔥</span>
                  Wipe chat
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
