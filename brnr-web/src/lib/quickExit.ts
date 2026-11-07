/** Set by quickExit: the page is leaving on purpose, so no "Leave site?" prompt holds it. */
export let exiting = false;

/**
 * When the last quick exit happened (localStorage, so every tab sees it; a time, never a code).
 * Start lists no chat opened before it.
 */
export const EXITED_KEY = "brnr.exitedAt";

export function exitedAt(): number {
  try {
    return Number(localStorage.getItem(EXITED_KEY)) || 0;
  } catch {
    return 0;
  }
}

/**
 * Drops the exit time once no seat older than it can exist (the seat sweep deletes every seat by
 * 2 days after it was made), so no lasting trace says a quick exit happened. Judged on the stored
 * value, so a newer exit from another tab is never erased.
 */
export function forgetStaleExit(now = Date.now()): void {
  const t = exitedAt();
  if (!t || now <= t + 2 * 86_400_000) return;
  try {
    localStorage.removeItem(EXITED_KEY);
  } catch {
    // storage blocked: nothing was stored
  }
}

/**
 * Quick exit (O6, UX-17): leave the chat for the Start page in one step. The current history
 * entry is replaced (chat navigations all use replace, so it is the only one naming the chat),
 * this tab's storage forgets the chat, the DOM is emptied at once (so a slow load or a restored
 * page shows nothing), and the in-memory log goes with the page.
 */
export function quickExit(): void {
  exiting = true;
  try {
    sessionStorage.removeItem("brnr.chat");
    localStorage.setItem(EXITED_KEY, String(Date.now()));
  } catch {
    // storage blocked: nothing was written either
  }
  document.getElementById("root")?.replaceChildren();
  document.title = "BRNR";
  history.replaceState(null, "", "/");
  location.replace("/");
}

/** Two Escapes within this window, with no dialog or menu open, mean quick exit. */
export const DOUBLE_ESC_MS = 600;
