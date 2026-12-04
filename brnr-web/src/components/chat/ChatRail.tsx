import React from "react";
import { Copy, DoorOpen, Flag, Flame, LogOut, Settings, Shield, ShieldCheck } from "lucide-react";
import { sanitizeNickname, type ChatTtlOption } from "@brnr/contracts";
import { formatChatCode } from "../../lib/chatCode";
import { burnLine } from "../../lib/ttlCopy";
import { Fuse } from "./Fuse";

type Props = {
  chatId: string;
  chatTtl: ChatTtlOption | null;
  /** endsAtLabel's phrase ("at 4:31 AM tomorrow"); null until the server has said. */
  ends: string | null;
  /** The timer chip's words, wide form ("Ends in 23 h 59 min", "Next burns in 12 min"). */
  timer: string | null;
  lifeLeft: number | null;
  encrypted: boolean;
  verified: boolean;
  peerNickname: string | null;
  /** They left: nothing more happens here, so the rail stops offering what a live chat needs. */
  peerLeft: boolean;
  inert: boolean;
  onCopyCode: () => void;
  onExplain: () => void;
  onShowSafety: () => void;
  onQuickExit: () => void;
  onOpenSettings: () => void;
  onReport: () => void;
  onLeave: () => void;
  onPanicWipe: () => void;
};

/**
 * The chat's facts and actions beside the log, from 1100px (CSS shows it). Narrower, the header
 * says the facts and its ⋮ menu holds the same actions, so each action is in one place per width.
 */
export function ChatRail(p: Props): React.ReactElement {
  const nick = p.peerNickname ? sanitizeNickname(p.peerNickname) : "";
  const action = (label: string, icon: React.ReactNode, onClick: () => void, danger = false) => (
    <button type="button" className="rail-action" data-danger={danger || undefined} onClick={onClick}>
      {icon}
      {label}
    </button>
  );
  return (
    <aside className="chat-rail" aria-label="Chat details" data-ended={p.peerLeft || undefined} inert={p.inert || undefined}>
      <section className="rail-section">
        <h2 className="section-label">This chat</h2>
        <div className="rail-code">
          <span className="mono" translate="no">{formatChatCode(p.chatId)}</span>
          <button type="button" className="icon-btn" aria-label="Copy code" onClick={p.onCopyCode}>
            <Copy size={16} aria-hidden="true" />
          </button>
        </div>
        {p.timer && (
          <div className="rail-timer">
            <p className="rail-timer-words num">{p.timer}</p>
            {/* The header's fuse, at rest: what's left of the chat's 24 hours. */}
            <div className="rail-fuse">
              <Fuse left={p.lifeLeft} />
            </div>
            <p className="helper">
              {p.chatTtl ? burnLine(p.chatTtl, p.ends ?? undefined) : null}
              {p.ends && p.chatTtl !== "session" && ` The chat ends ${p.ends}.`}
            </p>
            <button type="button" className="rail-link" onClick={p.onExplain}>
              <Flame size={14} aria-hidden="true" />
              What burns
            </button>
          </div>
        )}
      </section>

      <section className="rail-section">
        <h2 className="section-label">Them</h2>
        {nick && (
          <p className="body-text">
            Says they're <bdi className="chat-header-nick-name">{nick}</bdi>
          </p>
        )}
        {p.peerLeft ? (
          <p className="rail-safety">
            <LogOut size={16} aria-hidden="true" />
            They left
          </p>
        ) : (
          <>
            <p className="rail-safety" data-verified={p.verified || undefined}>
              {p.verified ? <ShieldCheck size={16} aria-hidden="true" /> : <Shield size={16} aria-hidden="true" />}
              {!p.encrypted ? "Not connected yet" : p.verified ? "Verified by you" : "Not verified yet"}
            </p>
            {/* Nothing to compare until keys are exchanged (loupe #11). */}
            {p.encrypted && action("Safety number", <Shield size={16} aria-hidden="true" />, p.onShowSafety)}
          </>
        )}
      </section>

      <section className="rail-section rail-actions">
        {action("Quick exit", <DoorOpen size={16} aria-hidden="true" />, p.onQuickExit)}
        {action("Settings", <Settings size={16} aria-hidden="true" />, p.onOpenSettings)}
        {action("Report", <Flag size={16} aria-hidden="true" />, p.onReport)}
        {/* After they leave, the composer's bar holds Wipe now and Start a new chat. */}
        {!p.peerLeft && (
          <>
            <hr className="menu-sep" />
            {action("Leave chat", <LogOut size={16} aria-hidden="true" />, p.onLeave, true)}
            {action("Wipe chat", <Flame size={16} aria-hidden="true" />, p.onPanicWipe, true)}
          </>
        )}
      </section>
    </aside>
  );
}
