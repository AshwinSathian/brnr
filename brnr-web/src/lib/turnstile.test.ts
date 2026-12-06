import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The page's side of Turnstile: one script tag, and the API it would set on window. */
type Options = Record<string, (arg?: string) => void>;
let scripts: { src: string; onload?: () => void; onerror?: () => void; remove: () => void }[];
let rendered: Options[];
let removed: string[];

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  scripts = [];
  rendered = [];
  removed = [];
  vi.stubGlobal("location", { hostname: "chat.brnr.ashwinsathian.com" });
  vi.stubGlobal("window", {});
  vi.stubGlobal("document", {
    createElement: () => ({ remove() {} }),
    head: { append: (s: (typeof scripts)[number]) => scripts.push(s) },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function serveScript() {
  (window as unknown as { turnstile: unknown }).turnstile = {
    render: (_el: unknown, o: Options) => `w${rendered.push(o)}`,
    remove: (id: string) => removed.push(id),
  };
  scripts.at(-1)!.onload!();
}

describe("createToken (review W3)", () => {
  it("off the production host it loads nothing and returns no token", async () => {
    vi.stubGlobal("location", { hostname: "127.0.0.1" });
    const { createToken } = await import("./turnstile");
    expect(await createToken({} as HTMLElement)).toBeUndefined();
    expect(scripts).toEqual([]);
  });

  it("loads the script on first use, asks for the create action, and removes the widget after its token", async () => {
    const { createToken } = await import("./turnstile");
    const token = createToken({} as HTMLElement);
    await vi.advanceTimersByTimeAsync(0);
    expect(scripts[0]!.src).toBe("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit");
    serveScript();
    await vi.advanceTimersByTimeAsync(0);
    expect(rendered[0]).toMatchObject({ action: "create", appearance: "interaction-only" });
    rendered[0]!.callback!("tok");
    await expect(token).resolves.toBe("tok");
    await vi.advanceTimersByTimeAsync(0);
    expect(removed).toEqual(["w1"]);
    // A second create reuses the script and gets a fresh widget.
    const again = createToken({} as HTMLElement);
    await vi.advanceTimersByTimeAsync(0);
    expect(scripts).toHaveLength(1);
    rendered[1]!.callback!("tok2");
    await expect(again).resolves.toBe("tok2");
  });

  it("a failed check rejects; a blocked script rejects and the next press loads it again", async () => {
    const { createToken } = await import("./turnstile");
    const blocked = createToken({} as HTMLElement);
    await vi.advanceTimersByTimeAsync(0);
    scripts[0]!.onerror!();
    await expect(blocked).rejects.toThrow("TURNSTILE");
    const failed = createToken({} as HTMLElement);
    await vi.advanceTimersByTimeAsync(0);
    expect(scripts).toHaveLength(2);
    serveScript();
    await vi.advanceTimersByTimeAsync(0);
    rendered[0]!["error-callback"]!();
    await expect(failed).rejects.toThrow("TURNSTILE");
  });
});
