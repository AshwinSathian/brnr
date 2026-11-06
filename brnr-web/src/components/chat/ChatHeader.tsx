import React, { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Ban, Copy, Flag, Share2, Shield, Settings, MoreVertical, Info, Flame, MessageSquare, KeyRound } from "lucide-react";
import type { ChatTtlOption } from "@brnr/contracts";
import { chatLink, formatChatCode } from "../../lib/chatCode";
import { formatSafetyCode, safetyCodeFromGroups, type SafetyCode } from "../../crypto/safetyCode";
import { Dialog } from "../ui/Dialog";
import { Menu, MenuItem, MenuSeparator } from "../ui/Menu";
import type { ConnectionStatus } from "../../chat/state";

// The chat's timer: how long each message lives on the server after it is sent.
const TTL_LABEL: Record<ChatTtlOption, { short: string; title: string }> = {
  "1h": { short: "1h", title: "Each message burns 1 hour after it's sent" },
  "4h": { short: "4h", title: "Each message burns 4 hours after it's sent" },
  "24h": { short: "24h", title: "Each message burns 24 hours after it's sent" },
  session: { short: "Session", title: "Gone when you both leave, or after 24 hours" },
};

type Props = {
  chatId: string;
  status: ConnectionStatus;
  onLeave: () => void;
  onPanicWipe: () => void;
  onOpenSettings?: () => void;
  onShowSafety?: () => void;
  onReport?: () => void;
  onBlock?: () => void;
  /** Safety number groups (12 × 5 digits) for the pinned peer. */
  safetyGroups?: ReadonlyArray<string> | null;
  /** The chat's message timer, once the server has said; null until then. */
  chatTtl?: ChatTtlOption | null;
  /** Chat-scoped nickname the peer set for themselves, if any */
  peerNickname?: string | null;
  /** The ⋮ trigger; dialogs opened from the menu return focus here. */
  menuTriggerRef: React.RefObject<HTMLButtonElement | null>;
};

const STATUS: Record<ConnectionStatus, { color: string; label: string }> = {
  connecting:   { color: "var(--text-muted)",  label: "Connecting…" },
  connected:    { color: "var(--success)",     label: "Encrypted" },
  disconnected: { color: "var(--text-muted)",  label: "Disconnected" },
  error:        { color: "var(--danger)",      label: "Can't reach BRNR" },
};

