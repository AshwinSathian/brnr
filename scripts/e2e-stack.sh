#!/bin/bash
# The local e2e stack (DEVELOPMENT.md "Live dist"): the test API on 127.0.0.1:3200 (Redis db 15,
# user brnr-test, prefix brnr-e2e:) and the web build against it on 127.0.0.1:4175. Never prod.
#
#   bash scripts/e2e-stack.sh start       build both into dist-e2e, start both
#   bash scripts/e2e-stack.sh stop        stop both
#   bash scripts/e2e-stack.sh api-stop    stop the API only (chaos tests)
#   bash scripts/e2e-stack.sh api-start   start the API again, same secrets, no rebuild
#
# The API's throwaway secrets live in brnr-api/.e2e/secrets.env (mode 600, gitignored) so a
# restart keeps issued tokens valid, as a production restart does.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STATE="$ROOT/brnr-api/.e2e"
API_PORT=3200
WEB_PORT=4175
mkdir -p "$STATE"
chmod 700 "$STATE"

health() { curl -sf "http://127.0.0.1:$API_PORT/v1/health" >/dev/null 2>&1; }

secrets() {
  if [ ! -f "$STATE/secrets.env" ]; then
    (umask 077
     R() { node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"; }
     printf 'JWT_ACCESS_SECRET=%s\nJWT_REFRESH_SECRET=%s\nREPORT_BUNDLE_ENCRYPTION_KEY=%s\n' "$(R)" "$(R)" "$(R)" > "$STATE/secrets.env")
  fi
}

stop_pid() {
  local f="$STATE/$1.pid"
  if [ -f "$f" ]; then
    kill "$(cat "$f")" 2>/dev/null || true
    rm -f "$f"
  fi
  # A stack started by hand: stop only our own processes on the port.
  for pid in $(lsof -ti "tcp:$2" -sTCP:LISTEN 2>/dev/null || true); do
    if ps -o command= -p "$pid" | grep -qE "dist-e2e|web-wrangler"; then kill "$pid" 2>/dev/null || true; fi
  done
  # wrangler dev runs under npx with workerd below it: stop the whole set.
  [ "$1" = web ] && { pkill -f "$STATE/web-wrangler.json" 2>/dev/null || true; }
  for _ in $(seq 50); do lsof -ti "tcp:$2" -sTCP:LISTEN >/dev/null 2>&1 || return 0; sleep 0.1; done
}

api_start() {
  secrets
  cd "$ROOT/brnr-api"
  # shellcheck disable=SC1091
  set -a; . "$STATE/secrets.env"; set +a
  PORT=$API_PORT \
  REDIS_URL="redis://brnr-test:$(awk '$2=="brnr-test"{print substr($4,2)}' ~/.brnr/redis/auth.conf)@127.0.0.1:6380/15" \
  REDIS_KEY_PREFIX=brnr-e2e: JWT_ACCESS_TTL_SEC=60 SESSION_GRACE_SEC=5 NODE_ENV=development \
  ALLOWED_ORIGIN="http://127.0.0.1:$WEB_PORT,http://localhost:$WEB_PORT" \
  ALLOWED_WS_ORIGIN="http://127.0.0.1:$WEB_PORT,http://localhost:$WEB_PORT" \
  nohup node dist-e2e/main.js >> "$STATE/api.log" 2>&1 &
  echo $! > "$STATE/api.pid"
  for _ in $(seq 100); do health && return 0; sleep 0.2; done
  echo "test API did not come up; see $STATE/api.log" >&2
  return 1
}

web_start() {
  # Served as production serves it: `wrangler dev` with brnr-web/wrangler.jsonc's asset settings
  # (minus its domain) and the build's _headers, connect-src pointed at the test API.
  sed -i '' "s#connect-src [^;]*#connect-src 'self' http://127.0.0.1:$API_PORT ws://127.0.0.1:$API_PORT#" "$ROOT/brnr-web/dist-e2e/_headers"
  node -e '
    const [src, dir, out] = process.argv.slice(1);
    const w = JSON.parse(require("fs").readFileSync(src, "utf8").replace(/^\s*\/\/.*$/gm, ""));
    delete w.routes;
    w.assets.directory = dir;
    require("fs").writeFileSync(out, JSON.stringify(w));
  ' "$ROOT/brnr-web/wrangler.jsonc" "$ROOT/brnr-web/dist-e2e" "$STATE/web-wrangler.json"
  local inspector
  inspector=$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
  cd "$ROOT"
  WRANGLER_SEND_METRICS=false nohup npx -y wrangler@4.130.0 dev --config "$STATE/web-wrangler.json" \
    --port "$WEB_PORT" --ip 127.0.0.1 --inspector-port "$inspector" --log-level warn >> "$STATE/web.log" 2>&1 &
  echo $! > "$STATE/web.pid"
  for _ in $(seq 600); do curl -sf "http://127.0.0.1:$WEB_PORT/" >/dev/null && return 0; sleep 0.1; done
  echo "web did not come up; see $STATE/web.log" >&2
  return 1
}

build() {
  cd "$ROOT"
  npm run build:contracts >/dev/null
  (cd brnr-api && rm -rf dist-e2e && npx tsc -p tsconfig.build.json --outDir dist-e2e --tsBuildInfoFile dist-e2e/.tsbuildinfo)
  (cd brnr-web && VITE_API_BASE_URL="http://127.0.0.1:$API_PORT" VITE_WS_BASE_URL="http://127.0.0.1:$API_PORT" npx vite build --outDir dist-e2e --emptyOutDir >/dev/null)
}

case "${1:-}" in
  start) stop_pid api $API_PORT; stop_pid web $WEB_PORT; build; api_start; web_start; echo "e2e stack up: web :$WEB_PORT, API :$API_PORT" ;;
  stop) stop_pid api $API_PORT; stop_pid web $WEB_PORT ;;
  api-stop) stop_pid api $API_PORT ;;
  api-start) api_start ;;
  *) echo "usage: e2e-stack.sh start|stop|api-stop|api-start" >&2; exit 2 ;;
esac
