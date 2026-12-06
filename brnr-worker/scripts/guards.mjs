#!/usr/bin/env node
// C3's guards (docs/plans/cf-backend/PLAN.md): source and config rules the type checker can't see.
// Usage: node scripts/guards.mjs [workspaceDir]   (defaults to brnr-worker; C9 passes a mutated copy)
// Exits 1 and names each broken rule.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(process.argv[2] ?? join(fileURLToPath(import.meta.url), "../.."));
const COMPATIBILITY_DATE = "2026-12-01";

/** Drops comments but keeps string literals, so a rule matches code, not prose or URLs. */
export function stripComments(text) {
  return text.replace(/("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, str) =>
    str ?? m.replace(/[^\n]/g, " "),
  );
}

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? sourceFiles(p) : /\.(ts|js|mjs)$/.test(name) ? [p] : [];
  });
}

const failures = [];
const fail = (file, line, rule) => failures.push(`${relative(root, file)}${line ? `:${line}` : ""}: ${rule}`);

/** Every match of `re` in a file's code, reported with its line. */
function forbid(file, code, re, rule) {
  for (const m of code.matchAll(new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`)))
    fail(file, code.slice(0, m.index).split("\n").length, rule);
}

const src = join(root, "src");
for (const file of sourceFiles(src)) {
  const code = stripComments(readFileSync(file, "utf8"));
  const name = relative(src, file);
  forbid(file, code, /\b(setTimeout|setInterval)\s*\(/, "no timers: a room uses its alarm");
  forbid(file, code, /\bwaitUntil\b/, "no waitUntil: it keeps an object in memory and bills duration");
  forbid(file, code, /\.accept\s*\(\s*\)/, "no ws.accept(): sockets use ctx.acceptWebSocket so they hibernate");
  if (name !== "limits.ts") forbid(file, code, /cf-connecting-ip/i, "the client IP is read only in src/limits.ts");
  if (name !== "store.ts") {
    forbid(file, code, /\bsql\s*\.\s*exec\b/, "every write goes through src/store.ts");
    forbid(file, code, /\bstorage\s*\./, "storage is touched only in src/store.ts");
  }
  if (name === "room.ts") {
    // The room never calls out (Costs decision). Its own `async fetch(` handler is allowed.
    forbid(file, code, /(?<!async\s+)\bfetch\s*\(/, "the room makes no fetch");
    // Any `.get(` but a header read, so an aliased namespace can't slip past.
    forbid(file, code, /(?<!headers)\.\s*(get|getByName)\s*\(/, "the room takes no Durable Object stub");
    forbid(file, code, /\bconnect\s*\(/, "the room opens no socket");
  }
}

const configPath = join(root, "wrangler.jsonc");
const configText = readFileSync(configPath, "utf8");
// Test-only vars (TEST_HOOKS, TEST_LIMITS, TEST_METRICS) come only from `wrangler dev --var`.
for (const [name] of configText.matchAll(/\bTEST_[A-Z_]+/g))
  fail(configPath, 0, `${name} must not appear in the production config`);
let config;
try {
  config = JSON.parse(stripComments(configText).replace(/,(\s*[}\]])/g, "$1"));
} catch (err) {
  fail(configPath, 0, `not JSONC: ${err.message}`);
}
if (config) {
  if (config.compatibility_date !== COMPATIBILITY_DATE)
    fail(configPath, 0, `compatibility_date must be ${COMPATIBILITY_DATE}, is ${config.compatibility_date}`);
  if (config.observability?.enabled !== false) fail(configPath, 0, "observability.enabled must be false");
  if (config.vars?.TURNSTILE !== "on") fail(configPath, 0, 'vars.TURNSTILE must be "on": creates need a Turnstile token');
}

if (failures.length) {
  console.error(`guards: ${failures.length} broken rule(s)\n${failures.map((f) => `  ${f}`).join("\n")}`);
  process.exit(1);
}
console.log("guards: ok");
