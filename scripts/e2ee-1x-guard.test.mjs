// scripts/e2ee-1x-guard.sh --self-test: a planted 1.x name is caught, an allowed test input isn't,
// and the self-test's scratch repository never touches the repository that runs it.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const guard = resolve(import.meta.dirname, "e2ee-1x-guard.sh");
// This test may itself run inside a hook (pre-push runs check:all), so its own git calls drop them.
const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));

test("the 1.x guard's self-test passes", () => {
  const r = spawnSync("bash", [guard, "--self-test"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
});

// Git hooks export GIT_DIR (an absolute path in a linked worktree) and GIT_INDEX_FILE. With them
// inherited, the self-test's `git init` and `git add` once rewrote the pushing worktree's index and
// set core.bare in the shared config.
test("the self-test leaves the calling repository alone when a hook's git variables are set", (t) => {
  const repo = mkdtempSync(join(tmpdir(), "guard-caller-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", env: clean }).trim();
  git("init", "-q");
  writeFileSync(join(repo, "kept.txt"), "kept\n");
  git("add", "kept.txt");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "kept");
  const env = { ...clean, GIT_DIR: join(repo, ".git"), GIT_INDEX_FILE: join(repo, ".git", "index"), GIT_WORK_TREE: repo };

  const r = spawnSync("bash", [guard, "--self-test"], { encoding: "utf8", env });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(git("status", "--porcelain"), "", "the caller's index changed");
  assert.equal(git("config", "--get", "core.bare"), "false");
});
