#!/bin/bash
# Put an earlier release back live (TO-3). Default: the release before the live one.
#   scripts/rollback.sh <web|api> [release-id]     ids: ls brnr-<app>/releases
# ponytail: "before the live one" means before what dist points at. After API builds that were
# never reloaded, pass the id PM2 actually runs instead.
# web: switches dist (PM2's copy on brnr.) and uploads that same release to the brnr-web Worker
# on chat.brnr., so both hosts serve one build. With this machine down, or for a release built
# before _headers existed (refused below), roll the Worker back on its own (MAINTENANCE.md).
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${1:-}" == web || "${1:-}" == api ]] || { echo "usage: scripts/rollback.sh <web|api> [release-id]" >&2; exit 2; }
if [[ "$1" == web ]]; then
  # A release built before brnr-web/public/_headers existed would put chat.brnr. on the edge with
  # no CSP, HSTS or noindex. Refuse before switching anything.
  id=${2:-$(node -e 'import("./scripts/release.mjs").then((m) => console.log(m.previous("brnr-web") ?? ""))')}
  [[ -n "$id" && -f "brnr-web/releases/$id/_headers" ]] || {
    echo "release '${id}' has no _headers (built before chat.brnr.): roll the Worker back with" >&2
    echo "  (cd brnr-web && npx -y wrangler@4.130.0 rollback -m '<why>')  and PM2's copy with" >&2
    echo "  node scripts/release.mjs web rollback ${id}" >&2
    exit 1
  }
  set -- web "$id"
fi
node scripts/release.mjs "$1" rollback "${2:-}"
if [[ "$1" == api ]]; then
  pm2 startOrReload brnr-api/ecosystem.config.js --only brnr-api --update-env
  for _ in $(seq 1 20); do
    curl -fsS http://127.0.0.1:3000/v1/health && { echo; exit 0; }
    sleep 1
  done
  echo "rolled back, but /v1/health has not answered in 20 s: pm2 logs brnr-api" >&2
  exit 1
else
  npm -w brnr-web run upload
  curl -fsS http://127.0.0.1:4174/ | grep -o '<meta name="brnr-build"[^>]*>'
  curl -fsS https://chat.brnr.ashwinsathian.com/ | grep -o '<meta name="brnr-build"[^>]*>'
fi
