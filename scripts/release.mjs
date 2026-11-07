#!/usr/bin/env node
// Releases for brnr-web and brnr-api (TO-3). Each build goes into <pkg>/releases/<id>/ and then
// <pkg>/dist, which PM2 serves, is switched to it with one rename(2). A build never empties what
// is live, and a rollback is one more switch.
//
//   node scripts/release.mjs <web|api>                 build, switch, keep the newest 5
//   node scripts/release.mjs <web|api> rollback [id]   switch back (default: the one before live)
//
// The API needs a PM2 reload after either (scripts/rollback.sh does it); serve picks up the web
// switch on the next request.
// An API release carries its own copy of brnr-contracts (node resolves the nearest node_modules),
// so a later `build:contracts` (every check:all, so every push) never changes what is live.
// Releases come from a clean main only; BRNR_RELEASE_FORCE=1 overrides, with a warning.
// ponytail: node_modules is shared, so rolling back across a dependency change needs a rebuild.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
  // First run (or after `nest start` replaced the link): dist is a plain build directory.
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

/** Copies brnr-contracts' package.json and dist into `out`/node_modules/@brnr/contracts. */
export function copyContracts(contracts, out) {
  const to = join(out, "node_modules", "@brnr", "contracts");
  mkdirSync(to, { recursive: true });
  cpSync(join(contracts, "package.json"), join(to, "package.json"));
  cpSync(join(contracts, "dist"), join(to, "dist"), { recursive: true });
}

export function stampApi(dir, id) {
  const file = join(dir, "build-id.js");
  const src = readFileSync(file, "utf8");
  const out = src.replace("exports.BUILD_ID = 'dev';", `exports.BUILD_ID = ${JSON.stringify(id)};`);
  if (out === src) throw new Error(`${file}: BUILD_ID marker not found; release would report "dev"`);
  writeFileSync(file, out);
}

// Builds into releases/.tmp-<id> (not a release name) and renames it only once it is checked,
// so a failed build never becomes a rollback target or pushes good ones out.
function build(app, pkg, id) {
  const out = join("releases", `.tmp-${id}`);
  rmSync(join(pkg, out), { recursive: true, force: true });
  try {
    buildInto(app, pkg, out, id);
  } catch (err) {
    rmSync(join(pkg, out), { recursive: true, force: true });
    throw err;
  }
  renameSync(join(pkg, out), join(pkg, "releases", id));
}

function buildInto(app, pkg, out, id) {
  const run = (args, env = {}) =>
    // A measuring build (VITE_PROFILE) never ships: React's profiler and a render counter.
    execFileSync("npx", ["--no-install", ...args], { cwd: pkg, stdio: "inherit", env: { ...process.env, VITE_PROFILE: "", ...env } });
  if (app === "web") {
    run(["vite", "build", "--outDir", out, "--emptyOutDir"], { VITE_BUILD_ID: id });
    if (!readFileSync(join(pkg, out, "index.html"), "utf8").includes(`content="${id}"`))
      throw new Error("index.html has no brnr-build meta with this release id");
  } else {
    run(["tsc", "-p", "tsconfig.build.json", "--outDir", out, "--tsBuildInfoFile", join(out, ".tsbuildinfo"), "--declaration", "false"]);
    stampApi(join(pkg, out), id);
    copyContracts(resolve(pkg, "..", "brnr-contracts"), join(pkg, out));
  }
}

if (import.meta.main) {
  const [app, cmd, wanted] = process.argv.slice(2);
  if (!["web", "api"].includes(app) || (cmd && cmd !== "rollback")) {
    console.error("usage: release.mjs <web|api> [rollback [id]]");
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
    build(app, pkg, id);
    activate(pkg, id);
    prune(pkg);
    console.log(`[release] ${app}: ${id} is live; kept ${releases(pkg).join(", ")}`);
  }
}
