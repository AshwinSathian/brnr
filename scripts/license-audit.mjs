#!/usr/bin/env node
// Production dependency licence audit (plan §2.4 step 6): no GPL, AGPL, LGPL or SSPL.
// BRNR itself is AGPL-3.0-only, but its dependencies stay permissive so the owner can still
// offer BRNR under other terms (a commercial licence) without anyone else's copyleft code in it.
// Reads package-lock.json; a package counts as production unless the lockfile marks it dev-only.
// An "A OR B" expression passes when any alternative is allowed.
import { existsSync, readFileSync } from "node:fs";

const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const COPYLEFT = /\b(A|L)?GPL|\bSSPL\b/i;
// Packages with no licence field whose licence text was read by hand.
const REVIEWED = {
  "node_modules/pause": "MIT (Readme)",
  "node_modules/requireg": "MIT (LICENSE file)",
};

function licenseOf(path, entry) {
  if (entry.license) return String(entry.license);
  const pj = `${path}/package.json`;
  if (!existsSync(pj)) return null;
  const j = JSON.parse(readFileSync(pj, "utf8"));
  if (typeof j.license === "string") return j.license;
  if (Array.isArray(j.licenses)) return j.licenses.map((l) => l.type ?? l).join(" OR ");
  return null;
}

const bad = [];
const unknown = [];
let count = 0;
for (const [path, entry] of Object.entries(lock.packages)) {
  if (!path.includes("node_modules/") || entry.link) continue; // root and workspaces
  if (entry.dev || entry.devOptional) continue;
  count += 1;
  const lic = licenseOf(path, entry) ?? REVIEWED[path];
  if (!lic) {
    unknown.push(path);
    continue;
  }
  const alternatives = lic.replace(/[()]/g, "").split(/\s+OR\s+/i);
  if (alternatives.every((a) => COPYLEFT.test(a))) bad.push(`${path}: ${lic}`);
}

console.log(`license-audit: ${count} production packages checked`);
for (const u of unknown) bad.push(`${u}: no licence field (read it, then add it to REVIEWED)`);
if (bad.length) {
  console.error("license-audit: production dependencies that fail the audit:");
  for (const b of bad) console.error(`  ${b}`);
  process.exit(1);
}
console.log("license-audit: no GPL, AGPL, LGPL or SSPL licences");
