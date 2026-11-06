// scripts/release.mjs on throwaway package dirs. Run: node --test scripts/
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { activate, current, previous, prune, releaseId, releases, stampApi } from "./release.mjs";

const pkg = () => mkdtempSync(join(tmpdir(), "brnr-release-"));
const fakeRelease = (dir, id) => {
  mkdirSync(join(dir, "releases", id), { recursive: true });
  writeFileSync(join(dir, "releases", id, "index.html"), id);
};
const served = (dir) => readFileSync(join(dir, "dist", "index.html"), "utf8");

test("ids sort by build time and carry the commit", () => {
  const id = releaseId(new Date("2026-11-07T15:30:12.345Z"), "380e406", false);
  assert.equal(id, "20261107T153012-380e406");
  assert.equal(releaseId(new Date("2026-11-07T15:30:12Z"), "380e406", true), "20261107T153012-380e406-dirty");
});

test("first activation keeps the old plain dist as the oldest release", () => {
  const dir = pkg();
  mkdirSync(join(dir, "dist"));
  writeFileSync(join(dir, "dist", "index.html"), "old");
  fakeRelease(dir, "20261107T100000-aaaaaaa");
  activate(dir, "20261107T100000-aaaaaaa");
  assert.equal(readlinkSync(join(dir, "dist")), join("releases", "20261107T100000-aaaaaaa"));
  assert.equal(served(dir), "20261107T100000-aaaaaaa");
  const [legacy, live] = releases(dir);
  assert.match(legacy, /^00000000T000000-legacy-\d+-[0-9a-f]{6}$/);
  assert.equal(live, "20261107T100000-aaaaaaa");
  assert.equal(readFileSync(join(dir, "releases", legacy, "index.html"), "utf8"), "old");
});

test("a second plain dist (e.g. after nest start) is kept too, not a failed deploy", () => {
  const dir = pkg();
  fakeRelease(dir, "20261107T100000-aaaaaaa");
  for (const n of [1, 2]) {
    rmSync(join(dir, "dist"), { force: true });
    mkdirSync(join(dir, "dist"));
    writeFileSync(join(dir, "dist", "index.html"), `plain ${n}`);
    activate(dir, "20261107T100000-aaaaaaa");
  }
  assert.equal(releases(dir).filter((id) => id.includes("legacy")).length, 2);
});

test("unfinished builds (.tmp-*) are never releases", () => {
  const dir = pkg();
  mkdirSync(join(dir, "releases", ".tmp-20261107T100000-aaaaaaa"), { recursive: true });
  assert.deepEqual(releases(dir), []);
});

test("switching replaces the link, and previous() is the rollback target", () => {
  const dir = pkg();
  fakeRelease(dir, "20261107T100000-aaaaaaa");
  fakeRelease(dir, "20261107T110000-bbbbbbb");
  activate(dir, "20261107T100000-aaaaaaa");
  activate(dir, "20261107T110000-bbbbbbb");
  assert.equal(current(dir), "20261107T110000-bbbbbbb");
  assert.equal(previous(dir), "20261107T100000-aaaaaaa");
  activate(dir, previous(dir));
  assert.equal(served(dir), "20261107T100000-aaaaaaa");
  assert.equal(previous(dir), null);
});

test("an unknown release is refused and the live link is untouched", () => {
  const dir = pkg();
  fakeRelease(dir, "20261107T100000-aaaaaaa");
  activate(dir, "20261107T100000-aaaaaaa");
  assert.throws(() => activate(dir, "nope"), /no release nope/);
  assert.throws(() => activate(dir, "../../etc"), /no release/);
  assert.equal(current(dir), "20261107T100000-aaaaaaa");
});

test("prune keeps the newest five and never the live one", () => {
  const dir = pkg();
  const ids = Array.from({ length: 8 }, (_, i) => `20261107T1${i}0000-sha${i}`);
  ids.forEach((id) => fakeRelease(dir, id));
  activate(dir, ids[0]); // rolled back to the oldest
  mkdirSync(join(dir, "releases", ".tmp-20261107T190000-x"));
  prune(dir);
  assert.deepEqual(readdirSync(join(dir, "releases")).filter((d) => d.startsWith(".tmp-")), []);
  assert.deepEqual(releases(dir), [ids[0], ...ids.slice(3)]);
});

test("stampApi writes the id into build-id.js and fails loudly if the marker moved", () => {
  const dir = pkg();
  writeFileSync(join(dir, "build-id.js"), "exports.BUILD_ID = void 0;\nexports.BUILD_ID = 'dev';\n");
  stampApi(dir, "20261107T100000-aaaaaaa");
  assert.match(readFileSync(join(dir, "build-id.js"), "utf8"), /exports\.BUILD_ID = "20261107T100000-aaaaaaa";/);
  assert.throws(() => stampApi(dir, "x"), /build-id\.js/);
});
