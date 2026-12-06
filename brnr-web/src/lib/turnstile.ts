/**
 * Cloudflare Turnstile on "Start a chat" (adversarial review W3): brnr-worker refuses a create
 * without a token, so one script can't spend the day's new chats for everyone. The script loads
 * from challenges.cloudflare.com only when the button is pressed, never on page load, and only
 * on the production host: local stacks run brnr-worker with TURNSTILE "off".
 *
 * Two widgets. The invisible one runs first and most people pass it without seeing anything.
 * Only when it fails does the managed one run, and it shows its checkbox only if Cloudflare
 * wants an interaction; `onAsk` says when that box is on screen, so the page can explain it.
 */
const INVISIBLE = "0x4AAAAAAGiev2WfkBxp922y";
const MANAGED = "0x4AAAAAAGicPkk9NKkHOZTc";
const HOST = "chat.brnr.ashwinsathian.com";
const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
/** The invisible check needs a few seconds at most; past this the checkbox gets its turn. */
const INVISIBLE_WAIT_MS = 15_000;
/** Long enough to solve an interactive check; past it the button stops spinning. */
const MANAGED_WAIT_MS = 120_000;

type Turnstile = {
  render(el: HTMLElement, options: Record<string, unknown>): string | undefined;
  remove(id: string): void;
};

/** What a create sends: the token and the widget that issued it (each has its own secret). */
export type CreateProof = { turnstile: string; turnstileWidget: "invisible" | "managed" };

let loading: Promise<Turnstile> | null = null;

function load(): Promise<Turnstile> {
  return (loading ??= new Promise<Turnstile>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => {
      const t = (window as { turnstile?: Turnstile }).turnstile;
      if (t) resolve(t);
      else reject(new Error("TURNSTILE"));
    };
    s.onerror = () => {
      // Blocked or offline: the next press tries again.
      loading = null;
      s.remove();
      reject(new Error("TURNSTILE"));
    };
    document.head.append(s);
  }));
}

/** One widget's token for the action "create"; the widget is removed once it settles. */
function run(t: Turnstile, container: HTMLElement, sitekey: string, waitMs: number, extra: Record<string, unknown> = {}): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    // Set once render returns; a callback that came first finds it unset and removes nothing.
    const widget: { id?: string } = {};
    const done = (fn: () => void) => {
      clearTimeout(timer);
      // After the callback returns: removing a widget from inside its own callback isn't safe.
      setTimeout(() => widget.id !== undefined && t.remove(widget.id));
      fn();
    };
    const fail = () => done(() => reject(new Error("TURNSTILE")));
    const timer = setTimeout(fail, waitMs);
    widget.id = t.render(container, {
      sitekey,
      action: "create",
      retry: "never",
      "refresh-expired": "never",
      callback: (token: string) => done(() => resolve(token)),
      "error-callback": fail,
      "expired-callback": fail,
      "timeout-callback": fail,
      ...extra,
    });
  });
}

/** A create's proof, or undefined off the production host. */
export async function createProof(container: HTMLElement, onAsk: (asking: boolean) => void = () => {}): Promise<CreateProof | undefined> {
  if (location.hostname !== HOST) return undefined;
  const t = await load();
  try {
    return { turnstile: await run(t, container, INVISIBLE, INVISIBLE_WAIT_MS), turnstileWidget: "invisible" };
  } catch {
    // The invisible widget's removal runs on the next tick; the checkbox goes in after it.
    await new Promise((r) => setTimeout(r));
  }
  try {
    const token = await run(t, container, MANAGED, MANAGED_WAIT_MS, {
      appearance: "interaction-only",
      theme: "auto",
      "before-interactive-callback": () => onAsk(true),
    });
    return { turnstile: token, turnstileWidget: "managed" };
  } finally {
    onAsk(false);
  }
}
