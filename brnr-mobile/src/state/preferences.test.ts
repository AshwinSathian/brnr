const mockSecureStore = new Map<string, string>();
const mockAsyncStorage = new Map<string, string>();

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(async (key: string) => mockSecureStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    mockSecureStore.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key: string) => {
    mockSecureStore.delete(key);
  }),
}));

jest.mock("@react-native-async-storage/async-storage", () => ({
  getItem: jest.fn(async (key: string) => mockAsyncStorage.get(key) ?? null),
  setItem: jest.fn(async (key: string, value: string) => {
    mockAsyncStorage.set(key, value);
  }),
  removeItem: jest.fn(async (key: string) => {
    mockAsyncStorage.delete(key);
  }),
}));

jest.mock("expo-crypto", () => {
  const nodeCrypto = require("node:crypto") as typeof import("node:crypto");
  return {
    digestStringAsync: jest.fn(async (_algo: string, data: string) =>
      nodeCrypto.createHash("sha256").update(data, "utf8").digest("hex"),
    ),
    CryptoDigestAlgorithm: { SHA256: "SHA-256" },
    CryptoEncoding: { HEX: "hex" },
  };
});

import {
  BLOCKED_CHATS_KEY,
  isChatBlocked,
  blockChatLocally,
  MAX_BLOCKED_CHATS,
} from "./preferences";

describe("local chat block-list", () => {
  beforeEach(() => {
    mockSecureStore.clear();
    mockAsyncStorage.clear();
  });

  it("is not blocked by default", async () => {
    await expect(isChatBlocked("a1b2c3d4e5f6")).resolves.toBe(false);
  });

  it("blockChatLocally makes isChatBlocked return true for that chat only", async () => {
    await blockChatLocally("a1b2c3d4e5f6");

    await expect(isChatBlocked("a1b2c3d4e5f6")).resolves.toBe(true);
    await expect(isChatBlocked("z9y8x7w6v5u4")).resolves.toBe(false);
  });

  it("never persists the raw chat code, only its hash", async () => {
    await blockChatLocally("a1b2c3d4e5f6");

    const stored = mockSecureStore.get(BLOCKED_CHATS_KEY) ?? "";
    expect(stored).not.toContain("a1b2c3d4e5f6");
  });

  it("blocking the same chat twice does not duplicate entries", async () => {
    await blockChatLocally("a1b2c3d4e5f6");
    await blockChatLocally("a1b2c3d4e5f6");

    const stored = JSON.parse(mockSecureStore.get(BLOCKED_CHATS_KEY) ?? "[]") as string[];
    expect(stored).toHaveLength(1);
  });

  it("caps the list at MAX_BLOCKED_CHATS, dropping the oldest first", async () => {
    for (let i = 0; i < MAX_BLOCKED_CHATS + 5; i++) {
      await blockChatLocally(`chat${i.toString().padStart(8, "0")}`);
    }

    const stored = JSON.parse(mockSecureStore.get(BLOCKED_CHATS_KEY) ?? "[]") as string[];
    expect(stored).toHaveLength(MAX_BLOCKED_CHATS);

    // The earliest-blocked chat should have been trimmed...
    await expect(isChatBlocked("chat00000000")).resolves.toBe(false);
    // ...but the most recently blocked chat should still be present.
    await expect(
      isChatBlocked(`chat${(MAX_BLOCKED_CHATS + 4).toString().padStart(8, "0")}`),
    ).resolves.toBe(true);
  });
});
