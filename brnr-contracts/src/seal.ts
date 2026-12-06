/**
 * The drops' crypto (docs/plans/drops/PLAN.md): sealing to a link's X25519 key, and one-time
 * notes. ESM only (`@brnr/contracts/seal`): @noble is ESM-only, and only clients (the web app and
 * brnr-mcp) seal or open. The server never holds a key that opens anything here.
 *
 * Sealed: 0x02 ‖ epk(32) ‖ nonce(24) ‖ XChaCha20-Poly1305(k, nonce, pt, ad = 0x02 ‖ epk ‖ ctx),
 * k = HKDF-SHA-256(ikm = X25519(esk, pk), salt = epk ‖ pk, info = "brnr-drop-seal v1"),
 * ctx = UTF-8(kind + "|" + dropId).
 * Note: nonce(24) ‖ XChaCha20-Poly1305(key, nonce, pt, ad = "brnr-note v1|" + dropId).
 */
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import type { DropKind } from "./drop";

const SEAL_VERSION = 2;
const SEAL_INFO = new TextEncoder().encode("brnr-drop-seal v1");

export function toB64u(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64u(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  try {
    const b64 = text.replace(/-/g, "+").replace(/_/g, "/");
    return Uint8Array.from(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const utf8 = (s: string) => new TextEncoder().encode(s);

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function decodeText(b: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(b);
  } catch {
    return null;
  }
}

/** A new drop id: 16 random bytes. */
export const newDropId = (): string => toB64u(random(16));
/** A new owner secret or note key: 32 random bytes. */
export const newSecret = (): string => toB64u(random(32));

/** A new X25519 key pair for a request or contact link, base64url. */
export function newKeyPair(): { sk: string; pk: string } {
  const sk = x25519.utils.randomSecretKey();
  return { sk: toB64u(sk), pk: toB64u(x25519.getPublicKey(sk)) };
}

/** The public key for a stored secret key. */
export const publicKeyOf = (sk: string): string => toB64u(x25519.getPublicKey(fromB64u(sk) ?? new Uint8Array()));

type SealCtx = Readonly<{ kind: DropKind; dropId: string }>;
const ctxBytes = (c: SealCtx) => utf8(`${c.kind}|${c.dropId}`);

function sealKey(shared: Uint8Array, epk: Uint8Array, pk: Uint8Array): Uint8Array {
  return hkdf(sha256, shared, concat(epk, pk), SEAL_INFO, 32);
}

/** `text` sealed to `pk` for one drop. Throws on a malformed key. */
export function sealTo(pk: string, text: string, ctx: SealCtx): string {
  const pkRaw = fromB64u(pk);
  if (!pkRaw || pkRaw.length !== 32) throw new Error("bad public key");
  const esk = x25519.utils.randomSecretKey();
  const epk = x25519.getPublicKey(esk);
  const k = sealKey(x25519.getSharedSecret(esk, pkRaw), epk, pkRaw);
  const header = concat(Uint8Array.of(SEAL_VERSION), epk);
  const nonce = random(24);
  const ct = xchacha20poly1305(k, nonce, concat(header, ctxBytes(ctx))).encrypt(utf8(text));
  return toB64u(concat(header, nonce, ct));
}

/** The text sealed for this drop, or null for anything that doesn't open: wrong key, drop or bytes. */
export function openSealed(sk: string, sealed: string, ctx: SealCtx): string | null {
  const skRaw = fromB64u(sk);
  const raw = fromB64u(sealed);
  if (!skRaw || skRaw.length !== 32 || !raw || raw.length < 1 + 32 + 24 + 16 || raw[0] !== SEAL_VERSION) return null;
  const epk = raw.subarray(1, 33);
  const nonce = raw.subarray(33, 57);
  try {
    const pkRaw = x25519.getPublicKey(skRaw);
    const k = sealKey(x25519.getSharedSecret(skRaw, epk), epk, pkRaw);
    const pt = xchacha20poly1305(k, nonce, concat(raw.subarray(0, 33), ctxBytes(ctx))).decrypt(raw.subarray(57));
    return decodeText(pt);
  } catch {
    return null;
  }
}

const noteAd = (dropId: string) => utf8(`brnr-note v1|${dropId}`);
const vaultAd = (dropId: string) => utf8(`brnr-vault v1|${dropId}`);

/** nonce24 ‖ XChaCha20-Poly1305(key, nonce, text, ad). */
function box(key: Uint8Array, text: string, ad: Uint8Array): string {
  const nonce = random(24);
  return toB64u(concat(nonce, xchacha20poly1305(key, nonce, ad).encrypt(utf8(text))));
}

function unbox(key: string, sealed: string, ad: Uint8Array): string | null {
  const k = fromB64u(key);
  const raw = fromB64u(sealed);
  if (!k || k.length !== 32 || !raw || raw.length < 24 + 16) return null;
  try {
    return decodeText(xchacha20poly1305(k, raw.subarray(0, 24), ad).decrypt(raw.subarray(24)));
  } catch {
    return null;
  }
}

/** A one-time note: a fresh key, which travels only in the link. */
export function encryptNote(text: string, dropId: string): { key: string; ciphertext: string } {
  const key = random(32);
  return { key: toB64u(key), ciphertext: box(key, text, noteAd(dropId)) };
}

/** A note's text, or null when the key, drop or bytes don't match. */
export const decryptNote = (key: string, ciphertext: string, dropId: string): string | null => unbox(key, ciphertext, noteAd(dropId));

/**
 * The salt a passkey's PRF is evaluated with for the contact-link backup. Fixed, so any device the
 * passkey syncs to gets the same output, and from it the same vault.
 */
export const VAULT_PRF_SALT = utf8("brnr-vault v1");

/** A vault's id, owner secret and key, all from one passkey's PRF output; the server sees none of it. */
export function vaultFrom(prf: Uint8Array): { dropId: string; ownerSecret: string; key: string } {
  if (prf.length < 32) throw new Error("PRF output too short");
  const part = (name: string, n: number) => toB64u(hkdf(sha256, prf, undefined, utf8(`brnr-vault v1|${name}`), n));
  return { dropId: part("id", 16), ownerSecret: part("owner", 32), key: part("key", 32) };
}

export const sealVault = (key: string, text: string, dropId: string): string => box(fromB64u(key) ?? new Uint8Array(), text, vaultAd(dropId));
export const openVault = (key: string, sealed: string, dropId: string): string | null => unbox(key, sealed, vaultAd(dropId));
