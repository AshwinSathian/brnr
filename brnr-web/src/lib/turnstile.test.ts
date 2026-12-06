import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The page's side of Turnstile: one script tag, and the API it would set on window. */
type Options = Record<string, unknown>;
/** Calls one of a rendered widget's callbacks, as Turnstile would. */
const fire = (o: Options | undefined, name: string, arg?: string) => (o![name] as (a?: string) => void)(arg);
let scripts: { src: string; onload?: () => void; onerror?: () => void; remove: () => void }[];
let rendered: Options[];
let removed: string[];

const INVISIBLE = "0x4AAAAAAGiev2WfkBxp922y";
const MANAGED = "0x4AAAAAAGicPkk9NKkHOZTc";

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

async function started() {
  const { createProof } = await import("./turnstile");
  return createProof;
}

describe("createProof (review W3)", () => {
  it("off the production host it loads nothing and returns no proof", async () => {
    vi.stubGlobal("location", { hostname: "127.0.0.1" });
    const createProof = await started();
    expect(await createProof({} as HTMLElement)).toBeUndefined();
    expect(scripts).toEqual([]);
  });

  it("the invisible widget runs first, on press, and its token says which widget issued it", async () => {
    const createProof = await started();
    const asks: boolean[] = [];
    const proof = createProof({} as HTMLElement, (a) => asks.push(a));
    await vi.advanceTimersByTimeAsync(0);
    expect(scripts[0]!.src).toBe("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit");
    serveScript();
    await vi.advanceTimersByTimeAsync(0);
    expect(rendered).toHaveLength(1);
    expect(rendered[0]).toMatchObject({ sitekey: INVISIBLE, action: "create" });
    fire(rendered[0], "callback", "tok");
    await expect(proof).resolves.toEqual({ turnstile: "tok", turnstileWidget: "invisible" });
    await vi.advanceTimersByTimeAsync(0);
    expect(removed).toEqual(["w1"]);
    expect(asks).toEqual([]);
  });

  it("when the invisible check fails, the managed checkbox runs and the page hears when it asks", async () => {
    const createProof = await started();
    const asks: boolean[] = [];
    const proof = createProof({} as HTMLElement, (a) => asks.push(a));
    await vi.advanceTimersByTimeAsync(0);
    serveScript();
    await vi.advanceTimersByTimeAsync(0);
    fire(rendered[0], "error-callback");
    await vi.advanceTimersByTimeAsync(0);
    expect(removed).toEqual(["w1"]);
    expect(rendered[1]).toMatchObject({ sitekey: MANAGED, action: "create", appearance: "interaction-only" });
    fire(rendered[1], "before-interactive-callback");
    expect(asks).toEqual([true]);
    fire(rendered[1], "callback", "tok2");
    await expect(proof).resolves.toEqual({ turnstile: "tok2", turnstileWidget: "managed" });
    expect(asks).toEqual([true, false]);
  });

  it("an invisible check that never answers gives way to the checkbox after 15 s", async () => {
    const createProof = await started();
    const proof = createProof({} as HTMLElement);
    await vi.advanceTimersByTimeAsync(0);
    serveScript();
    await vi.advanceTimersByTimeAsync(15_000);
    await vi.advanceTimersByTimeAsync(1);
    expect(rendered[1]).toMatchObject({ sitekey: MANAGED });
    fire(rendered[1], "error-callback");
    await expect(proof).rejects.toThrow("TURNSTILE");
  });

  it("a blocked script rejects, and the next press loads it again", async () => {
    const createProof = await started();
    const blocked = createProof({} as HTMLElement);
    await vi.advanceTimersByTimeAsync(0);
    scripts[0]!.onerror!();
    await expect(blocked).rejects.toThrow("TURNSTILE");
    void createProof({} as HTMLElement).catch(() => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(scripts).toHaveLength(2);
  });
});
