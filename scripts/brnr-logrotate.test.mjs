// scripts/brnr-logrotate.sh on a throwaway log dir. Run: node --test scripts/
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";

const SCRIPT = resolve(import.meta.dirname, "brnr-logrotate.sh");
const run = (dir) => spawnSync("bash", [SCRIPT], { env: { ...process.env, BRNR_LOG_DIR: dir } });

test("rotates each log into one gzipped copy and empties it in place", () => {
  const dir = mkdtempSync(join(tmpdir(), "brnr-logrotate-"));
  writeFileSync(join(dir, "api.log"), "day two\n");
  writeFileSync(join(dir, "api.log.1.gz"), "older copy");
  assert.equal(run(dir).status, 0);
  assert.equal(readFileSync(join(dir, "api.log"), "utf8"), "");
  assert.equal(gunzipSync(readFileSync(join(dir, "api.log.1.gz"))).toString(), "day two\n");
});

test("an empty log drops its old copy, so nothing outlives two days", () => {
  const dir = mkdtempSync(join(tmpdir(), "brnr-logrotate-"));
  writeFileSync(join(dir, "web.log"), "");
  writeFileSync(join(dir, "web.log.1.gz"), "yesterday");
  writeFileSync(join(dir, "gone.log.1.gz"), "orphan");
  const old = Date.now() / 1000 - 3 * 86_400;
  utimesSync(join(dir, "gone.log.1.gz"), old, old);
  assert.equal(run(dir).status, 0);
  assert.equal(existsSync(join(dir, "web.log.1.gz")), false);
  assert.equal(existsSync(join(dir, "gone.log.1.gz")), false);
});
