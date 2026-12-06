/**
 * Cloudflare Turnstile on "Start a chat" (adversarial review W3): brnr-worker refuses a create
 * without a token, so one script can't spend the day's new chats for everyone. The script loads
 * from challenges.cloudflare.com only when the button is pressed, never on page load, and only
 * on the production host: local stacks run brnr-worker with TURNSTILE "off". Most people see
 * nothing; a suspected bot gets an interactive check in `container`.
 */
const SITEKEY = "0x4AAAAAAGicPkk9NKkHOZTc";
const HOST = "chat.brnr.ashwinsathian.com";
const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
/** Long enough to solve an interactive check; past it the button stops spinning. */
const WAIT_MS = 120_000;

type Turnstile = {
  render(el: HTMLElement, options: Record<string, unknown>): string | undefined;
  remove(id: string): void;
};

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

/** A single-use token for the action "create", or undefined off the production host. */
export async function createToken(container: HTMLElement): Promise<string | undefined> {
  if (location.hostname !== HOST) return undefined;
  const t = await load();
  return new Promise<string>((resolve, reject) => {
    // Set once render returns; a callback that came first finds it unset and removes nothing.
    const widget: { id?: string } = {};
    const done = (fn: () => void) => {
      clearTimeout(timer);
      // After the callback returns: removing a widget from inside its own callback isn't safe.
      setTimeout(() => widget.id !== undefined && t.remove(widget.id));
      fn();
    };
    const timer = setTimeout(() => done(() => reject(new Error("TURNSTILE"))), WAIT_MS);
    widget.id = t.render(container, {
      sitekey: SITEKEY,
      action: "create",
      appearance: "interaction-only",
      retry: "never",
      "refresh-expired": "never",
      callback: (token: string) => done(() => resolve(token)),
      "error-callback": () => done(() => reject(new Error("TURNSTILE"))),
      "expired-callback": () => done(() => reject(new Error("TURNSTILE"))),
      "timeout-callback": () => done(() => reject(new Error("TURNSTILE"))),
    });
  });
}