export function ChatHeader({
  chatId,
  status,
  onLeave,
  onPanicWipe,
  onOpenSettings,
  onShowSafety,
  onReport,
  onBlock,
  safetyGroups,
  chatTtl = null,
  peerNickname = null,
  menuTriggerRef,
}: Props): React.ReactElement {
  const [copied, setCopied] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const [safetyCode, setSafetyCode] = useState<SafetyCode | null>(null);
  const [safetyModalOpen, setSafetyModalOpen] = useState(false);
  const [burnExplainerOpen, setBurnExplainerOpen] = useState(false);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
  }, []);
  const flashCopied = () => {
    setCopied(true);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(false), 2000);
  };

  const ttl = chatTtl ? TTL_LABEL[chatTtl] : null;

  useEffect(() => {
    setSafetyCode(safetyGroups ? safetyCodeFromGroups(safetyGroups) : null);
  }, [safetyGroups]);

  const { color } = STATUS[status];
  // Connected is not encrypted yet: there is nothing to encrypt to until the contact's keys arrive.
  const label = status === "connected" && !safetyGroups ? "Connected" : STATUS[status].label;

  async function handleShare() {
    const url = chatLink(chatId);
    if (navigator.share) {
      try {
        await navigator.share({ title: "Join my BRNR chat", url });
      } catch (err) {
        // AbortError = user dismissed share sheet — not an error
        if (err instanceof Error && err.name !== "AbortError") throw err;
      }
    } else {
      await navigator.clipboard.writeText(url);
      flashCopied();
    }
  }

  async function handleCopy() {
    await navigator.clipboard.writeText(chatId);
    flashCopied();
  }

  return (
    <>
    <header className="chat-header">
      <button type="button" className="icon-btn" onClick={onLeave} aria-label="Back to start">
        <ArrowLeft size={20} className="icon-dir" aria-hidden="true" />
      </button>

      <div className="chat-header-id">
        <div className="mono chat-header-code truncate">{formatChatCode(chatId)}</div>
        <div className="chat-header-status">
          <span className="status-dot" style={{ background: color }} aria-hidden="true" />
          <span style={{ color: status === "connected" ? undefined : color }}>{label}</span>
          {peerNickname && <span className="truncate">· {peerNickname}</span>}
          {ttl && (
            <span title={ttl.title} className="chip">
              <Flame size={12} aria-hidden="true" />
              {ttl.short}
            </span>
          )}
          {safetyCode && (
            <button
              type="button"
              className="chip-btn"
              onClick={() => setSafetyModalOpen(true)}
              aria-label="Check safety number"
              title="Check safety number"
            >
              {safetyCode.emojis.map((emoji, i) => (
                <span key={i} aria-hidden="true">{emoji}</span>
              ))}
            </button>
          )}
        </div>
      </div>

      <button
        type="button"
        className="icon-btn"
        onClick={() => setBurnExplainerOpen(true)}
        aria-label="What happens when this chat burns?"
        title="What happens when this chat burns?"
      >
        <Info size={18} aria-hidden="true" />
      </button>

      <button
        type="button"
        className="icon-btn"
        onClick={() => void handleShare()}
        aria-label="Share chat"
        title={copied ? "Link copied!" : "Share chat"}
      >
        <Share2 size={18} aria-hidden="true" />
      </button>

      <button
        ref={menuTriggerRef}
        type="button"
        className="icon-btn"
        popoverTarget={menuId}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-controls={menuId}
        aria-label="More options"
      >
        <MoreVertical size={18} aria-hidden="true" />
      </button>
      <Menu id={menuId} label="More options" open={menuOpen} onOpenChange={setMenuOpen} anchorRef={menuTriggerRef}>
        <MenuItem icon={<Copy size={16} />} onSelect={() => void handleCopy()}>
          {copied ? "Copied!" : "Copy code"}
        </MenuItem>
        {onShowSafety && (
          <MenuItem icon={<Shield size={16} />} onSelect={onShowSafety}>Safety number</MenuItem>
        )}
        {onOpenSettings && (
          <MenuItem icon={<Settings size={16} />} onSelect={onOpenSettings}>Settings</MenuItem>
        )}
        {onReport && <MenuItem icon={<Flag size={16} />} onSelect={onReport}>Report</MenuItem>}
        <MenuSeparator />
        {onBlock && (
          <MenuItem icon={<Ban size={16} />} onSelect={onBlock} danger>Block chat</MenuItem>
        )}
        <MenuItem icon={<Flame size={16} />} onSelect={onPanicWipe} danger>Wipe chat</MenuItem>
      </Menu>
    </header>

    <Dialog
      open={safetyModalOpen}
      onClose={() => setSafetyModalOpen(false)}
      title="Check safety number"
    >
      <div className="dialog-body">
        <div className="info-block">
          <Shield size={20} aria-hidden="true" />
          <div>
            <p className="toggle-label">End-to-end encrypted</p>
            <p className="body-text">You and your contact get the same safety number from your two keys.</p>
          </div>
        </div>
        <p className="body-text">
          Read these 12 groups of digits to your contact over a call or in person. If every digit
          matches, no one has swapped in their own keys. Compare the digits; the emoji below are a
          quick shorthand for the same number.
        </p>
        {safetyCode && (
          <div className="info-block info-block-col">
            <p className="mono safety-digits">{formatSafetyCode(safetyCode)}</p>
            <p className="safety-emoji">
              {safetyCode.emojis.map((emoji, i) => (
                <span key={i} title={`Emoji ${i + 1}`}>{emoji}</span>
              ))}
            </p>
          </div>
        )}
      </div>
    </Dialog>

    <Dialog
      open={burnExplainerOpen}
      onClose={() => setBurnExplainerOpen(false)}
      title="What happens when this chat burns?"
    >
      <div className="dialog-body">
        <div className="explainer-row">
          <MessageSquare size={20} aria-hidden="true" />
          <div>
            <p className="toggle-label">Messages</p>
            <p className="body-text">Gone from our server when the timer runs out. Never more than 24 hours.</p>
          </div>
        </div>
        <div className="explainer-row">
          <KeyRound size={20} aria-hidden="true" />
          <div>
            <p className="toggle-label">Your encryption keys</p>
            <p className="body-text">
              Your private keys stay in this browser and never reach our server. Clearing site data removes them.
            </p>
          </div>
        </div>
        <div className="explainer-row">
          <Flame size={20} aria-hidden="true" />
          <div>
            <p className="toggle-label">After the burn</p>
            <p className="body-text">No one can get the messages back, including us.</p>
          </div>
        </div>
        <Link to="/privacy" className="settings-link">Read the privacy policy</Link>
      </div>
    </Dialog>
    </>
  );
}
