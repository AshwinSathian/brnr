import React, { useEffect, useId, useRef, useState } from "react";
import { X } from "lucide-react";

type Props = {
  open: boolean;
  /** Escape, backdrop click and the close button all call this; the parent decides. */
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  variant?: "center" | "drawer";
  wide?: boolean;
  /**
   * Where focus goes on close. Needed when the opener is gone or hidden by then,
   * e.g. a menu item: the menu's trigger is the right target.
   */
  returnFocus?: React.RefObject<HTMLElement | null>;
  /** Hide the × button (a dialog whose actions must be chosen, e.g. while busy). */
  hideClose?: boolean;
};

/**
 * Native <dialog>.showModal(): the browser makes the page inert, traps focus and
 * handles Escape (via `cancel`). Put `data-autofocus` on the element that should
 * get focus first (Cancel, on destructive dialogs).
 */
export function Dialog({
  open,
  onClose,
  title,
  children,
  variant = "center",
  wide = false,
  returnFocus,
  hideClose = false,
}: Props): React.ReactElement {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const downOnBackdrop = useRef(false);
  const titleId = useId();
  // The sheet's content stays through its exit animation, after the dialog has closed.
  const [leaving, setLeaving] = useState(false);
  const exit = useRef(0); // the exit in flight; reopening mid-exit cancels it
  // Set in render, so the commit that turns open off keeps the sheet (no remount, no lost scroll).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    setLeaving(!open);
  }

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open) {
      if ("leaving" in el.dataset) {
        exit.current++; // reopened mid-exit
        delete el.dataset.leaving;
      }
      if (el.open) return;
      opener.current = document.activeElement as HTMLElement | null;
      el.showModal();
      // A control first, never the scrolling sheet (A11Y-16): data-autofocus, else Close, else the title.
      const target =
        el.querySelector<HTMLElement>("[data-autofocus]") ??
        el.querySelector<HTMLElement>('button[aria-label="Close"]') ??
        el.querySelector<HTMLElement>(".dialog-title");
      if (target?.classList.contains("dialog-title")) target.tabIndex = -1;
      target?.focus();
    } else if (!el.open) {
      setLeaving(false); // the browser closed it itself: nothing to play out
    } else {
      // Close now, so the page takes keys and focus at once; the sheet keeps its content
      // while the CSS exit plays (ui.css holds it in the top layer), then lets it go.
      el.dataset.leaving = "";
      el.close();
      const id = ++exit.current;
      const done = () => {
        if (id !== exit.current) return;
        delete el.dataset.leaving;
        setLeaving(false);
      };
      // Finite ones only: a spinner in a busy button never finishes.
      const running = el.getAnimations({ subtree: true }).filter((a) => a.effect?.getComputedTiming().endTime !== Infinity);
      if (running.length === 0) return done();
      void Promise.allSettled(running.map((a) => a.finished)).then(done);
    }
  }, [open]);

  const cls = ["dialog", `dialog-${variant}`, wide && "dialog-wide"].filter(Boolean).join(" ");

  return (
    <dialog
      ref={ref}
      className={cls}
      aria-labelledby={titleId}
      onClose={() => {
        // Restore focus however it closed. The browser can also close it on its own (a repeated
        // Escape without user activation can't be cancelled), so tell the parent.
        // Back to the opener if it can still take focus; otherwise (gone, or inside a closed
        // menu) to returnFocus.
        const o = opener.current;
        const usable = o?.isConnected && o !== document.body && !o.closest("[popover]:not(:popover-open)");
        const target = usable ? o : returnFocus?.current;
        opener.current = null;
        if (target?.isConnected) target.focus();
        if (!open) return;
        onClose();
        // The parent may refuse (a wipe in flight): put the dialog back.
        requestAnimationFrame(() => {
          const el = ref.current;
          // The sheet only renders while the parent still says open.
          if (el && !el.open && el.querySelector(".dialog-sheet")) {
            el.showModal();
            el.querySelector<HTMLElement>("[data-autofocus]:not(:disabled)")?.focus();
          }
        });
      }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onPointerDown={(e) => {
        downOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        // A click on the <dialog> box itself (not the sheet) is a backdrop click, but not a drag
        // that started inside the sheet (selecting text in a field).
        const fromBackdrop = downOnBackdrop.current;
        downOnBackdrop.current = false;
        if (e.target === e.currentTarget && fromBackdrop) onClose();
      }}
    >
      {(open || leaving) && (
        <div className="dialog-sheet">
          <div className="dialog-head">
            <h2 id={titleId} className="dialog-title">{title}</h2>
            {!hideClose && (
              <button type="button" className="icon-btn" onClick={() => onClose()} aria-label="Close">
                <X size={18} aria-hidden="true" />
              </button>
            )}
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}
