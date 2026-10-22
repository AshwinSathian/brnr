import React from "react";

type Props = {
  visible: boolean;
};

export function TypingIndicator({ visible }: Props): React.ReactElement | null {
  if (!visible) return null;

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 4,
        padding: "10px 14px",
        background: "var(--panel)",
        border: "1px solid var(--border)",
        borderRadius: "16px 16px 16px 4px",
        width: "fit-content",
        animation: "bubbleIn 200ms var(--ease-out) both",
      }}
      aria-label="Your contact is typing"
    >
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          style={{
            width: 6,
            height: 6,
            borderRadius: "50%",
            background: "var(--text-muted)",
            display: "block",
            animation: `typingDot 1.2s ease-in-out infinite ${i * 160}ms`,
          }}
        />
      ))}
    </div>
  );
}
