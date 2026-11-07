/** Set by quickExit: the page is leaving on purpose, so no "Leave site?" prompt holds it. */
export let exiting = false;

/** Set for this tab by a quick exit: Start then lists no open chats to go back to. */
export const EXITED_KEY = "brnr.exited";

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
    sessionStorage.setItem(EXITED_KEY, "1");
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
