import React, { useState } from "react";
import { Lock, Copy, Check } from "lucide-react";
import { formatChatCode } from "../../chatUtils";

type Props = {
  chatId: string;
};

export function EmptyState({ chatId }: Props): React.ReactElement {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    await navigator.clipboard.writeText(chatId.toUpperCase());
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="empty-state">
      <Lock size={32} className="empty-icon" aria-hidden="true" />
      <div className="empty-text">
        <p className="toggle-label">End-to-end encrypted</p>
        <p className="body-text">Send this code to one person. Nothing can be sent until they join.</p>
      </div>
      <button type="button" className="card code-card" onClick={() => void handleCopy()} title={copied ? "Copied!" : "Copy chat code"}>
        <span className="mono start-code">{formatChatCode(chatId)}</span>
        <span className="helper msg-inline">
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          {copied ? "Copied!" : "Tap to copy code"}
        </span>
      </button>
      <p className="meta">No accounts · Messages gone within 24 hours</p>
    </div>
  );
}
