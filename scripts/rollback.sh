#!/bin/bash
# Put an earlier brnr-web release back live (TO-3): switch brnr-web/dist to it, upload it to the
# brnr-web Worker on chat.brnr. and check it (web-live.mjs). Default: the release before the live one.
#   scripts/rollback.sh web [release-id] [--dry-run]     ids: ls brnr-web/releases
# Refuses any release older than the cutover to brnr-worker (cf-backend S8): its client calls a
# backend that no longer exists. The backend rolls back on its own (MAINTENANCE.md).
# --dry-run prints what it would do and changes nothing. BRNR_WEB_DIR points a dry run at another
# package directory (scripts/rollback.test.mjs).
set -euo pipefail
cd "$(dirname "$0")/.."
CUTOVER=20261206T000127-949fbea # the first release on the new stack; ids sort by their timestamp

dry=""
args=()
for a in "$@"; do
  if [[ "$a" == --dry-run ]]; then dry=1; else args+=("$a"); fi
done
set -- ${args[@]+"${args[@]}"}
[[ "${1:-}" == web && $# -le 2 ]] || { echo "usage: scripts/rollback.sh web [release-id] [--dry-run]" >&2; exit 2; }
[[ -z "${BRNR_WEB_DIR:-}" || -n "$dry" ]] || { echo "BRNR_WEB_DIR is for --dry-run only" >&2; exit 2; }
pkg=${BRNR_WEB_DIR:-brnr-web}

id=${2:-$(node -e 'import("./scripts/release.mjs").then((m) => console.log(m.previous(process.argv[1]) ?? ""))' "$pkg")}
[[ "$id" =~ ^[0-9]{8}T[0-9]{6}-[A-Za-z0-9_-]+$ && -d "$pkg/releases/$id" ]] ||
  { echo "no release '${id}' in $pkg/releases" >&2; exit 1; }
if [[ "${id%%-*}" < "${CUTOVER%%-*}" ]]; then
  echo "release '$id' is older than the cutover ($CUTOVER): its client needs the deleted backend." >&2
  echo "Fix forward, or pick a release from $CUTOVER on." >&2
  exit 1
fi

if [[ -n "$dry" ]]; then
  echo "dry run: would switch $pkg/dist to $id, upload it and run scripts/web-live.mjs"
  exit 0
fi
node scripts/release.mjs web rollback "$id"
npm -w brnr-web run upload
node scripts/web-live.mjs
