import React, { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle, Info, X } from "lucide-react";

export type ToastKind = "success" | "error" | "info";

export type ToastMessage = {
  id: string;
  message: string;
  kind?: ToastKind;
  duration?: number;
};

/** Toasts stay at least this long, and longer while hovered or focused. */
export const TOAST_MIN_MS = 5000;

const ICONS: Record<ToastKind, React.ReactNode> = {
  success: <CheckCircle size={16} aria-hidden="true" />,
  error: <AlertCircle size={16} aria-hidden="true" />,
  info: <Info size={16} aria-hidden="true" />,
};

function ToastItem({
  toast,
  paused,
  onDismiss,
  onClose,
}: {
  toast: ToastMessage;
  paused: boolean;
  onDismiss: (id: string) => void;
  onClose: (id: string) => void;
}): React.ReactElement {
  const remaining = useRef(Math.max(TOAST_MIN_MS, toast.duration ?? 0));

  useEffect(() => {
    if (paused) return;
    const started = Date.now();
    const t = setTimeout(() => onDismiss(toast.id), remaining.current);
    return () => {
      clearTimeout(t);
      remaining.current -= Date.now() - started;
    };
  }, [paused, toast.id, onDismiss]);

  const kind = toast.kind ?? "info";
  return (
    <div className={`toast toast-${kind}`}>
      <span className="toast-icon">{ICONS[kind]}</span>
      <span className="toast-text">{toast.message}</span>
      <button type="button" className="toast-close" onClick={() => onClose(toast.id)} aria-label="Dismiss">
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

/** One polite status region below the header. Hover or focus pauses every toast. */
export function ToastContainer({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}): React.ReactElement {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  // Removing the focused close button fires no focusout in Firefox or WebKit, so clear it here.
  const close = useCallback(
    (id: string) => {
      setFocused(false);
      onDismiss(id);
    },
    [onDismiss],
  );
  return (
    <div
      className="toasts"
      role="status"
      aria-live="polite"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
      }}
    >
      {toasts.map((t) => (
        <ToastItem key={t.id} toast={t} paused={hovered || focused} onDismiss={onDismiss} onClose={close} />
      ))}
    </div>
  );
}

export function useToast() {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const show = useCallback((toast: Omit<ToastMessage, "id">) => {
    setToasts((prev) => [...prev, { ...toast, id: crypto.randomUUID() }]);
  }, []);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  return { toasts, show, dismiss };
}
