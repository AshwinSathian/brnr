// scripts/release.mjs on throwaway package dirs. Run: node --test scripts/
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { activate, copyContracts, copyRuntimePackage, current, previous, prune, releaseId, releaseRefusal, releases, stampApi } from "./release.mjs";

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

test("a release is refused off main or with uncommitted changes, unless forced", () => {
  assert.equal(releaseRefusal("main", false, false), null);
  assert.match(releaseRefusal("feature-x", false, false), /not main/);
  assert.match(releaseRefusal("main", true, false), /uncommitted/);
  assert.equal(releaseRefusal("feature-x", true, true), null);
});

test("an API release carries its own copy of the contracts, so a rollback rolls them back", () => {
  const root = pkg();
  mkdirSync(join(root, "brnr-contracts", "dist"), { recursive: true });
  writeFileSync(join(root, "brnr-contracts", "package.json"), '{"name":"@brnr/contracts"}');
  writeFileSync(join(root, "brnr-contracts", "dist", "index.js"), "v1");
  const out = join(root, "brnr-api", "releases", "r1");
  mkdirSync(out, { recursive: true });
  copyContracts(join(root, "brnr-contracts"), out);
  writeFileSync(join(root, "brnr-contracts", "dist", "index.js"), "v2"); // a later push rebuilds them
  assert.equal(readFileSync(join(out, "node_modules", "@brnr", "contracts", "dist", "index.js"), "utf8"), "v1");
  assert.match(readFileSync(join(out, "node_modules", "@brnr", "contracts", "package.json"), "utf8"), /@brnr\/contracts/);
});

test("an API release carries its own crypto library and its dependencies, so a rollback can't load a newer one", () => {
  const root = pkg();
  const mod = (dir, name, version, deps = {}) => {
    mkdirSync(join(dir, "node_modules", name), { recursive: true });
    writeFileSync(join(dir, "node_modules", name, "package.json"), JSON.stringify({ name, version, dependencies: deps }));
  };
  // Hoisted like npm: the library under the app, its dependencies at the root, one nested.
  mod(join(root, "brnr-api"), "brnr-e2ee", "2.0.0", { "@noble/curves": "2.4.0", zod: "4.6.7" });
  mod(root, "@noble/curves", "2.4.0");
  mod(join(root, "brnr-api", "node_modules", "brnr-e2ee"), "zod", "4.6.7");
  const out = join(root, "brnr-api", "releases", "r1");
  mkdirSync(out, { recursive: true });
  copyRuntimePackage("brnr-e2ee", join(root, "brnr-api"), out);
  const version = (...p) => JSON.parse(readFileSync(join(out, "node_modules", ...p, "package.json"), "utf8")).version;
  assert.equal(version("brnr-e2ee"), "2.0.0");
  assert.equal(version("@noble/curves"), "2.4.0");
  assert.equal(version("brnr-e2ee", "node_modules", "zod"), "4.6.7"); // nested stays nested
  // A later install changes nothing in the release.
  mod(join(root, "brnr-api"), "brnr-e2ee", "3.0.0");
  assert.equal(version("brnr-e2ee"), "2.0.0");
  assert.throws(() => copyRuntimePackage("not-installed", join(root, "brnr-api"), out), /not-installed/);
});
