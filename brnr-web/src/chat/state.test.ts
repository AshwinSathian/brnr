import type { ChatParticipantPayload, MessageEnvelope } from "@brnr/contracts";
import { describe, expect, it } from "vitest";
import type { ChatMessage } from "../lib/messageMerge";
import { burnStep, connectClockRuns, connectionNote, countdownLabel, isEncrypted, countdownNote, hasQueue, initialState, isWaiting, reactionsFor, reduce, roomPhase, tabTitle, type Action, type ChatState, type RoomPhase } from "./state";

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
    ["synced merges the sync and takes roster and timer, but not the server's nicknames (C5)",
      base({ messages: [unsent("c1", { pending: true })], myNickname: "Mine" }), [{
      t: "synced",
      peer: them,
      self,
      chatTtl: "1h",
      chatEndsAt: t0 + 86_400_000,
      sync: { ids: ["m1", "m2"], messages: [env("m1"), env("m2", ME, { clientMessageId: "c1" })] },
      plaintextOf: (e) => (e.messageId === "m1" ? "cached" : null),
    }], (s) => {
      expect(s).toMatchObject({ status: "connected", chatTtl: "1h", myNickname: "Mine", peerNickname: null, peer: { participantId: THEM, online: true } });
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
        expect(s.messages[1]?.pending).toBeUndefined();
      }],
    ["upsert adds a new incoming message", base(), [{ t: "upsert", msg: { ...env("m1"), plaintext: null } }], (s) => expect(s.messages).toHaveLength(1)],
    ["upsert keeps known text when a later decrypt has none, and clears unreadable on text",
      base({ messages: [{ ...env("m1"), plaintext: null, unreadable: true }] }),
      [{ t: "upsert", msg: { ...env("m1"), plaintext: null } }, { t: "upsert", msg: { ...env("m1"), plaintext: "now" } }],
      (s) => expect(s.messages[0]).toMatchObject({ plaintext: "now", unreadable: undefined })],
    ["upsert keeps known text only for the same body (C1)", base({ messages: [{ ...env("m1"), plaintext: "said" }] }),
      [{ t: "upsert", msg: { ...env("m1", THEM, { body: "other" }), plaintext: null } }], (s) => expect(s.messages[0]?.plaintext).toBeNull()],
    ["upsert keeps unreadable while there is still no text", base({ messages: [{ ...env("m1"), plaintext: null, unreadable: true }] }),
      [{ t: "upsert", msg: { ...env("m1"), plaintext: null } }], (s) => expect(s.messages[0]?.unreadable).toBe(true)],
    ["remove drops by id", base({ messages: [msg("a"), msg("b")] }), [{ t: "remove", messageId: "a" }], (s) => expect(s.messages.map((m) => m.messageId)).toEqual(["b"])],
    ["deleted: our view-once stays as a text-free Burned line, anything else goes (D13)",
      base({ messages: [msg("v", { burnAfterReading: true }), { ...env("x"), plaintext: "t" }] }),
      [{ t: "deleted", messageId: "v" }, { t: "deleted", messageId: "x" }],
      (s) => expect(s.messages).toEqual([expect.objectContaining({ messageId: "v", burned: true, plaintext: "" })])],
    ["burnt: a received view-once leaves a text-free tombstone in its place",
      base({ messages: [{ ...env("v", THEM, { burnAfterReading: true }), plaintext: "secret" }, { ...env("y"), plaintext: "after" }] }),
      // The server's delete echo after our burn keeps the tombstone.
      [{ t: "burnt", messageId: "v" }, { t: "burnt", messageId: "y" }, { t: "deleted", messageId: "v" }],
      (s) => {
        expect(s.messages.map((m) => [m.messageId, m.plaintext, !!m.burned])).toEqual([["v", "", true], ["y", "after", false]]);
      }],
    ["seen never goes back: an older id after a newer one keeps the newer (S3)",
      base({ messages: [msg("a"), msg("b"), msg("c")] }),
      [{ t: "seen", messageId: "b" }, { t: "seen", messageId: "a" }, { t: "seen", messageId: "zz" }],
      (s) => expect(s.peerSeenMessageId).toBe("b")],
    ["left writes one line after the last message; a repeat doesn't", base({ messages: [msg("a")], peer: { participantId: THEM, online: true, state: "active" } }),
      [{ t: "left", participantId: THEM }, { t: "left", participantId: THEM }],
      (s) => expect(s.events.map((e) => [e.kind, e.after])).toEqual([["left", "a"]])],
    ["verified writes a line only when the person marks it now, not on a restore", base({ messages: [msg("a")] }),
      [{ t: "verified", on: true }, { t: "verified", on: false }, { t: "verified", on: true, now: true }],
      (s) => expect(s.events.map((e) => [e.kind, e.after])).toEqual([["verified", "a"]])],
    ["an event's anchor moves up when its message goes", base({ messages: [msg("a"), msg("b")], peer: { participantId: THEM, online: true, state: "active" } }),
      [{ t: "left", participantId: THEM }, { t: "remove", messageId: "b" }],
      (s) => expect(s.events[0]?.after).toBe("a")],
    ["seen moves forward", base({ messages: [msg("a"), msg("b")] }), [{ t: "seen", messageId: "a" }, { t: "seen", messageId: "b" }],
      (s) => expect(s.peerSeenMessageId).toBe("b")],
    ["expire drops delivered messages past expiresAt, keeps unsent", base({ messages: [msg("old"), unsent("c", { queued: true })] }),
      [{ t: "expire", serverNow: t0 + 3_600_001 }], (s) => expect(s.messages.map((m) => m.messageId)).toEqual(["c"])],
    ["joined sets the peer online", base(), [{ t: "joined", participant: { ...them, online: false } }], (s) => {
      expect(s.peer).toEqual({ participantId: THEM, online: true, state: "active" });
      // Their nickname comes over E2EE, not from the server's roster (C5).
      expect(s.peerNickname).toBeNull();
    }],
    ["joined adds the joined row, counting our messages that will go (L3)",
      base({ messages: [unsent("c1", { queued: true }), unsent("c2", { queued: true }), unsent("c3", { sendFailed: true }), { ...env("x"), plaintext: "t" }] }),
      [{ t: "joined", participant: them }],
      (s) => expect(s.joined).toEqual({ after: "x", sent: 2, by: "contact" })],
    ["the joined row is anchored to the last message by cmid, which survives the send", base({ messages: [unsent("c1", { queued: true })] }),
      [{ t: "joined", participant: them }, { t: "patch", cmid: "c1", patch: { messageId: "m-server", queued: false } }],
      (s) => expect(s.joined?.after).toBe("c1")],
    ["the anchor moves to the previous message when its own goes",
      base({ messages: [msg("a"), msg("b")], joined: { after: "b", sent: 2, by: "contact" } }),
      [{ t: "remove", messageId: "b" }], (s) => expect(s.joined?.after).toBe("a")],
    ["the anchor goes to the top when nothing before it is left",
      base({ messages: [msg("a")], joined: { after: "a", sent: 1, by: "contact" } }),
      [{ t: "deleted", messageId: "a" }], (s) => expect(s.joined?.after).toBeNull()],
    ["arrived adds the joiner's row", base(), [{ t: "arrived" }], (s) => expect(s.joined).toEqual({ after: null, sent: 0, by: "you" })],
    ["a second joined keeps the first row", base(), [{ t: "joined", participant: them }, { t: "add", msg: msg("a") }, { t: "joined", participant: them }],
      (s) => expect(s.joined?.after).toBeNull()],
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
        expect(s.messages[1]?.queued).toBeUndefined();
      }],
    ["end with clear drops every message", base({ messages: [msg("a")] }), [{ t: "end", refusal: { kind: "ended", reason: "wiped", by: "you" }, clear: true }],
      (s) => expect(s).toMatchObject({ status: "disconnected", messages: [], refusal: { kind: "ended" } })],
    ["end for a lost session marks the queue Not sent", base({ messages: [unsent("c", { queued: true })] }), [{ t: "end", refusal: { kind: "session_lost" } }],
      (s) => expect(s.messages[0]).toMatchObject({ queued: false, sendFailed: true })],
    ["end with no refusal keeps an earlier one", base({ refusal: { kind: "moved" } }), [{ t: "end", refusal: null }], (s) => expect(s.refusal).toEqual({ kind: "moved" })],
    ["invite: the link can show", base(), [{ t: "invite", invite: { commitment: "c", psk: "p" } }], (s) => expect(s.invite).toEqual({ commitment: "c", psk: "p" })],
    ["outdated", base(), [{ t: "outdated" }], (s) => expect(s).toMatchObject({ outdated: true, status: "disconnected" })],
  ];
  for (const [name, start, actions, check] of cases) it(name, () => check(run(start, ...actions)));

  it("returns the same state when nothing changes", () => {
    const s = base({ messages: [msg("a")] });
    expect(reduce(s, { t: "expire", serverNow: t0 })).toBe(s);
    expect(reduce(s, { t: "typing", on: false })).toBe(s);
  });

  const peer = (online: boolean, state: "active" | "left" = "active") => ({ participantId: THEM, online, state });
  const phases: Array<[string, Partial<ChatState>, RoomPhase]> = [
    ["first connect", { status: "connecting" }, "reconnecting"],
    ["connected, nobody else", { status: "connected" }, "waiting"],
    ["connected, contact here", { status: "connected", peer: peer(true) }, "paired"],
    ["contact offline", { status: "connected", peer: peer(false) }, "contactAway"],
    ["contact left", { status: "connected", peer: peer(false, "left") }, "contactLeft"],
    ["contact left while we are offline", { status: "disconnected", peer: peer(false, "left") }, "contactLeft"],
    ["socket dropped while paired", { status: "disconnected", peer: peer(true) }, "reconnecting"],
    ["socket dropped while waiting", { status: "disconnected" }, "reconnecting"],
    ["can't reach BRNR", { status: "error", peer: peer(true) }, "reconnecting"],
    ["connecting again after a drop", { status: "connecting", peer: peer(false) }, "reconnecting"],
    ["ended by a refusal", { status: "disconnected", refusal: { kind: "ended", reason: "expired", by: null } }, "ended"],
    ["refused while connected", { status: "connected", peer: peer(true), refusal: { kind: "moved" } }, "ended"],
    ["outdated", { status: "disconnected", outdated: true }, "ended"],
    ["left beats a stale refusal-free offline", { status: "error", peer: peer(false, "left") }, "contactLeft"],
  ];
  for (const [name, over, want] of phases) it(`roomPhase: ${name} → ${want}`, () => expect(roomPhase(base(over))).toBe(want));

  it("roomPhase is the same as isWaiting for waiting", () => {
    for (const [, over] of phases) expect(roomPhase(base(over)) === "waiting").toBe(isWaiting(base(over)));
  });

  it("tabTitle per phase, unread count first and never the code", () => {
    expect(tabTitle("waiting", 0)).toBe("Waiting · BRNR");
    expect(tabTitle("paired", 0)).toBe("They joined · BRNR");
    expect(tabTitle("contactAway", 0)).toBe("They joined · BRNR");
    expect(tabTitle("contactLeft", 0)).toBe("They left · BRNR");
    expect(tabTitle("reconnecting", 0)).toBe("Chat · BRNR");
    expect(tabTitle("ended", 0)).toBe("Chat ended · BRNR");
    expect(tabTitle("paired", 3)).toBe("(3) BRNR");
    expect(tabTitle("ended", 3)).toBe("Chat ended · BRNR");
  });

  it("selectors", () => {
    expect(isWaiting(base({ status: "connected" }))).toBe(true);
    expect(isWaiting(base({ status: "connected", peer: { participantId: THEM, online: false, state: "active" } }))).toBe(false);
    expect(hasQueue(base({ messages: [unsent("c", { queued: true })] }))).toBe(true);
    expect(hasQueue(base())).toBe(false);
  });
});

