import React, { createContext, useContext, useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";
import { placeMenu } from "./placeMenu";

type Ctx = { close: () => void };
const MenuContext = createContext<Ctx>({ close: () => undefined });

type Props = {
  id: string;
  /** Accessible name of the menu. */
  label: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Positions the menu; focus returns here on Escape, Tab and item activation. */
  anchorRef: React.RefObject<HTMLElement | null>;
  align?: "start" | "end";
  children: React.ReactNode;
};

const ITEMS = '[role="menuitem"]:not([disabled])';

/**
 * Popover API menu (`popover="auto"`: top layer, light dismiss, Escape). A trigger button
 * opens it with `popoverTarget={id}`, `aria-haspopup="menu"` and `aria-expanded`; code can
 * open it too by setting `open` (a context menu), but only once no button is down: a popover
 * shown mid-press is light-dismissed by the release. Arrow keys, Home and End move focus.
 */
export function Menu({ id, label, open, onOpenChange, anchorRef, align = "end", children }: Props): React.ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  const swallowClick = useRef(false);
  const focusedBefore = useRef<HTMLElement | null>(null);

  // The anchor may not be focusable (a message bubble): then go back to what had focus before.
  const focusAnchor = () => {
    // The anchor's message burned or was deleted while the menu was open (ZA11Y-3).
    if (!anchorRef.current?.isConnected && !matchMedia("(pointer: coarse)").matches) {
      document.querySelector<HTMLElement>('[aria-label="Message input"]')?.focus();
      return;
    }
    anchorRef.current?.focus();
    const before = focusedBefore.current;
    // Not into a text field: on touch that pops the keyboard after "Copy text".
    if (document.activeElement !== anchorRef.current && before && !before.matches("input, textarea")) before.focus();
  };

  // Sync `open` → popover state (for code-driven opens and closes). Layout effects, here and for
  // the toggle listener: passive ones can wait out a route's view transition, and a trigger
  // pressed in that gap opened a menu the late mount effect then shut.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const shown = el.matches(":popover-open");
    if (open && !shown) el.showPopover();
    else if (!open && shown) el.hidePopover();
  }, [open]);

  // Popover state → `open`; place and focus on open; return focus on a keyboard close.
  const onToggle = useEffectEvent((el: HTMLDivElement, e: Event) => {
    const isOpen = (e as ToggleEvent).newState === "open";
    if (isOpen) {
      const anchor = anchorRef.current?.getBoundingClientRect();
      if (anchor) {
        const { top, left } = placeMenu(
          anchor,
          { width: el.offsetWidth, height: el.offsetHeight },
          { width: window.innerWidth, height: window.innerHeight },
          { align, rtl: getComputedStyle(el).direction === "rtl" },
        );
        el.style.top = `${top}px`;
        el.style.left = `${left}px`;
      }
      el.dataset.placed = "true";
      const before = document.activeElement;
      focusedBefore.current = before instanceof HTMLElement && !el.contains(before) ? before : null;
      el.querySelector<HTMLElement>(ITEMS)?.focus();
    } else {
      const active = document.activeElement;
      if (!active || active === document.body || el.contains(active)) focusAnchor();
    }
    onOpenChange(isOpen);
  });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const toggle = (e: Event) => onToggle(el, e);
    // Unplaced until toggle places it; cleared on the way in, not out, so the exit fades where
    // the menu was.
    const before = (e: Event) => {
      if ((e as ToggleEvent).newState === "open") delete el.dataset.placed;
    };
    el.addEventListener("beforetoggle", before);
    el.addEventListener("toggle", toggle);
    return () => {
      el.removeEventListener("beforetoggle", before);
      el.removeEventListener("toggle", toggle);
    };
  }, []);

  // Light dismiss closes the menu but lets the click through to whatever is under it (Send,
  // Leave, Share…). Swallow that one click, like the old full-screen overlay did. The trigger
  // is exempt: its click is what toggles the menu closed. Listening only while open is
  // enough: the click follows the dismissing pointerup before the async toggle event closes us.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const el = ref.current;
      const t = e.target as Node | null;
      swallowClick.current =
        e.button === 0 && !!el?.matches(":popover-open") && !!t && !el.contains(t) && !anchorRef.current?.contains(t) &&
        !(t instanceof Element && t.closest(`[popovertarget="${CSS.escape(id)}"]`));
    };
    const onClick = (e: MouseEvent) => {
      if (!swallowClick.current) return;
      swallowClick.current = false;
      if (e.detail === 0) return; // keyboard activation, not the dismissing press
      e.preventDefault();
      e.stopPropagation();
    };
    const onCancel = () => {
      swallowClick.current = false;
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("pointercancel", onCancel, true);
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("pointercancel", onCancel, true);
      document.removeEventListener("click", onClick, true);
    };
  }, [open, id, anchorRef]);

  // Top-layer menus don't follow their trigger: hide once a scroll (outside the menu) or a
  // resize moves the trigger. A scroll event that moved nothing (the log re-pinning) keeps it.
  useEffect(() => {
    if (!open) return;
    const at = anchorRef.current?.getBoundingClientRect();
    const hide = (e: Event) => {
      const el = ref.current;
      if (el && e.target instanceof Node && el.contains(e.target)) return;
      const now = anchorRef.current?.getBoundingClientRect();
      if (e.type === "scroll" && at && now && Math.abs(now.top - at.top) < 1 && Math.abs(now.left - at.left) < 1) return;
      if (el?.matches(":popover-open")) el.hidePopover();
    };
    document.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [open, anchorRef]);

  function close() {
    focusAnchor();
    ref.current?.hidePopover();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const items = Array.from(ref.current?.querySelectorAll<HTMLElement>(ITEMS) ?? []);
    if (items.length === 0) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => {
      e.preventDefault();
      items[(n + items.length) % items.length]?.focus();
    };
    const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
    switch (e.key) {
      case "ArrowDown":
        return go(i + 1);
      case "ArrowUp":
        return go(i - 1);
      case "ArrowRight":
        return go(rtl ? i - 1 : i + 1);
      case "ArrowLeft":
        return go(rtl ? i + 1 : i - 1);
      case "Home":
        return go(0);
      case "End":
        return go(items.length - 1);
      case "Tab":
        e.preventDefault();
        return close();
    }
  }

  return (
    <div
      ref={ref}
      id={id}
      popover="auto"
      role="menu"
      aria-label={label}
      className="menu"
      onKeyDown={onKeyDown}
    >
      <MenuContext.Provider value={{ close }}>{children}</MenuContext.Provider>
    </div>
  );
}

type ItemProps = {
  onSelect: () => void;
  icon?: React.ReactNode;
  danger?: boolean;
  children: React.ReactNode;
  "aria-label"?: string;
  className?: string;
};

export function MenuItem({ onSelect, icon, danger = false, children, className, ...rest }: ItemProps): React.ReactElement {
  const { close } = useContext(MenuContext);
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      className={className ?? ["menu-item", danger && "menu-item-danger"].filter(Boolean).join(" ")}
      aria-label={rest["aria-label"]}
      onClick={() => {
        close();
        onSelect();
      }}
    >
      {icon}
      {children}
    </button>
  );
}

export function MenuSeparator(): React.ReactElement {
  return <hr role="separator" className="menu-sep" />;
}
