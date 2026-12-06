import React, { useId, useState, ViewTransition } from "react";
import {
  ArrowLeft,
  Copy,
  Flag,
  Flame,
  Hourglass,
  KeyRound,
  Lock,
  LogOut,
  MessageSquare,
  Moon,
  MoreVertical,
  RefreshCw,
  Settings,
  Share2,
  Shield,
  ShieldCheck,
  WifiOff,
  DoorOpen,
  Camera,
  ScrollText,
} from "lucide-react";
import { sanitizeNickname, type ChatTtlOption } from "@brnr/contracts";
import { formatChatCode } from "../../lib/chatCode";
import { burnLine, endsAtLabel } from "../../lib/ttlCopy";
import { chipWords } from "./chipWords";
import { Dialog } from "../ui/Dialog";
import { Menu, MenuItem, MenuSeparator } from "../ui/Menu";
import { Fuse } from "./Fuse";
import type { ConnectionStatus, RoomPhase } from "../../chat/state";

type Props = {
  chatId: string;
  phase: RoomPhase;
  status: ConnectionStatus;
  /** This device has no network: the header says so, like the banner (one source, A11Y-6). */
  offline: boolean;
  /** The chat's one session is ready: messages are end-to-end encrypted to them. */
  encrypted: boolean;
  /** They're here but the session never formed (state.stuck). */
  stuck: boolean;
  onBack: () => void;
  onShare: () => void;
  /** The other seat is still free and the link exists: once it's taken, the link only says "already has two people" (ZUX-7). */
  canShare: boolean;
  /** Copies the invite link; null when there's none to share (the creator's, before they join). */
  onCopyLink: (() => void) | null;
  onPanicWipe: () => void;
  onOpenSettings: () => void;
  onShowSafety: () => void;
  onReport: () => void;
  onLeave: () => void;
  onQuickExit: () => void;
  /** The person marked the safety numbers as matching (L4). */
  verified: boolean;
  /** The chat's message timer, once the server has said; null until then. */
  chatTtl: ChatTtlOption | null;
  /** When the chat ends, in local epoch ms (D6); null until the server has said. */
  endsAt: number | null;
  /** "Ends in 3 h 12 min", on the server's clock, to the minute (L7). */
  endsIn: string | null;
  /** 1 h and 4 h chats: countdownLabel of the next message's burn, null with none (ZUX-3). */
  nextBurnIn: string | null;
  /** What's left of the chat's 24 hours, 0–1, for the fuse; null until the server has said. */
  lifeLeft: number | null;
  peerNickname: string | null;
  /** The ⋮ trigger; dialogs opened from the menu return focus here. */
  menuTriggerRef: React.RefObject<HTMLButtonElement | null>;
  /** Opens "What happens when this chat burns?" (the timer chip, and the rail's link). */
  onExplain: () => void;
};

/** The phase line (L3, Appendix B): an icon and words, never colour alone. */
function phaseLine(phase: RoomPhase, status: ConnectionStatus, encrypted: boolean, stuck: boolean, offline: boolean): [React.ReactNode, string] {
  switch (phase) {
    case "waiting":
      return [<Hourglass size={12} />, "Waiting for them to join"];
    case "paired":
      if (encrypted) return [<Lock size={12} />, "Encrypted"];
      return [<KeyRound size={12} />, stuck ? "Couldn't connect" : "Joined, connecting…"];
    case "contactAway":
      return [<Moon size={12} />, "They stepped away"];
    case "contactLeft":
      return [<LogOut size={12} />, "They left this chat"];
    case "reconnecting":
    case "ended":
      if (offline) return [<WifiOff size={12} />, "Offline"];
      return [<RefreshCw size={12} />, status === "connecting" ? "Connecting…" : "Reconnecting…"];
  }
}

