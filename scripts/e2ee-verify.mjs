#!/usr/bin/env node
// Verifies the vendored @brnr/e2ee release before any install (plan §2.2). Run it before every
// `npm ci`. Exits non-zero on the first failed check. Needs only Node and ssh-keygen.
//
// Checks:
//   1. the manifest signature, with ssh-keygen -Y verify and -Overify-time from vendor/brnr-e2ee/verify-time;
//   2. sha512(tarball) = manifest.sha512 = the lockfile integrity;
//   3. manifest.version = the version in every package.json dependency path;
//   4. anti-downgrade: manifest.version >= origin/main's vendored version
//      (E2EE_MIN_VERSION where there is no git history, as in Docker and EAS);
//   5. every key in allowed_signers matches a pinned fingerprint from E2EE_SIGNER_FPS,
//      read locally from the root-owned /etc/brnr-e2ee/signer-fps.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const VENDOR = join(ROOT, "vendor", "brnr-e2ee");
const NAMESPACE = "brnr-e2ee/release";
const PRINCIPAL = "owner";
const PIN_FILE = "/etc/brnr-e2ee/signer-fps";
const WORKSPACES = ["", "brnr-api", "brnr-contracts", "brnr-mobile", "brnr-web"];
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const KEY_TYPES = new Set([
  "ssh-ed25519",
  "sk-ssh-ed25519@openssh.com",
  "ecdsa-sha2-nistp256",
  "sk-ecdsa-sha2-nistp256@openssh.com",
]);

function fail(msg) {
  console.error(`e2ee:verify FAILED: ${msg}`);
  process.exit(1);
}
const ok = (msg) => console.log(`e2ee:verify ok: ${msg}`);
const read = (p) => readFileSync(p, "utf8");

function semverGte(a, b) {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] > y[i];
  return true;
}

// ── Inputs ───────────────────────────────────────────────────────────────────
for (const f of ["manifest.json", "manifest.json.sig", "allowed_signers", "verify-time"])
  if (!existsSync(join(VENDOR, f))) fail(`missing vendor/brnr-e2ee/${f}`);

const manifestText = read(join(VENDOR, "manifest.json"));
let manifest;
try {
  manifest = JSON.parse(manifestText);
} catch {
  fail("manifest.json is not JSON");
}
if (manifest.name !== "@brnr/e2ee") fail(`manifest name is ${manifest.name}`);
if (typeof manifest.version !== "string" || !SEMVER.test(manifest.version))
  fail(`manifest version ${manifest.version} is not X.Y.Z`);
const tarball = join(VENDOR, `brnr-e2ee-${manifest.version}.tgz`);
if (!existsSync(tarball)) fail(`missing ${tarball}`);

// ── 5 first: the signer pin, so a swapped allowed_signers never reaches ssh-keygen ──
function pinnedFingerprints() {
  let fromFile = null;
  if (existsSync(PIN_FILE)) {
    const st = statSync(PIN_FILE);
    if (st.uid !== 0) fail(`${PIN_FILE} must be owned by root`);
    if (st.mode & 0o022) fail(`${PIN_FILE} must not be writable by group or others`);
    fromFile = read(PIN_FILE);
  }
  const fromEnv = process.env.E2EE_SIGNER_FPS;
  const parse = (s) => s.split(/[\s,]+/).filter(Boolean).sort();
  if (fromFile !== null && fromEnv !== undefined && fromEnv !== "") {
    if (parse(fromFile).join(" ") !== parse(fromEnv).join(" "))
      fail(`E2EE_SIGNER_FPS differs from ${PIN_FILE}`);
  }
  const raw = fromFile ?? fromEnv;
  if (raw === undefined || raw.trim() === "")
    fail(`E2EE_SIGNER_FPS is not set and ${PIN_FILE} does not exist`);
  const fps = parse(raw);
  for (const fp of fps)
    if (!/^SHA256:[A-Za-z0-9+/]{43}$/.test(fp)) fail(`bad pinned fingerprint ${fp}`);
  return new Set(fps);
}

const pins = pinnedFingerprints();
const signerLines = read(join(VENDOR, "allowed_signers"))
  .split("\n")
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith("#"));
if (signerLines.length === 0) fail("allowed_signers has no keys");
for (const line of signerLines) {
  const tokens = line.split(/\s+/);
  const i = tokens.findIndex((t) => KEY_TYPES.has(t));
  if (i < 1 || !tokens[i + 1]) fail(`cannot parse allowed_signers line: ${line}`);
  const blob = Buffer.from(tokens[i + 1], "base64");
  const fp = `SHA256:${createHash("sha256").update(blob).digest("base64").replace(/=+$/, "")}`;
  if (!pins.has(fp)) fail(`allowed_signers key ${fp} is not a pinned signer`);
}
ok(`all ${signerLines.length} allowed_signers keys are pinned signers`);

