// C10: every shot in manifest.json exists here, and the after-review gives its verdict as "ready".
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(readFileSync(join(here, "manifest.json"), "utf8"));
const missing = manifest.filter((s) => !existsSync(join(here, s.file))).map((s) => s.file);
const review = readFileSync(join(here, "..", "after-review.md"), "utf8");
const problems = [
  ...(manifest.length === 0 ? ["manifest.json lists no shots"] : []),
  ...missing.map((f) => `missing shot: ${f}`),
  ...(review.startsWith("Verdict: ready") ? [] : ["after-review.md does not start with 'Verdict: ready'"]),
];
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`ok: ${manifest.length} shots, verdict ready`);