export function ChatHeader({
  chatId,
  phase,
  status,
  offline,
  encrypted,
  stuck,
  onBack,
  onShare,
  canShare,
  onCopyLink,
  onPanicWipe,
  onOpenSettings,
  onShowSafety,
  onReport,
  onLeave,
  onQuickExit,
  verified,
  chatTtl,
  endsAt,
  endsIn,
  nextBurnIn,
  lifeLeft,
  peerNickname,
  menuTriggerRef,
  onExplain,
}: Props): React.ReactElement {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const [icon, label] = phaseLine(phase, status, encrypted, stuck, offline);
  const ends = endsAt === null ? null : endsAtLabel(endsAt);
  const nick = peerNickname ? sanitizeNickname(peerNickname) : "";
  const [chipWide, chipNarrow] = chipWords(chatTtl, endsIn, nextBurnIn);
  const burnsBeforeEnd = chatTtl === "1h" || chatTtl === "4h";
  // Keys to compare, with someone still here: the shield, the menu and the rail agree (loupe #11).
  const canCompare = encrypted && phase !== "contactLeft";

  return (
    <header className="chat-header">
        <button type="button" className="icon-btn" onClick={onBack} aria-label="Back to start">
          <ArrowLeft size={20} className="icon-dir" aria-hidden="true" />
        </button>

        <div className="chat-header-id">
          {/* The page's h1 (A11Y-8, UX-18): the code, read as "Chat …". */}
          {/* The invite's code moves up into this place when they join (ui.css "chat-code"). */}
          <ViewTransition name="chat-code">
            <h1 className="mono chat-header-code truncate" translate="no" aria-label={`Chat ${formatChatCode(chatId)}`}>
              {formatChatCode(chatId)}
            </h1>
          </ViewTransition>
          <div className="chat-header-status">
            <span className="chat-header-phase" data-phase={phase}>
              <span aria-hidden="true">{icon}</span>
              {label}
            </span>
            {ends && (
              <button type="button" className="chip-btn" aria-haspopup="dialog" onClick={onExplain}>
                <Flame size={12} aria-hidden="true" />
                {/* Narrow headers show the short form; the name keeps the whole phrase (A11Y-9). */}
                <span className="chip-wide">{chipWide}</span>
                <span className="chip-narrow" aria-hidden="true">{chipNarrow}</span>
                <span className="sr-only"> ({burnsBeforeEnd ? `chat ends ${ends}` : ends})</span>
              </button>
            )}
          </div>
          {/* SEC-9: set by the contact (or the server), so never inside the trust line. */}
          {nick && (
            <p className="chat-header-nick truncate">
              Says they're <bdi className="chat-header-nick-name">{nick}</bdi>
            </p>
          )}
        </div>

        {canCompare && (
          // The trust state as one button: a plain shield, or ink with a check once verified.
          <button
            type="button"
            className="icon-btn safety-btn"
            data-verified={verified || undefined}
            aria-haspopup="dialog"
            aria-label={verified ? "Safety number: verified by you" : "Safety number: not verified"}
            title={verified ? "Verified by you" : "Not verified"}
            onClick={onShowSafety}
          >
            {verified ? <ShieldCheck size={18} aria-hidden="true" /> : <Shield size={18} aria-hidden="true" />}
          </button>
        )}

        {canShare && (
          <button type="button" className="icon-btn chat-header-share" onClick={onShare} aria-label="Share link">
            <Share2 size={18} aria-hidden="true" />
          </button>
        )}

        <button
          ref={menuTriggerRef}
          type="button"
          className="icon-btn header-more"
          popoverTarget={menuId}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={menuId}
          aria-label="More options"
        >
          <MoreVertical size={18} aria-hidden="true" />
        </button>
        <Menu id={menuId} label="More options" open={menuOpen} onOpenChange={setMenuOpen} anchorRef={menuTriggerRef}>
          <MenuItem icon={<DoorOpen size={16} />} onSelect={onQuickExit}>Quick exit</MenuItem>
          {onCopyLink && <MenuItem icon={<Copy size={16} />} onSelect={onCopyLink}>Copy link</MenuItem>}
          {canCompare && (
            <MenuItem icon={<Shield size={16} />} onSelect={onShowSafety}>Safety number</MenuItem>
          )}
          <MenuItem icon={<Settings size={16} />} onSelect={onOpenSettings}>Settings</MenuItem>
          <MenuItem icon={<Flag size={16} />} onSelect={onReport}>Report</MenuItem>
          <MenuSeparator />
          <MenuItem icon={<LogOut size={16} />} onSelect={onLeave} danger>Leave chat</MenuItem>
          <MenuItem icon={<Flame size={16} />} onSelect={onPanicWipe} danger>Wipe chat</MenuItem>
        </Menu>
        <Fuse left={lifeLeft} />
      </header>
  );
}

/** What burns and what doesn't, for this chat's real timer (UX-13). */
export function BurnExplainer({
  open,
  onClose,
  chatTtl,
  endsAt,
}: {
  open: boolean;
  onClose: () => void;
  chatTtl: ChatTtlOption | null;
  endsAt: number | null;
}): React.ReactElement {
  const ends = endsAt === null ? null : endsAtLabel(endsAt);
  return (
      <Dialog open={open} onClose={onClose} title="What happens when this chat burns?">
        {/* UX-13: what burns, for this chat's real timer, and what no timer can reach. */}
        <div className="dialog-body">
          <h3 className="section-label">What burns</h3>
          <div className="explainer-row">
            <MessageSquare size={20} aria-hidden="true" />
            <p className="body-text">
              {chatTtl ? burnLine(chatTtl, ends ?? undefined) : "Messages burn on this chat's timer."}
              {ends && chatTtl !== "session" && ` The whole chat ends ${ends}.`}
            </p>
          </div>
          <div className="explainer-row">
            <KeyRound size={20} aria-hidden="true" />
            <p className="body-text">
              When the chat ends, our server deletes its messages. Your private keys never leave this browser, which
              deletes them when the chat ends or the next time you open BRNR after that.
            </p>
          </div>
          <h3 className="section-label">What doesn't</h3>
          <div className="explainer-row">
            <Camera size={20} aria-hidden="true" />
            <p className="body-text">Anything they screenshot or copy.</p>
          </div>
          <div className="explainer-row">
            <Flag size={20} aria-hidden="true" />
            <p className="body-text">Messages either of you reports. We keep those up to 31 days, sealed so only our reviewer can read them.</p>
          </div>
          <div className="explainer-row">
            <ScrollText size={20} aria-hidden="true" />
            <p className="body-text">
              Cloudflare, which runs our server, keeps a 30-day recovery history of its storage. Deleted messages can stay
              there, still encrypted, for up to 30 days.
            </p>
          </div>
          <p className="helper">BRNR's encryption has not been independently audited.</p>
          <a href="https://brnr.ashwinsathian.com/privacy" target="_blank" rel="noopener noreferrer" className="settings-link">Read the privacy policy</a>
        </div>
      </Dialog>
  );
}
