export type ShareResult = "shared" | "copied" | "cancelled" | "failed";

/**
 * Web Share, then the clipboard (L3). "failed" means neither worked, so the caller selects
 * the text for a manual copy.
 */
export async function shareLink(url: string, title = "Join my BRNR chat"): Promise<ShareResult> {
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title, url });
      return "shared";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return "cancelled";
      // NotAllowedError and friends: try the clipboard instead.
    }
  }
  return copyText(url);
}

export async function copyText(text: string): Promise<"copied" | "failed"> {
  try {
    await navigator.clipboard.writeText(text);
    return "copied";
  } catch {
    return "failed";
  }
}
