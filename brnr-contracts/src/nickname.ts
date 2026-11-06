/**
 * A nickname as people may see it (SEC-9). Whitespace runs (line breaks, tabs, separators)
 * become one space; control and format characters go (bidi overrides and isolates,
 * zero-width characters, the BOM), so a nickname can't reorder or hide text next to the
 * trust UI. The server applies it on write and the web app again on render.
 */
export function sanitizeNickname(input: string): string {
  return input
    .replace(/\s+/gu, " ")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/ {2,}/g, " ")
    .trim();
}
