// scripts/brnr-probe.sh with stub curl/osascript on PATH. Run: node --test scripts/
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

test("a smoke request runs the smoke once, records it, and notifies only on failure", () => {
  const dir = mkdtempSync(join(tmpdir(), "brnr-smoke-"));
  writeFileSync(join(dir, "osascript"), `#!/bin/bash\necho "$2" >> "${dir}/notified"\n`);
  writeFileSync(join(dir, "curl"), "#!/bin/bash\nexit 0\n");
  writeFileSync(join(dir, "smoke"), `#!/bin/bash\necho "ok   create"\n[ -f "${dir}/smoke-fails" ] && { echo "FAIL x: join"; exit 1; }\necho PASS\n`);
  for (const f of ["osascript", "curl", "smoke"]) chmodSync(join(dir, f), 0o755);
  const run = () =>
    spawnSync("bash", [SCRIPT], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, BRNR_PROBE_STATE: join(dir, "state"), BRNR_PROBE_URLS: "https://web.test/", BRNR_SMOKE_REQUEST: join(dir, "smoke.request"), BRNR_SMOKE_LAST: join(dir, "smoke.last"), BRNR_SMOKE_CMD: join(dir, "smoke") },
    });
  run(); // no request: no smoke
  assert.equal(existsSync(join(dir, "smoke.last")), false);
  const settled = () => {
    // The smoke runs in the background: wait for its record.
    const t = Date.now();
    while (!existsSync(join(dir, "smoke.last")) && Date.now() - t < 5000) spawnSync("sleep", ["0.05"]);
  };
  writeFileSync(join(dir, "smoke.request"), "");
  run();
  assert.equal(existsSync(join(dir, "smoke.request")), false, "the request is consumed");
  settled();
  assert.match(readFileSync(join(dir, "smoke.last"), "utf8"), /PASS/);
  assert.equal(existsSync(join(dir, "notified")), false);
  writeFileSync(join(dir, "smoke-fails"), "");
  writeFileSync(join(dir, "smoke.request"), "");
  rmSync(join(dir, "smoke.last"));
  run();
  settled();
  for (let t = Date.now(); !existsSync(join(dir, "notified")) && Date.now() - t < 5000; ) spawnSync("sleep", ["0.05"]); // the notify follows the record
  assert.match(readFileSync(join(dir, "smoke.last"), "utf8"), /FAIL x: join/);
  assert.match(readFileSync(join(dir, "notified"), "utf8"), /smoke test failed/);
});
