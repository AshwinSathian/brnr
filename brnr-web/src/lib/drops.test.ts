// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createPrivateKey, createPublicKey, diffieHellman, hkdfSync } from "node:crypto";
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import {
  aliasLink,
  cleanLabel,
  isPushEndpoint,
  noteLink,
  parseAliasLink,
  parseNoteLink,
  parseRequestLink,
  requestLink,
} from "@brnr/contracts";
import { decryptNote, encryptNote, fromB64u, newDropId, newKeyPair, openSealed, openVault, sealTo, sealVault, toB64u, vaultFrom } from "@brnr/contracts/seal";

const ctx = { kind: "request", dropId: "AAAAAAAAAAAAAAAAAAAAAA" } as const;

describe("seal", () => {
  it("opens with the right key and drop only", () => {
    const { sk, pk } = newKeyPair();
    const sealed = sealTo(pk, "sk_live_ünïcode 🔑", ctx);
    expect(openSealed(sk, sealed, ctx)).toBe("sk_live_ünïcode 🔑");
    expect(openSealed(newKeyPair().sk, sealed, ctx)).toBeNull();
    expect(openSealed(sk, sealed, { ...ctx, dropId: "BAAAAAAAAAAAAAAAAAAAAA" })).toBeNull();
    expect(openSealed(sk, sealed, { ...ctx, kind: "alias" })).toBeNull();
  });

  it("refuses any flipped byte", () => {
    const { sk, pk } = newKeyPair();
    const raw = fromB64u(sealTo(pk, "x", ctx))!;
    for (let i = 0; i < raw.length; i += 7) {
      const t = raw.slice();
      t[i] = (t[i] ?? 0) ^ 1;
      const b64 = btoa(String.fromCharCode(...t)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      expect(openSealed(sk, b64, ctx)).toBeNull();
    }
    expect(openSealed(sk, "not base64!", ctx)).toBeNull();
  });

  it("matches an independent opener (node:crypto X25519 and HKDF)", () => {
    const { sk, pk } = newKeyPair();
    const raw = fromB64u(sealTo(pk, "interop", ctx))!;
    const epk = raw.subarray(1, 33);
    const jwk = (x: Uint8Array) => Buffer.from(x).toString("base64url");
    const shared = diffieHellman({
      privateKey: createPrivateKey({ key: { kty: "OKP", crv: "X25519", d: sk, x: pk }, format: "jwk" }),
      publicKey: createPublicKey({ key: { kty: "OKP", crv: "X25519", x: jwk(epk) }, format: "jwk" }),
    });
    const k = new Uint8Array(hkdfSync("sha256", shared, Buffer.concat([epk, fromB64u(pk)!]), "brnr-drop-seal v1", 32));
    const ad = Buffer.concat([raw.subarray(0, 33), Buffer.from(`${ctx.kind}|${ctx.dropId}`)]);
    const pt = xchacha20poly1305(k, raw.subarray(33, 57), ad).decrypt(raw.subarray(57));
    expect(new TextDecoder().decode(pt)).toBe("interop");
  });
});

describe("notes", () => {
  it("decrypt with the key and drop they were made for", () => {
    const id = newDropId();
    const { key, ciphertext } = encryptNote("hunter2", id);
    expect(decryptNote(key, ciphertext, id)).toBe("hunter2");
    expect(decryptNote(key, ciphertext, newDropId())).toBeNull();
    expect(decryptNote(encryptNote("x", id).key, ciphertext, id)).toBeNull();
  });
});

describe("vaults", () => {
  const prf = new Uint8Array(32).fill(7);

  it("come from the PRF output alone: same passkey, same vault; another passkey, another", () => {
    const v = vaultFrom(prf);
    expect(vaultFrom(new Uint8Array(32).fill(7))).toEqual(v);
    expect(v.dropId).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(v.ownerSecret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const w = vaultFrom(new Uint8Array(32).fill(8));
    for (const k of ["dropId", "ownerSecret", "key"] as const) expect(w[k]).not.toBe(v[k]);
    expect(new Set([v.dropId, v.ownerSecret, v.key]).size).toBe(3);
    // HKDF-SHA256 with no salt, as node:crypto computes it.
    expect(v.key).toBe(toB64u(new Uint8Array(hkdfSync("sha256", prf, new Uint8Array(), "brnr-vault v1|key", 32))));
    expect(() => vaultFrom(new Uint8Array(16))).toThrow();
  });

  it("open with their key and vault only", () => {
    const v = vaultFrom(prf);
    const sealed = sealVault(v.key, "links", v.dropId);
    expect(openVault(v.key, sealed, v.dropId)).toBe("links");
    expect(openVault(v.key, sealed, newDropId())).toBeNull();
    expect(openVault(vaultFrom(new Uint8Array(32).fill(9)).key, sealed, v.dropId)).toBeNull();
    // A note's box with the same key and id still doesn't open as a vault.
    expect(decryptNote(v.key, sealed, v.dropId)).toBeNull();
  });
});

describe("links", () => {
  const origin = "https://chat.example";
  it("round-trip, with a label that survives any text", () => {
    const id = newDropId();
    const { pk } = newKeyPair();
    const label = "Stripe key · prod.\nnext line";
    const r = parseRequestLink(requestLink(origin, id, pk, label));
    expect(r).toEqual({ dropId: id, pk, label: "Stripe key · prod. next line" });
    expect(parseRequestLink(requestLink(origin, id, pk))).toEqual({ dropId: id, pk, label: "" });
    expect(parseAliasLink(aliasLink(origin, id, pk))).toEqual({ dropId: id, pk });
    expect(parseNoteLink(noteLink(origin, id, pk))).toEqual({ dropId: id, key: pk });
  });

  it("refuse damaged or extended fragments", () => {
    const { pk } = newKeyPair();
    expect(parseRequestLink(`/r#short.${pk}`)).toBeNull();
    expect(parseAliasLink(`/a#${newDropId()}.${pk}.extra`)).toBeNull();
    expect(parseNoteLink(`/s#${newDropId()}.${pk.slice(1)}`)).toBeNull();
    expect(parseRequestLink(`/r#${newDropId()}.${pk}.%%%`)).toBeNull();
  });

  it("cap labels at 80 characters on one line", () => {
    expect(cleanLabel("a".repeat(200))).toHaveLength(80);
    expect(cleanLabel("\u0000x y ")).toBe("x y");
  });
});

describe("push endpoints", () => {
  it("allow the known push services over https only", () => {
    expect(isPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(isPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x")).toBe(true);
    expect(isPushEndpoint("https://web.push.apple.com/QOx")).toBe(true);
    expect(isPushEndpoint("http://fcm.googleapis.com/x")).toBe(false);
    expect(isPushEndpoint("https://fcm.googleapis.com.evil.test/x")).toBe(false);
    expect(isPushEndpoint("https://evilpush.apple.com.test/")).toBe(false);
    expect(isPushEndpoint("https://fcm.googleapis.com:8443/x")).toBe(false);
    expect(isPushEndpoint("https://user@fcm.googleapis.com/x")).toBe(false);
  });
});
