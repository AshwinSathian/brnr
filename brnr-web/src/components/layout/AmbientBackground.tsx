import React from "react";

type Props = {
  intensity?: "subtle" | "medium" | "strong";
  children?: React.ReactNode;
};

export function AmbientBackground({
  intensity = "medium",
  children,
}: Props): React.ReactElement {
  const opacities = {
    subtle:  { orb1: 0.06, orb2: 0.04, scanlines: 0.015 },
    medium:  { orb1: 0.10, orb2: 0.07, scanlines: 0.02  },
    strong:  { orb1: 0.16, orb2: 0.10, scanlines: 0.025 },
  }[intensity];

  return (
    <div style={{ position: "relative", isolation: "isolate" }}>
      {/* Primary ember orb — top center */}
      <div
        aria-hidden="true"
        style={{
          position: "fixed",
          top: "-20%",
          left: "50%",
          transform: "translateX(-50%)",
          width: "80vmax",
          height: "80vmax",
          borderRadius: "50%",
          background: `radial-gradient(ellipse at center, rgba(255,92,58,${opacities.orb1}) 0%, rgba(255,92,58,0) 70%)`,
          animation: "emberGlow 8s ease-in-out infinite",
          pointerEvents: "none",
          zIndex: -1,
        }}
      />

      {/* Secondary orb — bottom right */}
      <div
        aria-hidden="true"
        style={{
          position: "fixed",
          bottom: "-30%",
          right: "-10%",
          width: "60vmax",
          height: "60vmax",
          borderRadius: "50%",
          background: `radial-gradient(ellipse at center, rgba(74,42,30,${opacities.orb2}) 0%, rgba(74,42,30,0) 70%)`,
          animation: "emberGlow 11s ease-in-out infinite 3s",
          pointerEvents: "none",
          zIndex: -1,
        }}
      />

      {/* Scanline texture */}
      <div
        aria-hidden="true"
        style={{
          position: "fixed",
          inset: 0,
          backgroundImage: `repeating-linear-gradient(
            0deg,
            transparent,
            transparent 2px,
            rgba(255,255,255,${opacities.scanlines}) 2px,
            rgba(255,255,255,${opacities.scanlines}) 3px
          )`,
          pointerEvents: "none",
          zIndex: -1,
        }}
      />

      {children}
    </div>
  );
}
