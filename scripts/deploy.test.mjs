// scripts/deploy.sh against a fake npx, npm and node: no build, no network. git is real, in a
// temporary repository with an origin.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const V1 = "11111111-1111-4111-8111-111111111111";
const V2 = "22222222-2222-4222-8222-222222222222"; // what this run uploads
const V3 = "33333333-3333-4333-8333-333333333333"; // somebody else's

// $T/live lists the deployments, newest last, and $T/<id> the message of a version. A call that
// matches $BAD fails, and one that matches $RACE is where somebody else deploys V3. `node -e` is
// the script's own JSON reading and runs for real.
const FAKE = `#!/bin/bash
name=$(basename "$0")
[[ "$name $1" == "node -e" ]] && exec "${process.execPath}" "$@"
shift_npx=("$@")
[[ "$name" == npx ]] && shift_npx=("\${@:3}") && name=wrangler
call="$name \${shift_npx[*]}"
echo "$call" >> "$T/calls"
if [[ -n "\${LEAVES:-}" && "$call" == "npm run check:all" ]]; then echo x > left; fi
bad=""
if [[ -n "\${BAD:-}" && "$call" =~ $BAD ]]; then bad=1; fi
if [[ -n "\${RACE:-}" && "$call" =~ $RACE && ! -e "$T/${V3}" ]]; then echo ${V3} >> "$T/live"; cp "$T/${V1}" "$T/${V3}"; fi
case "$call" in
  "wrangler deployments list --json")
    [[ -n "$bad" ]] || awk '{ printf "%s{\\"created_on\\":\\"2026-12-29T00:00:%02dZ\\",\\"versions\\":[{\\"version_id\\":\\"%s\\",\\"percentage\\":100}]}", (NR > 1 ? "," : "["), NR, $1 } END { print "]" }' "$T/live" ;;
  "wrangler versions view"*) echo "{\\"annotations\\":{\\"workers/message\\":\\"$(cat "$T/\${shift_npx[2]}")\\"}}" ;;
  "wrangler deploy "*) [[ -n "$bad" ]] || { echo ${V2} >> "$T/live"; echo "\${shift_npx[2]}" > "$T/${V2}"; } ;;
  "wrangler rollback "*) [[ -n "$bad" ]] || echo "\${shift_npx[1]}" >> "$T/live" ;;
esac
[[ -z "$bad" ]]
`;

function deploy(app, { env = {}, change, message, setup = () => {} } = {}) {
  const T = mkdtempSync(join(tmpdir(), "brnr-deploy-"));
  const [origin, repo, bin] = ["origin", "repo", "bin"].map((d) => join(T, d));
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));
  const git = (cwd, ...args) => {
    const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd, env: clean, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const put = (file, text) => {
    mkdirSync(join(origin, file, ".."), { recursive: true });
    writeFileSync(join(origin, file), text);
  };
  mkdirSync(bin);
  for (const n of ["npx", "npm", "node", "curl"]) {
    writeFileSync(join(bin, n), FAKE);
    chmodSync(join(bin, n), 0o755);
  }
  for (const p of ["web", "worker", "site"]) put(`brnr-${p}/wrangler.jsonc`, '{\n  { "tag": "v1" },\n}\n');
  put("brnr-worker/src/store.ts", "one\n");
  mkdirSync(join(origin, "scripts"));
  cpSync(join(import.meta.dirname, "deploy.sh"), join(origin, "scripts/deploy.sh"));
  git(origin, "init", "-q", "-b", "main");
  git(origin, "add", ".");
  git(origin, "commit", "-q", "--no-gpg-sign", "-m", "one");
  const first = git(origin, "rev-parse", "HEAD");
  if (change) put(...change);
  git(origin, "add", ".");
  git(origin, "commit", "-q", "--no-gpg-sign", "--allow-empty", "-m", "two");
  git(T, "clone", "-q", origin, repo);
  setup({ repo, git });
  writeFileSync(join(T, "live"), `${V1}\n`);
  writeFileSync(join(T, V1), message ?? `${first} run 1-1`);
  const r = spawnSync("bash", [join(repo, "scripts/deploy.sh"), ...(app ? [app] : [])], {
    encoding: "utf8",
    env: { ...clean, PATH: `${bin}:${process.env.PATH}`, T, BRNR_SETTLE: "0", ...env },
  });
  const calls = existsSync(join(T, "calls")) ? readFileSync(join(T, "calls"), "utf8").trim().split("\n") : [];
  return { ...r, calls, live: readFileSync(join(T, "live"), "utf8").trim().split("\n").at(-1), sha: git(repo, "rev-parse", "HEAD") };
}

