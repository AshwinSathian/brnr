#!/usr/bin/env node
// Releases for brnr-web (TO-3). Each build goes into brnr-web/releases/<id>/ and then brnr-web/dist
// is switched to it with one rename(2); `npm -w brnr-web run upload` puts it on the Worker. A build
// never empties what is live, and a rollback is one more switch (scripts/rollback.sh uploads it).
//
//   node scripts/release.mjs web                 build, switch, keep the newest 5
//   node scripts/release.mjs web rollback [id]   switch back (default: the one before live)
//
// Releases come from a clean main only; BRNR_RELEASE_FORCE=1 overrides, with a warning.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { basename, join, resolve } from "node:path";

const KEEP = 5;
const ID = /^\d{8}T\d{6}-[\w-]+$/;

export const releases = (pkg) => {
  try {
    return readdirSync(join(pkg, "releases")).filter((id) => ID.test(id)).sort();
  } catch {
    return [];
  }
};

export const current = (pkg) => {
  try {
    return basename(readlinkSync(join(pkg, "dist")));
  } catch {
    return null;
  }
};

export const previous = (pkg) => {
  const all = releases(pkg);
  const i = all.indexOf(current(pkg));
  return i > 0 ? all[i - 1] : null;
};

export const releaseId = (now, sha, dirty) =>
  `${now.toISOString().replace(/[-:]/g, "").slice(0, 15)}-${sha}${dirty ? "-dirty" : ""}`;

export function activate(pkg, id) {
  if (!releases(pkg).includes(id)) throw new Error(`no release ${id} in ${pkg}/releases`);
  const dist = join(pkg, "dist");
  let stat = null;
  try {
    stat = lstatSync(dist);
  } catch {}
  // First run (or after a plain `vite build` replaced the link): dist is a plain build directory.
  // Keep it as the oldest release; the stamp keeps a second one from colliding with the first.
  if (stat && !stat.isSymbolicLink()) renameSync(dist, join(pkg, "releases", `00000000T000000-legacy-${Date.now()}-${randomBytes(3).toString("hex")}`));
  const next = `${dist}.next`;
  rmSync(next, { force: true });
  symlinkSync(join("releases", id), next);
  renameSync(next, dist); // atomic: the old link is replaced, never missing
}

export function prune(pkg, keep = KEEP) {
  // Builds that were interrupted or collided leave .tmp-* dirs behind.
  try {
    for (const d of readdirSync(join(pkg, "releases")))
      if (d.startsWith(".tmp-")) rmSync(join(pkg, "releases", d), { recursive: true, force: true });
  } catch {}
  const live = current(pkg);
  const all = releases(pkg);
  for (const id of all.slice(0, Math.max(0, all.length - keep))) {
    if (id !== live) rmSync(join(pkg, "releases", id), { recursive: true, force: true });
  }
}

/** Why this tree may not be released, or null. */
export const releaseRefusal = (branch, dirty, force) =>
  force ? null : branch !== "main" ? `on ${branch}, not main` : dirty ? "uncommitted changes" : null;

// Builds into releases/.tmp-<id> (not a release name) and renames it only once it is checked,
// so a failed build never becomes a rollback target or pushes good ones out.
function build(pkg, id) {
  const out = join("releases", `.tmp-${id}`);
  rmSync(join(pkg, out), { recursive: true, force: true });
  try {
    buildInto(pkg, out, id);
  } catch (err) {
    rmSync(join(pkg, out), { recursive: true, force: true });
    throw err;
  }
  renameSync(join(pkg, out), join(pkg, "releases", id));
}

function buildInto(pkg, out, id) {
  // A measuring build (VITE_PROFILE) never ships: React's profiler and a render counter.
  execFileSync("npx", ["--no-install", "vite", "build", "--outDir", out, "--emptyOutDir"], {
    cwd: pkg,
    stdio: "inherit",
    env: { ...process.env, VITE_PROFILE: "", VITE_BUILD_ID: id },
  });
  if (!readFileSync(join(pkg, out, "index.html"), "utf8").includes(`content="${id}"`))
    throw new Error("index.html has no brnr-build meta with this release id");
}

if (import.meta.main) {
  const [app, cmd, wanted] = process.argv.slice(2);
  if (app !== "web" || (cmd && cmd !== "rollback")) {
    console.error("usage: release.mjs web [rollback [id]]");
    process.exit(2);
  }
  const pkg = resolve(import.meta.dirname, "..", `brnr-${app}`);
  if (cmd === "rollback") {
    const id = wanted || previous(pkg);
    if (!id) throw new Error(`no release before ${current(pkg)}; releases: ${releases(pkg).join(", ")}`);
    activate(pkg, id);
    console.log(`[release] ${app}: ${id} is live (rolled back)`);
  } else {
    const git = (...a) => execFileSync("git", a, { cwd: pkg, encoding: "utf8" }).trim();
    const dirty = git("status", "--porcelain") !== "";
    const force = process.env.BRNR_RELEASE_FORCE === "1";
    const refusal = releaseRefusal(git("rev-parse", "--abbrev-ref", "HEAD"), dirty, force);
    if (refusal) {
      console.error(`[release] refused: ${refusal}. Commit and build from main (BRNR_RELEASE_FORCE=1 overrides).`);
      process.exit(1);
    }
    if (force) console.warn("[release] BRNR_RELEASE_FORCE=1: building without the main/clean check");
    const id = releaseId(new Date(), git("rev-parse", "--short", "HEAD"), dirty);
    mkdirSync(join(pkg, "releases"), { recursive: true });
    build(pkg, id);
    activate(pkg, id);
    prune(pkg);
    console.log(`[release] ${app}: ${id} is live; kept ${releases(pkg).join(", ")}`);
  }
}
