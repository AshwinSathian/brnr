import React, { useState } from "react";
import { Lock, Copy, Check } from "lucide-react";
import { chatLink, formatChatCode } from "../../lib/chatCode";

type Props = {
  chatId: string;
  /** No contact yet: show the code and link to send them (Phase 3's CodeCard replaces this). */
  waiting: boolean;
};

export function EmptyState({ chatId, waiting }: Props): React.ReactElement {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    await navigator.clipboard.writeText(chatLink(chatId));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="empty-state">
      <Lock size={32} className="empty-icon" aria-hidden="true" />
      <div className="empty-text">
        <p className="toggle-label">End-to-end encrypted</p>
        {waiting && (
          <p className="body-text">Anyone with this link can join until your contact does. Send it to one person.</p>
        )}
      </div>
      {waiting && (
        <button type="button" className="card code-card" onClick={() => void handleCopy()}>
          <span className="mono start-code">{formatChatCode(chatId)}</span>
          <span className="helper msg-inline">
            {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
            {copied ? "Link copied" : "Copy link"}
          </span>
        </button>
      )}
    </div>
  );
}
