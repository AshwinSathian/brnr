#!/usr/bin/env node
// C9 (docs/plans/cf-backend/PLAN.md, S3): each mutation below breaks one rule the plan depends on.
// It is applied to a fresh copy of brnr-worker, and the check that guards the rule must then fail.
// The same checks are first run on an unmutated copy and must pass, so a failure means the
// mutation was caught, not that the copy is broken. Exits 1 naming every mutation that survived.
//
// Copies live under the repo's node_modules/.cache (ignored by git), so packages resolve as they
// do for brnr-worker itself.
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const WORKSPACE = fileURLToPath(new URL("..", import.meta.url));
const CACHE = join(WORKSPACE, "..", "node_modules", ".cache", "brnr-mutants");

/** Each: what it breaks, its edits ([file, exact text, replacement]), and the test that must fail. */
const MUTATIONS = [
  {
    name: "skip the secret-hash compare",
    edits: [["src/room.ts", 'if (mine.state !== "active" || mine.secret_hash !== secretHash)', 'if (mine.state !== "active")']],
    check: ["s1-chat.test.mjs", "NOT_SEATED: a rejoin with no seat, and a wrong seat secret"],
  },
  {
    name: "allow a third seat",
    edits: [["src/room.ts", 'if (seats.length >= 2) return reply({ ok: false, code: "CHAT_FULL" });', ""]],
    check: ["s1-chat.test.mjs", "CHAT_FULL for a third device"],
  },
  {
    name: "skip the expiry filter",
    edits: [["src/store.ts", "WHERE expires_at > ? ORDER BY seq", "WHERE ? IS NOT NULL ORDER BY seq"]],
    check: ["s3-security.test.mjs", "sync never hands out a message past its expiresAt"],
  },
  {
    name: "skip the Origin check",
    edits: [["src/index.ts", 'if (!allowedOrigins(env).includes(request.headers.get("origin") ?? "")) return new Response(null, { status: 403 });', ""]],
    check: ["s3-security.test.mjs", "a wrong or missing Origin is 403"],
  },
  {
    name: "keep ad.conversationId",
    edits: [["src/e2ee.ts", "return lib().canonicalJson({ ...m, ad });", "return lib().canonicalJson({ ...m, ad: m.ad });"]],
    check: ["leak.test.mjs", "no planted secret reaches"],
  },
  {
    name: "write the IP",
    edits: [
      ["src/index.ts", "      chatTtl: b.chatTtl,\n", "      chatTtl: b.chatTtl,\n      ip: ipKey(request),\n"],
      ["src/room.ts", "      ttlOption: ttl,\n", "      ttlOption: `${ttl} ${String(body.ip)}`,\n"],
    ],
    check: ["leak.test.mjs", "no planted secret reaches"],
  },
  {
    name: "create the schema on lookup",
    edits: [["src/store.ts", "    if (!this.hasSchema()) return null;\n", "    if (!this.hasSchema()) {\n      this.write(SCHEMA_V1);\n      return null;\n    }\n"]],
    check: ["s1-chat.test.mjs", "a lookup of a missing chat writes nothing"],
  },
  {
    name: "frames don't charge the budget",
    edits: [["src/room.ts", "if ((att.f - 1) % FRAMES_PER_UNIT === 0) {", "if (false) {"]],
    check: ["s1-chat.test.mjs", "a refused first frame"],
  },
  {
    // The charge moves after the frame is handled: the frame that can't pay is relayed anyway.
    name: "the budget is charged after use",
    edits: [
      [
        "src/room.ts",
        "    if ((att.f - 1) % FRAMES_PER_UNIT === 0) {\n      if (att.seat) {\n        if (!(await this.pay(1))) return;\n      } else if (!this.admit(1)) return this.overBudget(ws);\n    }\n",
        "",
      ],
      [
        "src/room.ts",
        'return this.meter("ws", () => this.onMessage(ws, message));',
        'return this.meter("ws", async () => {\n      await this.onMessage(ws, message);\n      const a = this.attachment(ws);\n      if ((a.f - 1) % FRAMES_PER_UNIT === 0 && this.store.chat()?.state === "open") {\n        if (a.seat) await this.pay(1);\n        else this.admit(1);\n      }\n    });',
      ],
    ],
    check: ["s3-budget.test.mjs", "case 2: a flood past the budget"],
  },
  {
    name: "a frame refused at the door (binary, oversized) goes unbilled",
    edits: [
      ["src/room.ts", '    if (typeof message !== "string") return this.cut(ws, RoomCloseCode.Policy, "text frames only");\n    if (message.length > MAX_FRAME_CHARS) return this.cut(ws, 1009, "frame too large");\n', ""],
      [
        "src/room.ts",
        "    if ((att.f - 1) % FRAMES_PER_UNIT === 0) {",
        '    if (typeof message !== "string") return this.cut(ws, RoomCloseCode.Policy, "text frames only");\n    if (message.length > MAX_FRAME_CHARS) return this.cut(ws, 1009, "frame too large");\n    if ((att.f - 1) % FRAMES_PER_UNIT === 0) {',
      ],
    ],
    check: ["s1-chat.test.mjs", "a refused first frame"],
  },
  {
    // S3 review: a client may ignore the room's close; the room must stop serving it.
    // Both guards go: the frame guard in onMessage and hello's re-check after its awaits.
    name: "serve a socket the room closed",
    edits: [
      ["src/room.ts", "never served again (S3 review).\n    if (!this.live(ws)) return;\n", "never served again (S3 review).\n"],
      ["src/room.ts", "(evicted it, or ended the chat).\n    if (!this.live(ws)) return;\n", "(evicted it, or ended the chat).\n"],
    ],
    check: ["s3-security.test.mjs", "a ninth socket refused with BUSY"],
  },
];

