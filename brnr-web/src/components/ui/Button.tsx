import React from "react";

type Variant = "primary" | "secondary" | "text" | "danger";

type Props = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "type"> & {
  variant?: Variant;
  block?: boolean;
  /** Busy keeps focus on the button (aria-disabled, not disabled) and ignores clicks. */
  loading?: boolean;
  icon?: React.ReactNode;
  iconEnd?: boolean;
  type?: "button" | "submit";
  ref?: React.Ref<HTMLButtonElement>;
};

export function Button({
  variant = "primary",
  block = false,
  loading = false,
  icon,
  iconEnd = false,
  type = "button",
  className,
  onClick,
  children,
  ...rest
}: Props): React.ReactElement {
  const cls = ["btn", `btn-${variant}`, block && "btn-block", className].filter(Boolean).join(" ");
  const iconEl = loading ? (
    <span className="spinner" aria-hidden="true" />
  ) : icon ? (
    <span className="btn-icon" aria-hidden="true">{icon}</span>
  ) : null;
  return (
    <button
      {...rest}
      type={type}
      className={cls}
      aria-busy={loading || undefined}
      aria-disabled={loading || rest["aria-disabled"] || undefined}
      onClick={(e) => {
        if (loading) {
          e.preventDefault();
          return;
        }
        onClick?.(e);
      }}
    >
      {!iconEnd && iconEl}
      {children}
      {iconEnd && iconEl}
    </button>
  );
}