describe("couldn't connect: the 60 s clock and its notice", () => {
  const here = (over: Partial<ChatState> = {}) =>
    base({ status: "connected", peer: { participantId: THEM, online: true, state: "active" }, keys: "waiting", ...over });

  it("runs only while connected, with the contact present, and no ready session", () => {
    expect(connectClockRuns(here())).toBe(true);
    expect(connectClockRuns(here({ keys: "connecting" }))).toBe(true);
    expect(connectClockRuns(here({ keys: "ready" }))).toBe(false);
    expect(connectClockRuns(here({ keys: null }))).toBe(false);
    expect(connectClockRuns(here({ peer: null }))).toBe(false);
    expect(connectClockRuns(here({ peer: { participantId: THEM, online: false, state: "active" } }))).toBe(false);
    expect(connectClockRuns(here({ peer: { participantId: THEM, online: false, state: "left" } }))).toBe(false);
    expect(connectClockRuns(here({ status: "disconnected" }))).toBe(false);
    expect(connectClockRuns(here({ refusal: { kind: "session_lost" } }))).toBe(false);
    // Once it has run out, it stops: the notice stays without a clock behind it.
    expect(connectClockRuns(here({ stuck: true }))).toBe(false);
  });

  it("the notice comes with the clock's end and goes when the session becomes ready", () => {
    const s = run(here(), { t: "stuck" });
    expect(s.stuck).toBe(true);
    expect(run(s, { t: "keys", keys: "connecting" }).stuck).toBe(true);
    expect(run(s, { t: "keys", keys: "ready" }).stuck).toBe(false);
    // A clock that fires after the session became ready shows nothing.
    expect(run(here({ keys: "ready" }), { t: "stuck" }).stuck).toBe(false);
  });

  it("encrypted only once the session is ready, not while the joiner's founding is unanswered", () => {
    expect(isEncrypted(here({ keys: "connecting", peerSafetyGroups: ["11111"] }))).toBe(false);
    expect(isEncrypted(here({ keys: "ready", peerSafetyGroups: ["11111"] }))).toBe(true);
    expect(isEncrypted(here({ keys: "ready", peerSafetyGroups: null }))).toBe(false);
  });
});