/** A fresh copy of the workspace, its own node_modules linked, with `edits` applied. */
function copy(id, edits) {
  const dir = join(CACHE, id);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const name of ["src", "test", "scripts", "package.json", "tsconfig.json", "wrangler.jsonc", "worker-configuration.d.ts"])
    cpSync(join(WORKSPACE, name), join(dir, name), { recursive: true });
  symlinkSync(join(WORKSPACE, "node_modules"), join(dir, "node_modules"));
  for (const [file, from, to] of edits) {
    const path = join(dir, file);
    const text = readFileSync(path, "utf8");
    // A mutation that no longer matches the source would pass for the wrong reason.
    if (text.split(from).length !== 2) throw new Error(`mutation text not found exactly once in ${file}: ${from}`);
    writeFileSync(path, text.replace(from, () => to));
  }
  return dir;
}

/** Runs one test file in `dir`, only the tests matching `patterns`; true when they all pass. */
function passes(dir, file, patterns) {
  const args = ["--test", "--test-timeout=120000", ...patterns.flatMap((p) => ["--test-name-pattern", escape(p)]), join(dir, "test", file)];
  const r = spawnSync(process.execPath, args, { cwd: dir, encoding: "utf8", timeout: 300_000 });
  if (r.error) throw r.error;
  const out = r.stdout + r.stderr;
  return { ok: r.status === 0 && /^ℹ pass [1-9]/m.test(r.stdout), out };
}

/**
 * Why a mutant's run failed: its first assertion or error line. A mutant whose Worker didn't start,
 * or whose file didn't load, broke the build rather than the rule, so it counts as a fault here.
 */
function deciding(out) {
  if (/wrangler dev (exited|did not start)|SyntaxError|ERR_MODULE_NOT_FOUND/.test(out)) return null;
  const line = out.split("\n").find((l) => /AssertionError|Error:|actual:|timed out/.test(l));
  return (line ?? "failed").trim().slice(0, 140);
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

let failed = false;
try {
  // The baseline: every targeted test passes on an unmutated copy.
  const base = copy("baseline", []);
  const byFile = Map.groupBy(MUTATIONS, (m) => m.check[0]);
  for (const [file, ms] of byFile) {
    const r = passes(base, file, ms.map((m) => m.check[1]));
    if (!r.ok) {
      console.error(`baseline: ${file} fails without any mutation\n${r.out.slice(-2000)}`);
      process.exit(1);
    }
  }
  for (const [i, m] of MUTATIONS.entries()) {
    const dir = copy(`m${i}`, m.edits);
    const r = passes(dir, m.check[0], [m.check[1]]);
    const why = r.ok ? "" : deciding(r.out);
    if (why === null) {
      console.error(`BROKEN    ${m.name}: the mutant didn't build or start\n${r.out.slice(-1500)}`);
      failed = true;
      continue;
    }
    console.log(`${r.ok ? "SURVIVED" : "killed  "}  ${m.name}  (${m.check[0]}: ${m.check[1]})${why ? `\n          ${why}` : ""}`);
    if (r.ok) failed = true;
  }
} finally {
  rmSync(CACHE, { recursive: true, force: true });
}
if (failed) {
  console.error("mutate: a mutation survived; its check doesn't guard the rule");
  process.exit(1);
}
console.log("mutate: every mutation was caught");
