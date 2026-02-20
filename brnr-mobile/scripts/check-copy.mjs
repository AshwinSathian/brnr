import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOTS = ["src/screens", "src/components"];
const EXTENSIONS = new Set([".ts", ".tsx"]);

const checks = [
  {
    id: "alert-literal",
    description: "String literal in Alert.alert(...)",
    test: (line) => /\bAlert\.alert\s*\(\s*(["'`])/.test(line),
  },
  {
    id: "placeholder-literal",
    description: "String literal placeholder prop",
    test: (line) => /\bplaceholder\s*=\s*(["'`])/.test(line),
  },
  {
    id: "a11y-label-literal",
    description: "String literal accessibilityLabel prop",
    test: (line) => /\baccessibilityLabel\s*=\s*(["'`])/.test(line),
  },
  {
    id: "actionsheet-labels",
    description: "Likely literal ActionSheet labels/options array",
    test: (line) => /\b(?:labels|options)\s*:\s*\[[^\]]*["'`]/.test(line),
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
  console.log("check:copy: no obvious hardcoded copy patterns found.");
  process.exit(0);
}

console.log("check:copy: advisory findings (review for tokenized copy usage):");
for (const finding of findings) {
  console.log(
    `- ${finding.filePath}:${finding.line} [${finding.check}] ${finding.description}`,
  );
  console.log(`  ${finding.sample}`);
}

console.log(
  "\nAdvisory only: move user-facing text into src/styles/microcopy.ts (or accessibility copy file).",
);
console.log("If a literal is intentional, keep it and add a focused eslint disable comment nearby.");
process.exit(0);
