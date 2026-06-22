import React, { useId } from "react";

type Props = {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label?: string;
  description?: string;
};

export function Toggle({
  checked,
  onChange,
  disabled = false,
  label,
  description,
}: Props): React.ReactElement {
  const id = useId();

  return (
    <label
      htmlFor={id}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 16,
        cursor: disabled ? "not-allowed" : "pointer",
        opacity: disabled ? 0.5 : 1,
        userSelect: "none",
        width: "100%",
      }}
    >
      {(label || description) && (
        <span style={{ flex: 1, minWidth: 0 }}>
          {label && (
            <span
              style={{
                display: "block",
                fontSize: 15,
                fontWeight: 500,
                color: "var(--text-primary)",
                lineHeight: 1.4,
              }}
            >
              {label}
            </span>
          )}
          {description && (
            <span
              style={{
                display: "block",
                fontSize: 13,
                color: "var(--text-muted)",
                marginTop: 2,
                lineHeight: 1.4,
              }}
            >
              {description}
            </span>
          )}
        </span>
      )}
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(e) => !disabled && onChange(e.target.checked)}
        disabled={disabled}
        style={{ position: "absolute", opacity: 0, width: 0, height: 0 }}
        aria-checked={checked}
      />
      <span
        role="switch"
        aria-checked={checked}
        style={{
          position: "relative",
          display: "inline-flex",
          alignItems: "center",
          width: 44,
          height: 26,
          borderRadius: 13,
          background: checked ? "var(--fg)" : "rgba(255,255,255,0.08)",
          border: "1.5px solid",
          borderColor: checked ? "var(--fg)" : "var(--border)",
          transition: "background 200ms, border-color 200ms",
          flexShrink: 0,
        }}
      >
        <span
          style={{
            position: "absolute",
            left: checked ? 20 : 2,
            width: 20,
            height: 20,
            borderRadius: "50%",
            background: "#fff",
            boxShadow: "0 1px 4px rgba(0,0,0,0.4)",
            transition: "left 200ms cubic-bezier(0.22,1,0.36,1)",
          }}
        />
      </span>
    </label>
  );
}