describe("connectionNote (A11Y-6): transitions only, never a ticking countdown", () => {
  const cases: Array<[string, Parameters<typeof connectionNote>[0], Parameters<typeof connectionNote>[1], string | null]> = [
    ["going offline", { offline: false, status: "connected", everConnected: true }, { offline: true, status: "error", everConnected: true }, "You're offline."],
    ["back online", { offline: true, status: "error", everConnected: true }, { offline: false, status: "error", everConnected: true }, "Back online. Reconnecting to BRNR…"],
    ["reconnected", { offline: false, status: "connecting", everConnected: true }, { offline: false, status: "connected", everConnected: true }, "Reconnected."],
    ["the first connect is not news", { offline: false, status: "connecting", everConnected: false }, { offline: false, status: "connected", everConnected: false }, null],
    ["nothing changed", { offline: true, status: "error", everConnected: true }, { offline: true, status: "error", everConnected: true }, null],
    ["the server stops answering while we're online", { offline: false, status: "connected", everConnected: true }, { offline: false, status: "error", everConnected: true }, "Can't reach BRNR. Trying again."],
    ["a socket drop is the banner's, not a shout", { offline: false, status: "connected", everConnected: true }, { offline: false, status: "disconnected", everConnected: true }, null],
  ];
  for (const [name, prev, next, want] of cases) it(name, () => expect(connectionNote(prev, next)).toBe(want));
});

