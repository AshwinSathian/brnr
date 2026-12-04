import { CHAT_TTL_OPTIONS, type ChatTtlOption } from "@brnr/contracts";
import { describe, expect, it } from "vitest";
import { chatLink, parseInvite, type InviteSecret } from "./chatCode";

/**
 * The invite link (brnr-e2ee 2.0 SPEC §5.3, §16 item 3): `/c#<code>.<ttl>.<commitment>.<psk>`.
 * commitment and psk are base64url of 32 bytes. Anything else gives `invite: null`, never a throw.
 */
const C = "Hm1yRV9bQXcz4b0Ds3kF7nVq2Lw8tYp5aGxEo6uJ-_A";
const P = "z9Q-kc_W2v1yXGUt0bR7mHnL3pS8aEdJf4oVi6KlNMQ";
const inv: InviteSecret = { commitment: C, psk: P };
const ORIGIN = "https://brnr.example";

const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const rand32 = () => b64u(crypto.getRandomValues(new Uint8Array(32)));
const CODE_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
const randCode = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => CODE_ALPHABET[x & 31]).join("");

describe("chatLink", () => {
  it("puts code, timer, commitment and psk in the fragment", () => {
    expect(chatLink("4vm6kbk6hk55", "24h", inv, ORIGIN)).toBe(`${ORIGIN}/c#4vm6kbk6hk55.24h.${C}.${P}`);
  });
  it("keeps an empty timer field when the timer is unknown, so positions stay fixed", () => {
    expect(chatLink("4vm6kbk6hk55", null, inv, ORIGIN)).toBe(`${ORIGIN}/c#4vm6kbk6hk55..${C}.${P}`);
  });
  it("still makes a code-only link when there is no invite", () => {
    expect(chatLink("4vm6kbk6hk55", "1h", null, ORIGIN)).toBe(`${ORIGIN}/c#4vm6kbk6hk55.1h`);
  });
});

describe("parseInvite", () => {
  const cases: Array<[string, ReturnType<typeof parseInvite>]> = [
    // Current links.
    [`${ORIGIN}/c#4vm6kbk6hk55.24h.${C}.${P}`, { code: "4vm6kbk6hk55", ttl: "24h", invite: inv }],
    [`#4vm6kbk6hk55.session.${C}.${P}`, { code: "4vm6kbk6hk55", ttl: "session", invite: inv }],
    [`4vm6kbk6hk55..${C}.${P}`, { code: "4vm6kbk6hk55", ttl: null, invite: inv }],
    // Pasted with sentence punctuation or wrapped by a chat app.
    [`${ORIGIN}/c#4vm6kbk6hk55.4h.${C}.${P}.`, { code: "4vm6kbk6hk55", ttl: "4h", invite: inv }],
    [`(${ORIGIN}/c#4vm6kbk6hk55.4h.${C}.${P})`, { code: "4vm6kbk6hk55", ttl: "4h", invite: inv }],
    [`${ORIGIN}/c#4vm6kbk6hk55.4h.${C.slice(0, 20)}\n${C.slice(20)}.${P}`, { code: "4vm6kbk6hk55", ttl: "4h", invite: inv }],
    // Unknown timer: still the invite.
    [`#4vm6kbk6hk55.forever.${C}.${P}`, { code: "4vm6kbk6hk55", ttl: null, invite: inv }],
    // Old 1.x links and bare codes: a code, no invite.
    [`${ORIGIN}/c#4vm6kbk6hk55.24h`, { code: "4vm6kbk6hk55", ttl: "24h", invite: null }],
    [`${ORIGIN}/c#4VM6-KBK6-HK55`, { code: "4vm6kbk6hk55", ttl: null, invite: null }],
    ["4vm6 kbk6 hk55", { code: "4vm6kbk6hk55", ttl: null, invite: null }],
    // Missing, cut or damaged invite fields: no invite.
    [`#4vm6kbk6hk55.24h.${C}`, { code: "4vm6kbk6hk55", ttl: "24h", invite: null }],
    [`#4vm6kbk6hk55.24h.${C}.`, { code: "4vm6kbk6hk55", ttl: "24h", invite: null }],
    [`#4vm6kbk6hk55.24h.${C}.${P.slice(0, 42)}`, { code: "4vm6kbk6hk55", ttl: "24h", invite: null }],
    [`#4vm6kbk6hk55.24h.${C}.${P}A`, { code: "4vm6kbk6hk55", ttl: "24h", invite: null }],
    [`#4vm6kbk6hk55.24h.${C}.${P.slice(0, 42)}+`, { code: "4vm6kbk6hk55", ttl: "24h", invite: null }],
    [`#4vm6kbk6hk55.24h.${C}.${P}.extra`, { code: "4vm6kbk6hk55", ttl: "24h", invite: null }],
    // Non-canonical base64url: the last char must leave the 2 spare bits zero.
    [`#4vm6kbk6hk55.24h.${C}.${P.slice(0, 42)}R`, { code: "4vm6kbk6hk55", ttl: "24h", invite: null }],
    // The same secret twice is a corrupted link.
    [`#4vm6kbk6hk55.24h.${P}.${P}`, { code: "4vm6kbk6hk55", ttl: "24h", invite: null }],
    // Not a code at all.
    ["4vm6kbk6hk5u", null],
    [`#.24h.${C}.${P}`, null],
    ["", null],
  ];
  for (const [input, want] of cases)
    it(`parseInvite(${JSON.stringify(input.length > 60 ? `${input.slice(0, 57)}...` : input)})`, () =>
      expect(parseInvite(input)).toEqual(want));

  it("round-trips 500 random links, and drops the invite when one invite char is damaged", () => {
    for (let i = 0; i < 500; i++) {
      const code = randCode();
      const ttl: ChatTtlOption | null = i % 5 === 4 ? null : (CHAT_TTL_OPTIONS[i % 4] ?? null);
      const invite = { commitment: rand32(), psk: rand32() };
      const link = chatLink(code, ttl, invite, ORIGIN);
      expect(parseInvite(link)).toEqual({ code, ttl, invite });
      // Damage: a char outside base64url at a random spot in the invite part.
      const start = link.indexOf("#") + 1 + code.length + 1 + (ttl?.length ?? 0) + 1;
      const at = start + Math.floor(Math.random() * (link.length - start));
      if (link[at] === ".") continue;
      const damaged = `${link.slice(0, at)}=${link.slice(at + 1)}`;
      expect(parseInvite(damaged)?.invite).toBeNull();
    }
  });

  it("never throws on random input", () => {
    for (let i = 0; i < 500; i++) {
      const s = String.fromCharCode(...crypto.getRandomValues(new Uint8Array(1 + (i % 200))));
      expect(() => parseInvite(s)).not.toThrow();
    }
  });
});
