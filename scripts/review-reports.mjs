#!/usr/bin/env node
// Reads BRNR's sealed reports (docs/plans/cf-backend/PLAN.md, "Reports"). The Worker seals each
// report to the reviewer's X25519 public key; only the private key, kept in a file outside this
// repo, opens it. The seal format is brnr-worker/src/seal.ts's:
//   base64url( 0x01 ‖ ephemeral X25519 public key (32) ‖ IV (12) ‖ AES-256-GCM ciphertext+tag )
//   AES key = HKDF-SHA-256(ikm = X25519(ephemeral, reviewer), salt = epk ‖ reviewer pk,
//                          info = "brnr-report-seal v1"), additional data = 0x01 ‖ epk.
//
// Usage:
//   node scripts/review-reports.mjs keygen [--key <file>]       writes a new private key (mode 600)
//                                                               and prints REPORT_PUBLIC_KEY=<...>
//   node scripts/review-reports.mjs list   [--key <file>] [--url <api>]   prints every report, opened
//   node scripts/review-reports.mjs delete <reportId>... [--url <api>]
//
// The key file defaults to $BRNR_REPORT_KEY or ~/.config/brnr/report-key.jwk, and must sit
// outside the repo. `list` and `delete` send REPORT_ADMIN_TOKEN from the environment (never an
// argument, so it stays out of shell history). The API defaults to $BRNR_API_URL or production.
// `list` exits 1 if any report fails to open.
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const VERSION = 1;
const INFO = new TextEncoder().encode("brnr-report-seal v1");
const { subtle } = globalThis.crypto;

function die(message) {
  console.error(`review-reports: ${message}`);
  process.exit(1);
}

const args = process.argv.slice(2);
const command = args.shift();
function option(name, fallback) {
  const i = args.indexOf(name);
  if (i < 0) return fallback;
  const [, value] = args.splice(i, 2);
  if (!value) die(`${name} needs a value`);
  return value;
}
const keyPath = resolve(option("--key", process.env.BRNR_REPORT_KEY || join(homedir(), ".config", "brnr", "report-key.jwk")));
const api = option("--url", process.env.BRNR_API_URL || "https://brnr-api.ashwinsathian.com").replace(/\/$/, "");

/** The real path of `p`'s nearest existing ancestor, joined back to the rest. */
function realish(p) {
  try {
    return realpathSync(p);
  } catch {
    return dirname(p) === p ? p : join(realish(dirname(p)), basename(p));
  }
}

function outsideRepo(path) {
  const repo = realpathSync(REPO);
  const p = realish(path);
  if (p === repo || p.startsWith(repo + sep)) die(`the key file must live outside the repo, not at ${path}`);
}

const b64u = (bytes) => Buffer.from(bytes).toString("base64url");

async function keygen() {
  outsideRepo(keyPath);
  const pair = await subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]);
  const jwk = await subtle.exportKey("jwk", pair.privateKey);
  mkdirSync(dirname(keyPath), { recursive: true, mode: 0o700 });
  try {
    // "wx": never overwrite a key that may still open stored reports.
    writeFileSync(keyPath, `${JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, d: jwk.d })}\n`, { flag: "wx", mode: 0o600 });
  } catch (err) {
    if (err.code === "EEXIST") die(`${keyPath} exists; move it away first if you mean to replace it`);
    throw err;
  }
  console.log(`Private key written to ${keyPath}. Back it up; without it no report can be read.`);
  console.log(`Put this in brnr-worker/wrangler.jsonc vars:`);
  console.log(`REPORT_PUBLIC_KEY=${jwk.x}`);
}

async function privateKey() {
  outsideRepo(keyPath);
  let jwk;
  try {
    jwk = JSON.parse(readFileSync(keyPath, "utf8"));
  } catch (err) {
    die(`can't read the key file ${keyPath}: ${err.message}`);
  }
  const key = await subtle.importKey("jwk", jwk, { name: "X25519" }, false, ["deriveBits"]);
  return { key, publicKey: Buffer.from(jwk.x, "base64url") };
}

/** Opens one sealed report; throws if it wasn't sealed to this key or was altered. */
async function open(sealed, { key, publicKey }) {
  const blob = Buffer.from(sealed, "base64url");
  if (blob.length < 1 + 32 + 12 + 16 || blob[0] !== VERSION) throw new Error("not a v1 sealed report");
  const epk = blob.subarray(1, 33);
  const iv = blob.subarray(33, 45);
  const ephemeral = await subtle.importKey("raw", epk, { name: "X25519" }, false, []);
  const shared = await subtle.deriveBits({ name: "X25519", public: ephemeral }, key, 256);
  const hkdf = await subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  const aes = await subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: Buffer.concat([epk, publicKey]), info: INFO },
    hkdf,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const plain = await subtle.decrypt({ name: "AES-GCM", iv, additionalData: blob.subarray(0, 33) }, aes, blob.subarray(45));
  return JSON.parse(new TextDecoder().decode(plain));
}

/**
 * One admin request. Admin requests share the API's 10-a-minute limit per IP, so a 429 waits out
 * the minute and tries again, up to three times.
 */
async function call(method, query) {
  const token = process.env.REPORT_ADMIN_TOKEN;
  if (!token) die("set REPORT_ADMIN_TOKEN in the environment");
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`${api}/v1/admin/reports${query}`, { method, headers: { authorization: `Bearer ${token}` } });
    if (r.ok) return r.json();
    if (r.status !== 429 || attempt === 3) die(`${method} /v1/admin/reports: ${r.status}`);
    console.error("review-reports: rate limited; waiting a minute");
    await new Promise((ok) => setTimeout(ok, 61_000));
  }
}

async function list() {
  const key = await privateKey();
  const out = [];
  let failed = 0;
  let after = "";
  do {
    const page = await call("GET", after ? `?after=${encodeURIComponent(after)}` : "");
    for (const r of page.reports) {
      try {
        out.push({ id: r.id, expiresDay: r.expiresDay, report: await open(r.sealed, key) });
      } catch (err) {
        failed++;
        console.error(`review-reports: ${r.id} did not open: ${err.message}`);
      }
    }
    after = page.next ?? "";
  } while (after);
  console.log(JSON.stringify(out, null, 2));
  if (failed) die(`${failed} report(s) did not open`);
}

async function remove() {
  if (args.length === 0) die("delete needs at least one report id");
  // Up to 100 ids a request.
  for (let i = 0; i < args.length; i += 100) {
    const batch = args.slice(i, i + 100);
    const { deleted } = await call("DELETE", `?${batch.map((id) => `id=${encodeURIComponent(id)}`).join("&")}`);
    console.log(`deleted ${deleted} of ${batch.length}`);
  }
}

const commands = { keygen, list, delete: remove };
if (!commands[command]) die("usage: review-reports.mjs keygen|list|delete [--key <file>] [--url <api>]");
await commands[command]();
