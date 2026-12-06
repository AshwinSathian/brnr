// scripts/rollback.sh --dry-run against throwaway release dirs. Run: node --test scripts/
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readlinkSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const SCRIPT = join(import.meta.dirname, "rollback.sh");
const PRE = "20261205T235959-aaaaaaa";
const CUTOVER = "20261206T000127-949fbea";
const POST = "20261206T120000-bbbbbbb";
const LEGACY = "00000000T000000-legacy-1-abcdef";

/** A package dir holding the releases above, with dist pointing at `live`. */
function pkg(live) {
  const dir = mkdtempSync(join(tmpdir(), "brnr-rollback-"));
  for (const id of [LEGACY, PRE, CUTOVER, POST]) mkdirSync(join(dir, "releases", id), { recursive: true });
  symlinkSync(join("releases", live), join(dir, "dist"));
  return dir;
}

const run = (dir, ...args) =>
  spawnSync("bash", [SCRIPT, "web", ...args], { env: { ...process.env, BRNR_WEB_DIR: dir }, encoding: "utf8" });

test("a release older than the cutover is refused", () => {
  for (const id of [PRE, LEGACY]) {
    const dir = pkg(POST);
    const r = run(dir, id, "--dry-run");
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /older than the cutover/);
    assert.equal(readlinkSync(join(dir, "dist")), join("releases", POST));
  }
});

test("the cutover release and later ones are accepted, and nothing switches", () => {
  for (const id of [CUTOVER, POST]) {
    const dir = pkg(POST);
    const r = run(dir, "--dry-run", id);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`dry run: would switch .* to ${id}`));
    assert.equal(readlinkSync(join(dir, "dist")), join("releases", POST));
  }
});

test("with no id it takes the one before live, and refuses it when that is pre-cutover", () => {
  const ok = run(pkg(POST), "--dry-run");
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, new RegExp(`to ${CUTOVER}`));
  const refused = run(pkg(CUTOVER), "--dry-run");
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, new RegExp(`'${PRE}' is older than the cutover`));
});

test("an unknown or malformed id is refused", () => {
  for (const id of ["20261207T000000-nope", "../../etc"]) {
    const r = run(pkg(POST), id, "--dry-run");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /no release/);
  }
});

test("a package dir other than brnr-web is for dry runs only, and api is gone", () => {
  assert.equal(run(pkg(POST), CUTOVER).status, 2);
  assert.equal(run(pkg(POST), "--dry-run").status, 0);
  const api = spawnSync("bash", [SCRIPT, "api", "--dry-run"], { encoding: "utf8" });
  assert.equal(api.status, 2);
});
