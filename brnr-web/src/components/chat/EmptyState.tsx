import React from "react";
import { Lock } from "lucide-react";

/** A paired chat with no messages yet. Waiting has the CodeCard instead (L3). */
export function EmptyState(): React.ReactElement {
  return (
    <div className="empty-state">
      <Lock size={32} className="empty-icon" aria-hidden="true" />
      <div className="empty-text">
        <p className="toggle-label">End-to-end encrypted</p>
        <p className="body-text">Only you and your contact can read what you write here.</p>
      </div>
    </div>
  );
}
