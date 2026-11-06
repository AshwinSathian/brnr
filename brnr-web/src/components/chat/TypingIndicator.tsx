import React from "react";

/** The three dots; the words next to them sit in the typing status region (A11Y-4). */
export function TypingIndicator(): React.ReactElement {
  return (
    <span className="typing" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <span key={i} className="typing-dot" style={{ animationDelay: `${i * 160}ms` }} />
      ))}
    </span>
  );
}
