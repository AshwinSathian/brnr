import React from "react";

/**
 * The chat's life as a lit fuse along the header's foot: the line is what's left of its 24
 * hours, the ember tip is now, ash is behind. Decorative: the timer chip says it in words.
 */
export function Fuse({ left }: { left: number | null }): React.ReactElement | null {
  if (left === null) return null;
  const f = Math.min(1, Math.max(0, left));
  return (
    <div className="fuse" aria-hidden="true" style={{ "--left": f.toFixed(4) } as React.CSSProperties}>
      <span className="fuse-line" />
      <span className="fuse-tip" />
    </div>
  );
}