const uploaded = (r) => r.calls.some((c) => c.startsWith("wrangler deploy "));
const LIVE = { web: "web-live|worker-smoke", worker: "worker-smoke", site: "site-live" };

test("each package: fresh install, the whole gate, upload with the commit, live check", () => {
  for (const app of ["web", "worker", "site"]) {
    const r = deploy(app);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.live, V2);
    const at = (c) => r.calls.indexOf(c);
    const order = [at("npm ci --ignore-scripts"), at("npm run check:all"), r.calls.findIndex((c) => c.startsWith(`wrangler deploy --message ${r.sha} run `)), r.calls.findIndex((c) => RegExp(LIVE[app]).test(c))];
    assert.ok(order[0] >= 0, String(r.calls));
    assert.deepEqual(order, order.toSorted((a, b) => a - b), String(r.calls));
    assert.ok(!r.calls.some((c) => c.startsWith("wrangler rollback")));
  }
});

test("nothing is uploaded after a failed gate, or when the checkout isn't a clean origin/main", () => {
  const cases = [
    { env: { BAD: "check:all" } },
    { env: { BAD: "npm ci" } },
    { env: { LEAVES: "1" } },
    { setup: ({ repo }) => writeFileSync(join(repo, "new"), "x") },
    { setup: ({ repo, git }) => git(repo, "switch", "-qc", "other") },
    { setup: ({ repo, git }) => git(repo, "commit", "-q", "--no-gpg-sign", "--allow-empty", "-m", "local") },
    { env: { BAD: "deployments list" } },
    { env: { BAD: "^curl" } },
  ];
  for (const how of cases) {
    const r = deploy("web", how);
    assert.notEqual(r.status, 0);
    assert.equal(uploaded(r), false, String(r.calls));
    assert.equal(r.live, V1);
  }
});

test("a live check that keeps failing sends the traffic back to the version before, by its id", () => {
  for (const app of ["web", "worker", "site"]) {
    const r = deploy(app, { env: { BAD: LIVE[app] } });
    assert.equal(r.status, 1);
    assert.equal(r.live, V1);
    assert.match(r.stderr, /is live again/);
    assert.equal(r.calls.filter((c) => c.startsWith("wrangler rollback")).length, 1);
  }
});

test("somebody else's deploy after ours is left alone, and one before ours is what we go back to", () => {
  for (const app of ["web", "worker", "site"]) {
    const after = deploy(app, { env: { BAD: LIVE[app], RACE: LIVE[app] } });
    assert.equal(after.status, 1);
    assert.equal(after.live, V3);
    assert.match(after.stderr, new RegExp(`not this run's: ${V3}`));
    assert.ok(!after.calls.some((c) => c.startsWith("wrangler rollback")));
    const during = deploy(app, { env: { BAD: LIVE[app], RACE: "check:all" } });
    assert.equal(during.status, 1);
    assert.equal(during.live, V3);
    assert.ok(during.calls.some((c) => c.startsWith(`wrangler rollback ${V3} `)));
  }
});

test("the worker stays where it is when old code could misread what is stored", () => {
  for (const [how, why] of [
    [{ change: ["brnr-worker/src/store.ts", "two\n"] }, /stored format/],
    [{ change: ["brnr-worker/wrangler.jsonc", '{\n  { "tag": "v1" },\n  { "tag": "v2" },\n}\n'] }, /migration/],
    [{ message: "release by hand" }, /doesn't say which commit/],
    [{ message: "f".repeat(40) }, /doesn't say which commit/],
  ]) {
    const r = deploy("worker", { ...how, env: { BAD: "worker-smoke" } });
    assert.equal(r.status, 1);
    assert.match(r.stderr, why);
    assert.equal(r.live, V2);
    assert.ok(!r.calls.some((c) => c.startsWith("wrangler rollback")));
  }
});

test("a failed upload changes nothing, and a failed rollback says so", () => {
  const upload = deploy("site", { env: { BAD: "^wrangler deploy " } });
  assert.equal(upload.status, 1);
  assert.match(upload.stderr, /Nothing was rolled back.*run this again/);
  assert.ok(!upload.calls.some((c) => c.startsWith("wrangler rollback")));
  const back = deploy("site", { env: { BAD: "site-live|rollback" } });
  assert.equal(back.status, 1);
  assert.match(back.stderr, /did not work either/);
});

test("anything but one of the three packages is refused", () => {
  for (const app of [undefined, "mobile", "--help"]) {
    const r = deploy(app);
    assert.equal(r.status, 2);
    assert.deepEqual(r.calls, []);
  }
});
