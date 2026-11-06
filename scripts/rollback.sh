#!/bin/bash
# Put an earlier release back live (TO-3). Default: the release before the live one.
#   scripts/rollback.sh <web|api> [release-id]     ids: ls brnr-<app>/releases
# ponytail: "before the live one" means before what dist points at. After API builds that were
# never reloaded, pass the id PM2 actually runs instead.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "${1:-}" == web || "${1:-}" == api ]] || { echo "usage: scripts/rollback.sh <web|api> [release-id]" >&2; exit 2; }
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
  curl -fsS http://127.0.0.1:4174/ | grep -o '<meta name="brnr-build"[^>]*>'
fi
