import { beforeEach, describe, expect, it } from "vitest";

class MemoryStorage {
  private store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.has(key) ? this.store.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
  clear(): void {
    this.store.clear();
  }
}

// Plain vitest "node" environment has no `localStorage` global — stub a
// minimal in-memory implementation rather than pulling in jsdom for this
// one module.
(globalThis as { localStorage?: Storage }).localStorage =
  new MemoryStorage() as unknown as Storage;

describe("blockedChats", () => {
  beforeEach(() => {
    globalThis.localStorage.clear();
  });

  it("a chat code is not blocked until it is blocked", async () => {
    const { isChatCodeBlocked } = await import("./blockedChats");
    expect(await isChatCodeBlocked("abc123def456")).toBe(false);
  });

  it("blockChatCodeLocally makes isChatCodeBlocked true for that code only", async () => {
    const { blockChatCodeLocally, isChatCodeBlocked } = await import("./blockedChats");
    await blockChatCodeLocally("abc123def456");
    expect(await isChatCodeBlocked("abc123def456")).toBe(true);
    expect(await isChatCodeBlocked("zzz999zzz999")).toBe(false);
  });

  it("is case-insensitive on the chat code", async () => {
    const { blockChatCodeLocally, isChatCodeBlocked } = await import("./blockedChats");
    await blockChatCodeLocally("ABC123DEF456");
    expect(await isChatCodeBlocked("abc123def456")).toBe(true);
  });

  it("blocking the same code twice does not duplicate the entry", async () => {
    const { blockChatCodeLocally } = await import("./blockedChats");
    await blockChatCodeLocally("abc123def456");
    await blockChatCodeLocally("abc123def456");
    const raw = globalThis.localStorage.getItem("brnr.web.blockedChats");
    const parsed = JSON.parse(raw ?? "[]") as string[];
    expect(parsed).toHaveLength(1);
  });

  it("caps the list at 200 entries, trimming the oldest first", async () => {
    const { blockChatCodeLocally, isChatCodeBlocked } = await import("./blockedChats");
    for (let i = 0; i < 205; i++) {
      await blockChatCodeLocally(`code${i.toString().padStart(8, "0")}`);
    }
    const raw = globalThis.localStorage.getItem("brnr.web.blockedChats");
    const parsed = JSON.parse(raw ?? "[]") as string[];
    expect(parsed).toHaveLength(200);
    expect(await isChatCodeBlocked("code00000000")).toBe(false);
    expect(await isChatCodeBlocked("code00000204")).toBe(true);
  });
});
