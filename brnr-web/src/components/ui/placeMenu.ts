export type Box = { top: number; bottom: number; left: number; right: number };
export type Size = { width: number; height: number };

const GAP = 4;
const MARGIN = 8;

/**
 * Where a top-layer menu goes next to its anchor. Popovers live in the top layer and don't
 * follow their trigger, so this runs on open. `align: "end"` lines the menu's inline end up
 * with the anchor's (right edge in LTR). Opens below; flips above when there's no room below
 * but there is above; otherwise clamps into the viewport.
 */
export function placeMenu(
  anchor: Box,
  menu: Size,
  viewport: Size,
  { align = "end", rtl = false }: { align?: "start" | "end"; rtl?: boolean } = {},
): { top: number; left: number } {
  const alignRight = (align === "end") !== rtl;
  const rawLeft = alignRight ? anchor.right - menu.width : anchor.left;
  const left = Math.max(MARGIN, Math.min(rawLeft, viewport.width - menu.width - MARGIN));

  const below = anchor.bottom + GAP;
  const above = anchor.top - GAP - menu.height;
  const fitsBelow = below + menu.height <= viewport.height - MARGIN;
  const top = fitsBelow || above < MARGIN
    ? Math.max(MARGIN, Math.min(below, viewport.height - menu.height - MARGIN))
    : above;
  return { top, left };
}
