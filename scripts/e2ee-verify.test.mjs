// Negative cases for scripts/e2ee-verify.mjs, each on a throwaway copy of the inputs (no git, so
// E2EE_MIN_VERSION is the downgrade baseline). Run: node --test scripts/
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const ROOT = resolve(import.meta.dirname, "..");
const PINS =
  "SHA256:QI40oMxsO0Whb1fJ8jBlkHWlS2LpDRfKqhwXRGo0Ai8 SHA256:qzeOZQckdtBza0jhnG2I+xqJZYzHYNdbolnPRgqQvcs";

function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), "e2ee-verify-"));
  mkdirSync(join(dir, "scripts"));
  cpSync(join(ROOT, "scripts", "e2ee-verify.mjs"), join(dir, "scripts", "e2ee-verify.mjs"));
  cpSync(join(ROOT, "vendor"), join(dir, "vendor"), { recursive: true });
  for (const f of ["package.json", "package-lock.json"]) cpSync(join(ROOT, f), join(dir, f));
  for (const ws of ["brnr-api", "brnr-contracts", "brnr-mobile", "brnr-web"]) {
    mkdirSync(join(dir, ws));
    cpSync(join(ROOT, ws, "package.json"), join(dir, ws, "package.json"));
  }
  return dir;
}

function verify(dir, env = {}) {
  const r = spawnSync(process.execPath, [join(dir, "scripts", "e2ee-verify.mjs")], {
    cwd: dir,
    encoding: "utf8",
    env: { PATH: process.env.PATH, E2EE_SIGNER_FPS: PINS, E2EE_MIN_VERSION: "1.0.0", ...env },
  });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

function check(name, mutate, env, expect) {
  test(name, () => {
    const dir = sandbox();
    try {
      mutate(dir);
      const r = verify(dir, env);
      if (expect === null) assert.equal(r.status, 0, r.out);
      else {
        assert.notEqual(r.status, 0, r.out);
        assert.match(r.out, expect);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

const edit = (dir, rel, fn) => writeFileSync(join(dir, rel), fn(readFileSync(join(dir, rel), "utf8")));
const tgz = "vendor/brnr-e2ee/brnr-e2ee-1.0.0.tgz";

check("passes on the vendored release", () => {}, {}, null);
check("rejects a modified tarball", (d) => {
  const b = readFileSync(join(d, tgz));
  b[b.length - 1] ^= 1;
  writeFileSync(join(d, tgz), b);
}, {}, /tarball .* != manifest/);
check("rejects a modified manifest", (d) =>
  edit(d, "vendor/brnr-e2ee/manifest.json", (s) => s.replace('"commit":"f', '"commit":"e')), {}, /signature/);
check("rejects a key smuggled inside a quoted option", (d) =>
  edit(d, "vendor/brnr-e2ee/allowed_signers", (s) => {
    const [first] = s.split("\n");
    const pinned = first.split(" ").slice(-2).join(" ");
    return `owner namespaces="brnr-e2ee/release ${pinned}" ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHk5l0kGq7rC7mVxg6dE5c3s2Q0bq8r6t2uZ0v8Jx2yQ\n`;
  }), {}, /strict format/);
check("enforces E2EE_MIN_VERSION as a baseline", () => {}, { E2EE_MIN_VERSION: "2.0.0" }, /downgrade/);
check("rejects an unpinned key in allowed_signers", (d) =>
  edit(d, "vendor/brnr-e2ee/allowed_signers", (s) =>
    `${s}owner namespaces="brnr-e2ee/release" ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHk5l0kGq7rC7mVxg6dE5c3s2Q0bq8r6t2uZ0v8Jx2yQ\n`),
  {}, /is not a pinned signer/);
check("rejects when the pins do not cover the signers", () => {},
  { E2EE_SIGNER_FPS: "SHA256:QI40oMxsO0Whb1fJ8jBlkHWlS2LpDRfKqhwXRGo0Ai8" }, /pinned signer|differs from/);
// With the root-owned pin file present (the owner's laptop), the file is the pin and an empty
// env var cannot remove it; this case only applies where the file is absent (Docker, EAS).
if (!existsSync("/etc/brnr-e2ee/signer-fps"))
  check("rejects a missing pin", () => {}, { E2EE_SIGNER_FPS: "" }, /not set/);
check("rejects a downgrade", () => {}, { E2EE_MIN_VERSION: "1.0.1" }, /downgrade/);
check("needs a baseline without git", () => {}, { E2EE_MIN_VERSION: "" }, /E2EE_MIN_VERSION/);
check("rejects a lockfile integrity mismatch", (d) =>
  edit(d, "package-lock.json", (s) => s.replace("sha512-fS0mmcqzcVJcbeE1", "sha512-AS0mmcqzcVJcbeE1")),
  {}, /lockfile integrity/);
check("rejects a dependency path for another version", (d) =>
  edit(d, "brnr-web/package.json", (s) => s.replace("brnr-e2ee-1.0.0.tgz", "brnr-e2ee-1.0.1.tgz")),
  {}, /brnr-web dependencies/);
check("rejects a verify-time before the signers are valid", (d) =>
  writeFileSync(join(d, "vendor/brnr-e2ee/verify-time"), "20200101000000\n"), {}, /signature/);

test("a copy outside the checkout verifies it through E2EE_VERIFY_ROOT", () => {
  const dir = sandbox();
  const outside = mkdtempSync(join(tmpdir(), "e2ee-verify-pinned-"));
  try {
    cpSync(join(ROOT, "scripts", "e2ee-verify.mjs"), join(outside, "e2ee-verify.mjs"));
    const run = (extra) =>
      spawnSync(process.execPath, [join(outside, "e2ee-verify.mjs")], {
        encoding: "utf8",
        env: { PATH: process.env.PATH, E2EE_SIGNER_FPS: PINS, E2EE_MIN_VERSION: "1.0.0", E2EE_VERIFY_ROOT: dir, ...extra },
      });
    assert.equal(run({}).status, 0);
    const b = readFileSync(join(dir, tgz));
    b[0] ^= 1;
    writeFileSync(join(dir, tgz), b);
    assert.notEqual(run({}).status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});