// ── 1. Signature ─────────────────────────────────────────────────────────────
const verifyTime = read(join(VENDOR, "verify-time")).trim();
if (!/^\d{14}$/.test(verifyTime)) fail("verify-time is not UTC YYYYMMDDhhmmss");
const sshKeygen = spawnSync("ssh-keygen", ["-?"], { stdio: "ignore" });
if (sshKeygen.error) fail("ssh-keygen not found (install openssh-client)");
const sig = spawnSync(
  "ssh-keygen",
  [
    "-Y", "verify",
    "-n", NAMESPACE,
    "-I", PRINCIPAL,
    "-s", join(VENDOR, "manifest.json.sig"),
    "-f", join(VENDOR, "allowed_signers"),
    `-Overify-time=${verifyTime}`,
  ],
  { input: manifestText, encoding: "utf8" },
);
if (sig.status !== 0) fail(`signature: ${(sig.stderr || sig.stdout).trim()}`);
ok(`signature: ${sig.stdout.trim()}`);

// ── 2. sha512 = manifest = lockfile ──────────────────────────────────────────
const sha = `sha512-${createHash("sha512").update(readFileSync(tarball)).digest("base64")}`;
if (sha !== manifest.sha512) fail(`tarball ${sha} != manifest ${manifest.sha512}`);
const lock = JSON.parse(read(join(ROOT, "package-lock.json")));
const entry = lock.packages?.["node_modules/@brnr/e2ee"];
if (!entry) fail("package-lock.json has no node_modules/@brnr/e2ee entry");
if (entry.integrity !== sha) fail(`lockfile integrity ${entry.integrity} != ${sha}`);
if (entry.resolved !== `file:vendor/brnr-e2ee/brnr-e2ee-${manifest.version}.tgz`)
  fail(`lockfile resolves @brnr/e2ee to ${entry.resolved}`);
for (const [path, e] of Object.entries(lock.packages))
  if (path.endsWith("node_modules/@brnr/e2ee") && path !== "node_modules/@brnr/e2ee")
    fail(`second copy of @brnr/e2ee in the lockfile at ${path} (${e.resolved})`);
ok(`sha512 matches manifest and lockfile (${sha.slice(0, 23)}…)`);

// ── 3. version = path ────────────────────────────────────────────────────────
let deps = 0;
for (const ws of WORKSPACES) {
  const pj = join(ROOT, ws, "package.json");
  if (!existsSync(pj)) continue;
  const j = JSON.parse(read(pj));
  for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    const spec = j[field]?.["@brnr/e2ee"];
    if (spec === undefined) continue;
    const want = `file:${ws ? "../" : ""}vendor/brnr-e2ee/brnr-e2ee-${manifest.version}.tgz`;
    if (spec !== want) fail(`${ws || "root"} ${field} has @brnr/e2ee "${spec}", want "${want}"`);
    deps += 1;
  }
}
if (deps === 0) fail("no package.json depends on @brnr/e2ee");
ok(`version ${manifest.version} matches ${deps} dependency path(s)`);

// ── 4. anti-downgrade ────────────────────────────────────────────────────────
function baselineVersion() {
  const git = spawnSync("git", ["rev-parse", "--verify", "--quiet", "origin/main"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  if (!git.error && git.status === 0) {
    const shown = spawnSync("git", ["show", "origin/main:vendor/brnr-e2ee/manifest.json"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    if (shown.status !== 0) return { version: null, from: "origin/main (no vendored release yet)" };
    return { version: JSON.parse(shown.stdout).version, from: "origin/main" };
  }
  const min = process.env.E2EE_MIN_VERSION;
  if (min === undefined || min === "")
    fail("no origin/main to compare against: set E2EE_MIN_VERSION to the deployed version");
  return { version: min, from: "E2EE_MIN_VERSION" };
}
const base = baselineVersion();
if (base.version !== null) {
  if (!SEMVER.test(base.version)) fail(`baseline version ${base.version} is not X.Y.Z`);
  if (!semverGte(manifest.version, base.version))
    fail(`downgrade: ${manifest.version} < ${base.version} (${base.from})`);
}
ok(`no downgrade (baseline ${base.version ?? "none"} from ${base.from})`);

console.log(`e2ee:verify passed for @brnr/e2ee ${manifest.version}`);
