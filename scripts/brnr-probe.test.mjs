// scripts/brnr-probe.sh with stub curl/osascript on PATH. Run: node --test scripts/
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const SCRIPT = resolve(import.meta.dirname, "brnr-probe.sh");

function rig() {
  const dir = mkdtempSync(join(tmpdir(), "brnr-probe-"));
  // curl fails for any URL listed in $dir/down.
  writeFileSync(join(dir, "curl"), `#!/bin/bash\nfor a; do u=$a; done\ngrep -qxF "$u" "${dir}/down" 2>/dev/null && exit 22\nexit 0\n`);
  writeFileSync(join(dir, "osascript"), `#!/bin/bash\necho "$2" >> "${dir}/notified"\n`);
  chmodSync(join(dir, "curl"), 0o755);
  chmodSync(join(dir, "osascript"), 0o755);
  const run = () =>
    spawnSync("bash", [SCRIPT], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        BRNR_PROBE_STATE: join(dir, "state"),
        BRNR_PROBE_URLS: "https://api.test/v1/health https://web.test/",
      },
    });
  const down = (...urls) => writeFileSync(join(dir, "down"), urls.join("\n") + "\n");
  const notified = () => (existsSync(join(dir, "notified")) ? readFileSync(join(dir, "notified"), "utf8").trim().split("\n") : []);
  return { run, down, notified };
}

test("healthy probes notify nobody", () => {
  const r = rig();
  for (let i = 0; i < 5; i++) assert.equal(r.run().status, 0);
  assert.deepEqual(r.notified(), []);
});

test("three failures in a row notify once, naming the URL; recovery notifies once", () => {
  const r = rig();
  r.down("https://api.test/v1/health");
  r.run();
  r.run();
  assert.deepEqual(r.notified(), []);
  r.run();
  r.run();
  r.run();
  assert.equal(r.notified().length, 1);
  assert.match(r.notified()[0], /down/);
  assert.match(r.notified()[0], /api\.test/);
  r.down();
  r.run();
  r.run();
  assert.equal(r.notified().length, 2);
  assert.match(r.notified()[1], /back up/);
});

test("a single blip resets and never notifies", () => {
  const r = rig();
  r.down("https://web.test/");
  r.run();
  r.run();
  r.down();
  r.run();
  r.down("https://web.test/");
  r.run();
  r.run();
  assert.deepEqual(r.notified(), []);
});
