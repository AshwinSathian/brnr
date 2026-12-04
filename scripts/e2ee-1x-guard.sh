#!/usr/bin/env bash
# Fails (exit 1) when a brnr-e2ee 1.x name appears in a tracked file. Web, api and contracts are
# on brnr-e2ee 2.0 (protocol 3); nothing from 1.x may come back.
#
# Skipped: changelogs, plans and reviews (historical records), brnr-mobile (still on 1.1.0 until
# its own migration) and this script. A deliberate test input is allowed by exact file and
# pattern in ALLOW, never by pattern alone.
#
# Every run starts with a self-test; `--self-test` runs only that.
set -euo pipefail

PATTERN='getSpk|getOtp|OneTimePrekey|handshakeDigest|RecoveryTracker|session-refresh|brnr-e2ee-v2|signPk|maintainSession|PublishedDeviceBundle|MessageV2|DeviceBundleV2|ReportDisclosureV1|E2EE_SPK_UNKNOWN|SPEC §19\.|prekey_bundle_request|prekey_bundle_response|PrekeyBundleRequest|PrekeyBundleResponse|e2eeDeviceBundle'

SKIP=(':!*CHANGELOG*' ':!docs/plans/' ':!docs/reviews/' ':!PLAN-web-*.md' ':!brnr-mobile/' ':!scripts/e2ee-1x-guard.sh')

ALLOW=(
  # The launch sweep must delete 1.x databases by name.
  'brnr-web/src/crypto/e2ee/adapter.test.ts:brnr-e2ee-v2'
  # A 1.x field the server must refuse as an extra.
  'brnr-api/src/chat/dto.spec.ts:signPk'
  'brnr-api/src/chat/chat.gateway.spec.ts:signPk'
  'brnr-api/src/chat/seats.repo.spec.ts:signPk'
  # 1.x hello fields and socket bundle events the server must refuse or no longer handle.
  'brnr-api/src/chat/dto.spec.ts:e2eeDeviceBundle'
  'brnr-api/src/chat/chat.gateway.spec.ts:e2eeDeviceBundle'
  'brnr-api/src/chat/chat.gateway.spec.ts:prekey_bundle_request'
)

# Prints file:line:match for each hit not in ALLOW, in the git repository at $1.
scan() {
  local hit file rest match
  { git -C "$1" grep -nIoE "$PATTERN" -- . "${SKIP[@]}" || true; } | while IFS= read -r hit; do
    file=${hit%%:*}
    rest=${hit#*:}
    match=${rest#*:}
    [[ " ${ALLOW[*]} " == *" $file:$match "* ]] || printf '%s\n' "$hit"
  done
}

# Runs in a subshell without the variables that point git at a repository (GIT_DIR, GIT_INDEX_FILE,
# GIT_WORK_TREE...). Hooks export them, and inherited, `git init` and `git add` below wrote to the
# pushing repository: its index, and core.bare in a worktree's shared config.
self_test() (
  # shellcheck disable=SC2046
  unset $(git rev-parse --local-env-vars)
  local dir out
  dir=$(mktemp -d)
  trap 'rm -rf "$dir"' EXIT
  git -C "$dir" init -q
  mkdir -p "$dir/brnr-web/src/crypto/e2ee" "$dir/brnr-mobile"
  printf 'const name = "brnr-e2ee-v2";\n' > "$dir/brnr-web/src/crypto/e2ee/adapter.test.ts"
  printf 'store.getOtp(1);\n' > "$dir/brnr-mobile/store.ts"
  printf 'ok\n' > "$dir/clean.ts"
  git -C "$dir" add -A
  out=$(scan "$dir")
  [[ -z "$out" ]] || { echo "e2ee-1x-guard self-test: allowed or skipped input reported: $out" >&2; return 1; }
  # The allowed pattern in any other file, and a planted 1.x name, must both be caught.
  printf 'x.brnr-e2ee-v2\n' > "$dir/clean.ts"
  printf 'maintainSession();\n' > "$dir/planted.ts"
  git -C "$dir" add -A
  out=$(scan "$dir")
  [[ "$out" == *"clean.ts:1:brnr-e2ee-v2"* && "$out" == *"planted.ts:1:maintainSession"* ]] ||
    { echo "e2ee-1x-guard self-test: planted names not caught: ${out:-nothing}" >&2; return 1; }
)

self_test
[[ "${1:-}" == "--self-test" ]] && { echo "e2ee-1x-guard self-test: ok"; exit 0; }

hits=$(scan "$(git rev-parse --show-toplevel)")
if [[ -n "$hits" ]]; then
  echo "brnr-e2ee 1.x names found (protocol 3 has none of these):" >&2
  printf '%s\n' "$hits" >&2
  exit 1
fi
echo "e2ee-1x-guard: no 1.x names"
