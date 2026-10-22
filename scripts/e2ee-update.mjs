#!/usr/bin/env node
// Imports a signed @brnr/e2ee release into vendor/brnr-e2ee/ (plan §2.2).
//   node scripts/e2ee-update.mjs X.Y.Z [--allowed-signers <path>]
// Downloads the release with gh, verifies it in a temp directory, copies it in, writes
// verify-time, repoints every package.json, refreshes the lockfile without lifecycle scripts,
// then runs e2ee:verify. It commits nothing and opens no PR; review and commit the result yourself.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";

const ROOT = resolve(import.meta.dirname, "..");
const VENDOR = join(ROOT, "vendor", "brnr-e2ee");
const REPO = "AshwinSathian/brnr-e2ee";
const WORKSPACES = ["brnr-api", "brnr-contracts", "brnr-mobile", "brnr-web"];

function die(msg) {
  console.error(`e2ee:update: ${msg}`);
  process.exit(1);
}
function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: "inherit", cwd: ROOT, ...opts });
  if (r.error || r.status !== 0) die(`${cmd} ${args.join(" ")} failed`);
  return r;
}

const [version, flag, signersPath] = process.argv.slice(2);
if (!version || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version))
  die("usage: e2ee-update.mjs X.Y.Z [--allowed-signers <path>]");
if (flag !== undefined && (flag !== "--allowed-signers" || !signersPath))
  die("usage: e2ee-update.mjs X.Y.Z [--allowed-signers <path>]");

const tgzName = `brnr-e2ee-${version}.tgz`;
const tmp = mkdtempSync(join(tmpdir(), "brnr-e2ee-"));
try {
  run("gh", ["release", "download", `v${version}`, "-R", REPO, "-D", tmp,
    "-p", tgzName, "-p", "manifest.json", "-p", "manifest.json.sig"]);

  const manifest = JSON.parse(readFileSync(join(tmp, "manifest.json"), "utf8"));
  if (manifest.name !== "@brnr/e2ee" || manifest.version !== version)
    die(`manifest is ${manifest.name}@${manifest.version}, expected @brnr/e2ee@${version}`);
  const sha = `sha512-${createHash("sha512").update(readFileSync(join(tmp, tgzName))).digest("base64")}`;
  if (sha !== manifest.sha512) die(`tarball ${sha} does not match manifest ${manifest.sha512}`);

  // Pre-check the signature with the signers that will be vendored, at the import time.
  const signers = signersPath ? resolve(signersPath) : join(VENDOR, "allowed_signers");
  if (!existsSync(signers)) die(`no allowed_signers at ${signers}`);
  const now = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const v = spawnSync("ssh-keygen", ["-Y", "verify", "-n", "brnr-e2ee/release", "-I", "owner",
    "-s", join(tmp, "manifest.json.sig"), "-f", signers, `-Overify-time=${now}`],
    { input: readFileSync(join(tmp, "manifest.json")), encoding: "utf8" });
  if (v.status !== 0) die(`signature does not verify: ${(v.stderr || v.stdout).trim()}`);

  for (const f of readdirSync(VENDOR)) if (/^brnr-e2ee-.*\.tgz$/.test(f)) rmSync(join(VENDOR, f));
  copyFileSync(join(tmp, tgzName), join(VENDOR, tgzName));
  copyFileSync(join(tmp, "manifest.json"), join(VENDOR, "manifest.json"));
  copyFileSync(join(tmp, "manifest.json.sig"), join(VENDOR, "manifest.json.sig"));
  if (signersPath) copyFileSync(signers, join(VENDOR, "allowed_signers"));
  writeFileSync(join(VENDOR, "verify-time"), `${now}\n`);

  for (const ws of WORKSPACES) {
    const pj = join(ROOT, ws, "package.json");
    const j = JSON.parse(readFileSync(pj, "utf8"));
    if (j.dependencies?.["@brnr/e2ee"] === undefined) continue;
    j.dependencies["@brnr/e2ee"] = `file:../vendor/brnr-e2ee/${tgzName}`;
    writeFileSync(pj, `${JSON.stringify(j, null, 2)}\n`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

run("npm", ["install", "--ignore-scripts"]);
run("node", ["scripts/e2ee-verify.mjs"]);
console.log(`e2ee:update: vendored @brnr/e2ee ${version}. Review the diff, run npm run check:all, then commit.`);
