import React, { useMemo } from "react";
import { encodeQr, qrPath } from "../../lib/qr";

/** A QR code as one SVG path, dark on light in every theme so any scanner reads it. */
export function QrCode({ text, label }: { text: string; label: string }): React.ReactElement {
  const { d, n } = useMemo(() => {
    const m = encodeQr(text);
    return { d: qrPath(m), n: m.length + 8 };
  }, [text]);
  return (
    <svg className="qr" viewBox={`0 0 ${n} ${n}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect className="qr-bg" width={n} height={n} />
      <path className="qr-fg" d={d} />
    </svg>
  );
}
