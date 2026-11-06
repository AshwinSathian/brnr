import type { ChatParticipantPayload, MessageEnvelope } from "@brnr/contracts";
import { describe, expect, it } from "vitest";
import type { ChatMessage } from "../lib/messageMerge";
import { hasQueue, initialState, isWaiting, reactionsFor, reduce, type Action, type ChatState } from "./state";

const ME = "me-device-000000";
const THEM = "them-device-00000";
const t0 = Date.parse("2026-11-07T10:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

const env = (id: string, from = THEM, extra: Partial<MessageEnvelope> = {}): MessageEnvelope => ({
  messageId: id,
  chatId: "abcdefghjkmn",
  senderDeviceId: from,
  createdAt: iso(t0),
  expiresAt: iso(t0 + 3_600_000),
  bodyType: "e2ee",
  body: "x",
  ...extra,
});
const msg = (id: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ ...env(id, ME), plaintext: "hi", ...extra });
const unsent = (cmid: string, extra: Partial<ChatMessage>): ChatMessage =>
  msg(cmid, { clientMessageId: cmid, expiresAt: "", ...extra });
const them: ChatParticipantPayload = { participantId: THEM, state: "active", online: true, nickname: "Sam" };
const self: ChatParticipantPayload = { participantId: ME, state: "active", online: true, nickname: "Me" };

const base = (over: Partial<ChatState> = {}): ChatState => ({ ...initialState(), selfId: ME, ...over });
const run = (s: ChatState, ...as: Action[]) => as.reduce(reduce, s);

