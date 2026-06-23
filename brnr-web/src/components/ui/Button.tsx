import React from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md" | "lg";

type Props = {
  variant?: Variant;
  size?: Size;
  fullWidth?: boolean;
  loading?: boolean;
  disabled?: boolean;
  icon?: React.ReactNode;
  iconPosition?: "left" | "right";
  children?: React.ReactNode;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  type?: "button" | "submit" | "reset";
  style?: React.CSSProperties;
  "aria-label"?: string;
};

const sizeStyles: Record<Size, React.CSSProperties> = {
  sm: { height: 32, padding: "0 12px", fontSize: 13, gap: 6, borderRadius: 8 },
  md: { height: 44, padding: "0 20px", fontSize: 15, gap: 8, borderRadius: 10 },
  lg: { height: 52, padding: "0 28px", fontSize: 16, gap: 8, borderRadius: 12 },
};

const variantStyles: Record<Variant, React.CSSProperties> = {
  primary: {
    background: "var(--fg)",
    color: "#fff",
    border: "1.5px solid transparent",
    fontWeight: 600,
  },
  secondary: {
    background: "transparent",
    color: "var(--text-primary)",
    border: "1.5px solid var(--border)",
    fontWeight: 500,
  },
  ghost: {
    background: "transparent",
    color: "var(--text-muted)",
    border: "1.5px solid transparent",
    fontWeight: 500,
  },
  danger: {
    background: "rgba(255, 59, 48, 0.12)",
    color: "var(--danger)",
    border: "1.5px solid rgba(255, 59, 48, 0.24)",
    fontWeight: 600,
  },
};

export function Button({
  variant = "primary",
  size = "md",
  fullWidth = false,
  loading = false,
  disabled = false,
  icon,
  iconPosition = "left",
  children,
  onClick,
  type = "button",
  style,
  "aria-label": ariaLabel,
}: Props): React.ReactElement {
  const isDisabled = disabled || loading;

  return (
    <button
      type={type}
      onClick={onClick}
      disabled={isDisabled}
      aria-label={ariaLabel}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        cursor: isDisabled ? "not-allowed" : "pointer",
        transition: "opacity 150ms, transform 120ms, background 150ms, border-color 150ms",
        opacity: isDisabled ? 0.45 : 1,
        width: fullWidth ? "100%" : undefined,
        letterSpacing: "0.01em",
        whiteSpace: "nowrap",
        userSelect: "none",
        flexShrink: fullWidth ? 1 : 0,
        position: "relative",
        overflow: "hidden",
        ...sizeStyles[size],
        ...variantStyles[variant],
        ...style,
      }}
      onMouseEnter={(e) => {
        if (isDisabled) return;
        if (variant === "primary") {
          (e.currentTarget as HTMLButtonElement).style.filter = "brightness(1.1)";
        } else {
          (e.currentTarget as HTMLButtonElement).style.background =
            variant === "secondary" ? "var(--panel2)" : "var(--panel)";
        }
      }}
      onMouseLeave={(e) => {
        const btn = e.currentTarget as HTMLButtonElement;
        btn.style.filter = "";
        btn.style.background = variantStyles[variant].background as string;
      }}
      onMouseDown={(e) => {
        if (isDisabled) return;
        (e.currentTarget as HTMLButtonElement).style.transform = "scale(0.97)";
      }}
      onMouseUp={(e) => {
        (e.currentTarget as HTMLButtonElement).style.transform = "";
      }}
    >
      {loading && (
        <span
          style={{
            width: 14,
            height: 14,
            border: "2px solid currentColor",
            borderTopColor: "transparent",
            borderRadius: "50%",
            animation: "spin 0.7s linear infinite",
            flexShrink: 0,
          }}
        />
      )}
      {!loading && icon && iconPosition === "left" && (
        <span style={{ display: "flex", flexShrink: 0 }}>{icon}</span>
      )}
      {children && (
        <span style={{ lineHeight: 1 }}>{children}</span>
      )}
      {!loading && icon && iconPosition === "right" && (
        <span style={{ display: "flex", flexShrink: 0 }}>{icon}</span>
      )}
    </button>
  );
}
