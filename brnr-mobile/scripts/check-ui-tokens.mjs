import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOTS = ["src/screens", "src/components"];
const EXTENSIONS = new Set([".ts", ".tsx"]);

const checks = [
  {
    id: "font-size-literal",
    description: "Numeric fontSize literal (prefer typography tokens)",
    test: (line) => /\bfontSize\s*:\s*-?\d+(?:\.\d+)?\b/.test(line),
  },
  {
    id: "line-height-literal",
    description: "Numeric lineHeight literal (prefer typography tokens)",
    test: (line) => /\blineHeight\s*:\s*-?\d+(?:\.\d+)?\b/.test(line),
  },
  {
    id: "spacing-literal",
    description:
      "Numeric spacing/radius literal (prefer SR.* scaled spacing tokens)",
    test: (line) =>
      /\b(?:padding(?:Top|Right|Bottom|Left|Horizontal|Vertical)?|margin(?:Top|Right|Bottom|Left|Horizontal|Vertical)?|borderRadius|gap|rowGap|columnGap)\s*:\s*-?\d+(?:\.\d+)?\b/.test(
        line,
      ),
  },
];

function walk(dir) {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const fullPath = join(dir, entry.name);

    if (entry.isDirectory()) {
      files.push(...walk(fullPath));
      continue;
    }

    if (!entry.isFile()) {
      continue;
    }

    for (const ext of EXTENSIONS) {
      if (entry.name.endsWith(ext)) {
        files.push(fullPath);
        break;
      }
    }
  }

  return files;
}

function gatherFiles() {
  const files = [];

  for (const root of ROOTS) {
    let stat;
    try {
      stat = statSync(root);
    } catch {
      continue;
    }

    if (stat.isDirectory()) {
      files.push(...walk(root));
    }
  }

  return files;
}

const findings = [];

for (const filePath of gatherFiles()) {
  const lines = readFileSync(filePath, "utf8").split(/\r?\n/);

  lines.forEach((line, index) => {
    for (const check of checks) {
      if (check.test(line)) {
        findings.push({
          filePath,
          line: index + 1,
          check: check.id,
          description: check.description,
          sample: line.trim(),
        });
      }
    }
  });
}

if (findings.length === 0) {
  console.log("check:ui: no obvious hardcoded sizing literals found in screens/components.");
  process.exit(0);
}

console.log("check:ui: advisory findings (review for tokenized responsive sizing):");
for (const finding of findings) {
  console.log(
    `- ${finding.filePath}:${finding.line} [${finding.check}] ${finding.description}`,
  );
  console.log(`  ${finding.sample}`);
}

console.log("\nAdvisory only: prefer T.* typography tokens and SR.* spacing tokens.");
console.log("Use rs()/rf()/rlh() only for true one-offs, and document why.");
process.exit(0);