describe("chat reducer", () => {
  const cases: Array<[string, ChatState, Action[], (s: ChatState) => void]> = [
    ["status leaving connected stops the typing dots", base({ isPeerTyping: true, status: "connected" }), [{ t: "status", status: "disconnected" }], (s) => {
      expect(s).toMatchObject({ status: "disconnected", isPeerTyping: false });
    }],
    ["self sets the participant id", initialState(), [{ t: "self", selfId: ME }], (s) => expect(s.selfId).toBe(ME)],
    ["synced merges the sync and takes roster, timer and nicknames", base({ messages: [unsent("c1", { pending: true })] }), [{
      t: "synced",
      peer: them,
      self,
      chatTtl: "1h",
      chatEndsAt: t0 + 86_400_000,
      sync: { ids: ["m1", "m2"], messages: [env("m1"), env("m2", ME, { clientMessageId: "c1" })] },
      plaintextOf: (e) => (e.messageId === "m1" ? "cached" : null),
    }], (s) => {
      expect(s).toMatchObject({ status: "connected", chatTtl: "1h", myNickname: "Me", peerNickname: "Sam", peer: { participantId: THEM, online: true } });
      // c1 landed as m2: the unsent copy goes, its text stays.
      expect(s.messages.map((m) => [m.messageId, m.plaintext])).toEqual([["m1", "cached"], ["m2", "hi"]]);
    }],
    ["synced before self is known keeps messages", initialState(), [{
      t: "synced", peer: null, self, chatTtl: "1h", chatEndsAt: 1, sync: { ids: [], messages: [] }, plaintextOf: () => null,
    }], (s) => expect(s.peer).toBeNull()],
    ["add appends", base(), [{ t: "add", msg: msg("a") }], (s) => expect(s.messages).toHaveLength(1)],
    ["patch changes only the unsent message with that cmid", base({ messages: [unsent("c1", { queued: true }), msg("m1", { clientMessageId: "c1" })] }),
      [{ t: "patch", cmid: "c1", patch: { queued: false, pending: true } }], (s) => {
        expect(s.messages[0]).toMatchObject({ pending: true, queued: false });
        expect(s.messages[1].pending).toBeUndefined();
      }],
    ["upsert adds a new incoming message", base(), [{ t: "upsert", msg: { ...env("m1"), plaintext: null } }], (s) => expect(s.messages).toHaveLength(1)],
    ["upsert keeps known text when a later decrypt has none, and clears unreadable on text",
      base({ messages: [{ ...env("m1"), plaintext: null, unreadable: true }] }),
      [{ t: "upsert", msg: { ...env("m1"), plaintext: null } }, { t: "upsert", msg: { ...env("m1"), plaintext: "now" } }],
      (s) => expect(s.messages[0]).toMatchObject({ plaintext: "now", unreadable: undefined })],
    ["upsert keeps unreadable while there is still no text", base({ messages: [{ ...env("m1"), plaintext: null, unreadable: true }] }),
      [{ t: "upsert", msg: { ...env("m1"), plaintext: null } }], (s) => expect(s.messages[0].unreadable).toBe(true)],
    ["remove drops by id", base({ messages: [msg("a"), msg("b")] }), [{ t: "remove", messageId: "a" }], (s) => expect(s.messages.map((m) => m.messageId)).toEqual(["b"])],
    ["deleted: our view-once shows Burned, anything else goes (D13)",
      base({ messages: [msg("v", { burnAfterReading: true }), { ...env("x"), plaintext: "t" }] }),
      [{ t: "deleted", messageId: "v" }, { t: "deleted", messageId: "x" }],
      (s) => expect(s.messages).toEqual([expect.objectContaining({ messageId: "v", burned: true })])],
    ["expire drops delivered messages past expiresAt, keeps unsent", base({ messages: [msg("old"), unsent("c", { queued: true })] }),
      [{ t: "expire", serverNow: t0 + 3_600_001 }], (s) => expect(s.messages.map((m) => m.messageId)).toEqual(["c"])],
    ["joined sets the peer online", base(), [{ t: "joined", participant: { ...them, online: false } }], (s) => {
      expect(s.peer).toEqual({ participantId: THEM, online: true, state: "active" });
      expect(s.peerNickname).toBe("Sam");
    }],
    ["presence of the peer going offline stops typing", base({ peer: { participantId: THEM, online: true, state: "active" }, isPeerTyping: true }),
      [{ t: "presence", participantId: THEM, online: false }], (s) => expect(s).toMatchObject({ peer: { online: false }, isPeerTyping: false })],
    ["presence of someone else is ignored", base(), [{ t: "presence", participantId: "x", online: true }], (s) => expect(s.peer).toBeNull()],
    ["left marks the peer left", base({ peer: { participantId: THEM, online: true, state: "active" } }),
      [{ t: "left", participantId: THEM }, { t: "left", participantId: "other" }], (s) => expect(s.peer).toEqual({ participantId: THEM, online: false, state: "left" })],
    ["typing and seen", base(), [{ t: "typing", on: true }, { t: "typing", on: true }, { t: "seen", messageId: "m9" }],
      (s) => expect(s).toMatchObject({ isPeerTyping: true, peerSeenMessageId: "m9" })],
    ["nicknames: mine, theirs, and a stranger's ignored", base({ peer: { participantId: THEM, online: true, state: "active" } }),
      [{ t: "nickname", participantId: ME, nickname: "A" }, { t: "nickname", participantId: THEM, nickname: "" }, { t: "nickname", participantId: "x", nickname: "Z" }],
      (s) => expect(s).toMatchObject({ myNickname: "A", peerNickname: null })],
    ["one reaction per sender; a new one replaces it; null removes (CQ-18)", base(),
      [
        { t: "reaction", target: "m1", sender: ME, emoji: "🔥" },
        { t: "reaction", target: "m1", sender: ME, emoji: "🔥" },
        { t: "reaction", target: "m1", sender: THEM, emoji: "💀" },
        { t: "reaction", target: "m1", sender: ME, emoji: "😂" },
      ],
      (s) => expect(reactionsFor(s, "m1")).toEqual(["😂", "💀"])],
    ["removing the last reaction drops the target", base(), [
      { t: "reaction", target: "m1", sender: ME, emoji: "🔥" },
      { t: "reaction", target: "m1", sender: ME, emoji: null },
    ], (s) => {
      expect(s.reactions.size).toBe(0);
      expect(reactionsFor(s, "m1")).toEqual([]);
    }],
    ["safety groups", base(), [{ t: "safety", groups: ["12345"] }], (s) => expect(s.peerSafetyGroups).toEqual(["12345"])],
    ["requeue puts in-flight sends back in the queue", base({ messages: [unsent("c1", { pending: true }), msg("m1", { clientMessageId: "c2" })] }),
      [{ t: "requeue", cmids: ["c1", "c2"] }], (s) => {
        expect(s.messages[0]).toMatchObject({ queued: true, pending: false });
        expect(s.messages[1].queued).toBeUndefined();
      }],
    ["end with clear drops every message", base({ messages: [msg("a")] }), [{ t: "end", refusal: { kind: "ended", reason: "wiped", by: "you" }, clear: true }],
      (s) => expect(s).toMatchObject({ status: "disconnected", messages: [], refusal: { kind: "ended" } })],
    ["end for an identity change marks the queue Not sent (D9)", base({ messages: [unsent("c", { queued: true })] }), [{ t: "end", refusal: { kind: "identity" } }],
      (s) => expect(s.messages[0]).toMatchObject({ queued: false, sendFailed: true })],
    ["end with no refusal keeps an earlier one", base({ refusal: { kind: "moved" } }), [{ t: "end", refusal: null }], (s) => expect(s.refusal).toEqual({ kind: "moved" })],
    ["outdated", base(), [{ t: "outdated" }], (s) => expect(s).toMatchObject({ outdated: true, status: "disconnected" })],
  ];
  for (const [name, start, actions, check] of cases) it(name, () => check(run(start, ...actions)));

  it("returns the same state when nothing changes", () => {
    const s = base({ messages: [msg("a")] });
    expect(reduce(s, { t: "expire", serverNow: t0 })).toBe(s);
    expect(reduce(s, { t: "typing", on: false })).toBe(s);
  });

  it("selectors", () => {
    expect(isWaiting(base({ status: "connected" }))).toBe(true);
    expect(isWaiting(base({ status: "connected", peer: { participantId: THEM, online: false, state: "active" } }))).toBe(false);
    expect(hasQueue(base({ messages: [unsent("c", { queued: true })] }))).toBe(true);
    expect(hasQueue(base())).toBe(false);
  });
});