describe("visible burn (L7, UX-5)", () => {
  const H = 3_600_000;
  const steps: Array<[string, number, 0 | 1 | 2 | 3]> = [
    ["fresh", 1, 0],
    ["just over half left", 0.51, 0],
    ["half left", 0.5, 1],
    ["a quarter left", 0.25, 2],
    ["a tenth left", 0.1, 3],
    ["8% left (92% elapsed)", 0.08, 3],
    ["already past", -0.1, 3],
  ];
  for (const [name, left, want] of steps)
    it(`burnStep: ${name} → ${want}`, () => expect(burnStep(t0 + left * H, H, t0)).toBe(want));
  it("burnStep with no lifetime is fresh", () => expect(burnStep(t0, 0, t0)).toBe(0));

  it("countdownLabel: hours and minutes, never seconds", () => {
    expect(countdownLabel(23 * H + 59 * 60_000)).toBe("Ends in 23 h 59 min");
    expect(countdownLabel(3 * H)).toBe("Ends in 3 h");
    expect(countdownLabel(9 * 60_000 + 59_000)).toBe("Ends in 10 min");
    expect(countdownLabel(59_000)).toBe("Ends in under a minute");
    expect(countdownLabel(-1)).toBe("Ending now");
  });

  it("countdownNote speaks only when it crosses 1 hour, 10 minutes and 1 minute", () => {
    expect(countdownNote(61 * 60_000, 59 * 60_000)).toBe("This chat ends in 1 hour.");
    expect(countdownNote(59 * 60_000, 58 * 60_000)).toBeNull();
    expect(countdownNote(11 * 60_000, 9 * 60_000)).toBe("This chat ends in 10 minutes.");
    expect(countdownNote(70_000, 50_000)).toBe("This chat ends in 1 minute.");
    expect(countdownNote(null, 5 * 60_000)).toBeNull(); // the first reading isn't news
    expect(countdownNote(3 * H, 2 * H)).toBeNull();
    expect(countdownNote(70 * 60_000, 5 * 60_000)).toBe("This chat ends in 10 minutes."); // after a hidden tab
    expect(countdownNote(2 * H, 30_000)).toBe("This chat ends in 1 minute.");
  });
});
