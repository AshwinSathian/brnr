import React from "react";

type Props = {
  visible: boolean;
};

export function TypingIndicator({ visible }: Props): React.ReactElement | null {
  if (!visible) return null;

  return (
    <div className="typing" aria-label="Your contact is typing">
      {[0, 1, 2].map((i) => (
        <span key={i} className="typing-dot" style={{ animationDelay: `${i * 160}ms` }} />
      ))}
    </div>
  );
}
