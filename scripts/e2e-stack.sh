#!/bin/bash
# The local e2e stack (DEVELOPMENT.md, "Local test stack"), served the way chat.brnr. serves it:
# one `wrangler dev` on 127.0.0.1:4175 runs brnr-web (the build in dist-e2e, its _headers and its
# script) with brnr-worker behind the service binding. brnr-worker runs its production config
# except ALLOWED_ORIGINS (this origin), SESSION_GRACE_SEC=5 and DAILY_CHAT_CAP=100000; no test
# hooks, so its per-IP limits are on. Never prod.
#
#   bash scripts/e2e-stack.sh start     build dist-e2e, start with an empty persist directory
#   bash scripts/e2e-stack.sh stop      stop it
#   bash scripts/e2e-stack.sh restart   stop and start again, same storage, no rebuild (12-chaos)
#   bash scripts/e2e-stack.sh reset     stop, empty the storage, start (12-chaos: every chat lost)
#   bash scripts/e2e-stack.sh real      start, run the real-stack specs (C11), stop
#
# State lives in brnr-web/.e2e/ (mode 700, gitignored): persist/ (the Durable Objects' SQLite
# files, which 16-e2ee-v3 searches for leaks), the generated configs, the pid and the log.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STATE="$ROOT/brnr-web/.e2e"
PORT="${E2E_PORT:-4175}"
ORIGINS="http://127.0.0.1:$PORT,http://localhost:$PORT"
WRANGLER=wrangler@4.171.0
SPECS=(09-lifecycle 13-z-logic 14-z-ui 15-overhaul 16-e2ee-v3 17-drops)
mkdir -p "$STATE"
chmod 700 "$STATE"

stop() {
  if [ -f "$STATE/stack.pid" ]; then
    kill "$(cat "$STATE/stack.pid")" 2>/dev/null || true
    rm -f "$STATE/stack.pid"
  fi
  # wrangler dev runs under npx with workerd below it: stop the whole set.
  pkill -f "$STATE/web.json" 2>/dev/null || true
  for _ in $(seq 100); do lsof -ti "tcp:$PORT" -sTCP:LISTEN >/dev/null 2>&1 || return 0; sleep 0.1; done
  echo "port $PORT is still taken" >&2
  return 1
}

configs() {
  # Both configs as wrangler.jsonc has them, with absolute paths; `--var` reaches only the first
  # Worker, so brnr-worker's overrides are written into its copy.
  node -e '
    const fs = require("fs");
    const [root, state, origins] = process.argv.slice(1);
    const read = (f) => JSON.parse(fs.readFileSync(f, "utf8").replace(/^\s*\/\/.*$/gm, "").replace(/,(\s*[}\]])/g, "$1"));
    const web = read(`${root}/brnr-web/wrangler.jsonc`);
    delete web.routes;
    if (web.main) web.main = `${root}/brnr-web/${web.main}`;
    web.assets.directory = `${root}/brnr-web/dist-e2e`;
    fs.writeFileSync(`${state}/web.json`, JSON.stringify(web));
    const api = read(`${root}/brnr-worker/wrangler.jsonc`);
    api.main = `${root}/brnr-worker/${api.main}`;
    // Without this, wrangler dev rewrites Origin to the route host (brnr-api.), so the room
    // Origin check refused every socket on the stack.
    delete api.routes;
    Object.assign(api.vars, { ALLOWED_ORIGINS: origins, SESSION_GRACE_SEC: "5", DAILY_CHAT_CAP: "100000", TURNSTILE: "off" });
    fs.writeFileSync(`${state}/worker.json`, JSON.stringify(api));
  ' "$ROOT" "$STATE" "$ORIGINS"
}

run() {
  configs
  cd "$ROOT"
  WRANGLER_SEND_METRICS=false nohup npx -y "$WRANGLER" dev --local -c "$STATE/web.json" -c "$STATE/worker.json" \
    --persist-to "$STATE/persist" --port "$PORT" --ip 127.0.0.1 --inspector-port 0 \
    --show-interactive-dev-session=false --log-level warn >> "$STATE/stack.log" 2>&1 &
  echo $! > "$STATE/stack.pid"
  for _ in $(seq 1200); do curl -sf "http://127.0.0.1:$PORT/" >/dev/null && return 0; sleep 0.1; done
  echo "the stack did not come up; see $STATE/stack.log" >&2
  return 1
}

build() {
  cd "$ROOT"
  npm run build:contracts >/dev/null
  (cd brnr-web && npx vite build --outDir dist-e2e --emptyOutDir >/dev/null)
}

start() {
  stop
  rm -rf "$STATE/persist"
  build
  run
  echo "e2e stack up: http://127.0.0.1:$PORT"
}

real() {
  # Two workers split the five files (each has its own client IP range, so per-IP limits don't
  # mix) to stay under C11's 600 s; one worker took 9.9 min.
  trap stop EXIT
  # C18 first: the binding, the IP, the Origin check and assets. Nothing else ran it, and the
  # stack refused every socket with no check failing (adversarial review, 2026-12-06). It starts
  # and stops its own stack, so it runs before ours: after, it left Playwright a closed port.
  (cd "$ROOT" && node --test scripts/web-edge.test.mjs)
  start
  cd "$ROOT/brnr-web"
  E2E_LOCAL_STACK=1 E2E_BASE_URL="http://127.0.0.1:$PORT" npx playwright test "${SPECS[@]/#/tests/e2e/}" --project=chromium --reporter=line --workers=2
}

case "${1:-}" in
  start) start ;;
  stop) stop ;;
  restart) stop; run ;;
  reset) stop; rm -rf "$STATE/persist"; run ;;
  real) real ;;
  *) echo "usage: e2e-stack.sh start|stop|restart|reset|real" >&2; exit 2 ;;
esac
