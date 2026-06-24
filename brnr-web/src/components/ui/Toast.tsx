import React, { useEffect, useState, useCallback } from "react";
import { CheckCircle, AlertCircle, Info, X } from "lucide-react";

export type ToastKind = "success" | "error" | "info";

export type ToastMessage = {
  id: string;
  message: string;
  kind?: ToastKind;
  duration?: number;
};

type Props = {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
};

const icons: Record<ToastKind, React.ReactNode> = {
  success: <CheckCircle size={16} color="var(--success)" />,
  error: <AlertCircle size={16} color="var(--danger)" />,
  info: <Info size={16} color="var(--fg)" />,
};

function ToastItem({
  toast,
  onDismiss,
}: {
  toast: ToastMessage;
  onDismiss: (id: string) => void;
}): React.ReactElement {
  const [leaving, setLeaving] = useState(false);

  const dismiss = useCallback(() => {
    setLeaving(true);
    setTimeout(() => onDismiss(toast.id), 200);
  }, [toast.id, onDismiss]);

  useEffect(() => {
    const t = setTimeout(dismiss, toast.duration ?? 3000);
    return () => clearTimeout(t);
  }, [dismiss, toast.duration]);

  const kind = toast.kind ?? "info";

  return (
    <div
      role="status"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "10px 14px",
        background: "var(--panel)",
        border: "1px solid var(--border)",
        borderRadius: "var(--r-lg)",
        boxShadow: "var(--shadow-lg)",
        color: "var(--text-primary)",
        fontSize: 13,
        fontWeight: 500,
        maxWidth: "min(360px, calc(100vw - 32px))",
        width: "max-content",
        animation: leaving
          ? "toastOut 200ms var(--ease-in-out) both"
          : "toastIn 250ms var(--ease-out) both",
        pointerEvents: "all",
      }}
    >
      {icons[kind]}
      <span style={{ flex: 1 }}>{toast.message}</span>
      <button
        onClick={dismiss}
        style={{
          color: "var(--text-muted)",
          cursor: "pointer",
          display: "flex",
          padding: 2,
        }}
        aria-label="Dismiss"
      >
        <X size={14} />
      </button>
    </div>
  );
}

export function ToastContainer({
  toasts,
  onDismiss,
}: Props): React.ReactElement {
  return (
    <div
      aria-live="polite"
      style={{
        position: "fixed",
        top: "calc(16px + env(safe-area-inset-top, 0px))",
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 2000,
        display: "flex",
        flexDirection: "column",
        gap: 8,
        alignItems: "center",
        pointerEvents: "none",
      }}
    >
      {toasts.map((t) => (
        <ToastItem key={t.id} toast={t} onDismiss={onDismiss} />
      ))}
    </div>
  );
}

let _dispatch: ((toast: Omit<ToastMessage, "id">) => void) | null = null;

export function useToast() {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const show = useCallback((toast: Omit<ToastMessage, "id">) => {
    const id = crypto.randomUUID();
    setToasts((prev) => [...prev, { ...toast, id }]);
  }, []);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  useEffect(() => {
    _dispatch = show;
    return () => { _dispatch = null; };
  }, [show]);

  return { toasts, show, dismiss };
}

export function toast(message: string, kind: ToastKind = "info", duration?: number) {
  _dispatch?.({ message, kind, duration });
}
