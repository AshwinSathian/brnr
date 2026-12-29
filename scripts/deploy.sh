#!/bin/bash
# Checks, builds and uploads one package, checks what is live, and goes back if that is wrong.
#   npm -w brnr-web|brnr-worker|brnr-site run deploy
# It ships origin/main from a clean main: dependencies fresh from the lockfile, then check:all, the
# gate of CI and of the pre-push hook. The live check compares production with this build
# (web-live.mjs, site-live.mjs) or speaks to it (worker-smoke.mjs). If it keeps failing, the
# deployment just before this one gets the traffic back and the exit code is 1. That happens only
# while the live version carries the message of this run, which is unique: when somebody else has
# deployed meanwhile, it says what is live and leaves it.
# brnr-worker goes back only when neither the Durable Object migrations nor the stored format
# (src/store.ts) changed since the version before: older code could misread the chats that the new
# version stored. Then it stops and says so. The message starts with the commit, which is how the
# next deploy knows what that version was built from.
set -euo pipefail
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
cd "$(dirname "$0")/.."

app=${1:-}
case "$app" in
  web) url=https://chat.brnr.ashwinsathian.com; live() { node scripts/web-live.mjs && node scripts/worker-smoke.mjs --target prod --only-new; } ;;
  worker) url=https://brnr-api.ashwinsathian.com/v1/health; live() { node scripts/worker-smoke.mjs --target prod --only-new; } ;;
  site) url=https://brnr.ashwinsathian.com; live() { node scripts/site-live.mjs; } ;;
  *) echo "usage: scripts/deploy.sh web|worker|site" >&2; exit 2 ;;
esac
[[ $# -eq 1 ]] || { echo "usage: scripts/deploy.sh web|worker|site" >&2; exit 2; }
pkg=brnr-$app
stop() { echo "[deploy] $*" >&2; exit 1; }
wrangler() { (cd "$pkg" && npx -y wrangler@4.171.0 "$@"); }

# The two newest deployments, newest first, each as `<version id>@<percent>`, joined with commas.
history() {
  # shellcheck disable=SC2016 # It is JavaScript.
  wrangler deployments list --json | node -e '
    const all = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    all.sort((a, b) => Date.parse(b.created_on) - Date.parse(a.created_on));
    for (const d of all.slice(0, 2)) console.log(d.versions.map((v) => `${v.version_id}@${v.percentage}`).join(","));'
}
message_of() {
  wrangler versions view "$1" --json | node -e '
    const v = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    console.log(v.annotations?.["workers/message"] ?? "");'
}
# Reads what is live. True when all the traffic goes to the version that this run uploaded.
ours() {
  local all
  all=$(history) || { live_now="unknown (wrangler deployments list failed)"; return 1; }
  live_now=$(sed -n 1p <<<"$all")
  before=$(sed -n 2p <<<"$all")
  [[ "$live_now" =~ ^[0-9a-f-]{36}@100$ && "$(message_of "${live_now%@*}")" == "$message" ]]
}

on_main() {
  [[ -z "$(git status --porcelain)" && "$(git rev-parse --abbrev-ref HEAD)" == main && "$(git rev-parse HEAD)" == "$1" ]]
}

git fetch -q origin main
sha=$(git rev-parse FETCH_HEAD)
on_main "$sha" || stop "needs a clean main at origin/main: git switch main && git pull --ff-only"

[[ -n "$(history)" ]] || stop "wrangler names no deployment of $pkg: log in with npx wrangler login"
message="$sha run $(date +%s)-$$"

npm ci --ignore-scripts
npx playwright install chromium # as CI does; check:all fails without it
npm run check:all
on_main "$sha" || stop "the checkout changed during the checks, so nothing was uploaded"
# Any answer will do. Without one the live check would fail for the network's sake.
curl -sS -o /dev/null --max-time 20 --retry 2 "$url" || stop "$url can't be reached from here, so nothing was uploaded"

old=""
case "$app" in
  web)
    old=$(basename "$(readlink brnr-web/dist || true)")
    npm -w brnr-web run build
    ;;
  site) (cd brnr-site && node build.mjs && node ../scripts/site-gates.mjs) ;;
esac

# Leaves brnr-web/dist on the release that is live, because the next upload would send it.
dist_back() {
  [[ -z "$old" ]] || node scripts/release.mjs web rollback "$old" || echo "[deploy] brnr-web/dist still points at the failed release" >&2
}

uploaded=yes
wrangler deploy --message "$message" || uploaded=""
for try in 1 2 3 4 5; do
  [[ -n "$uploaded" ]] || break
  sleep "${BRNR_SETTLE:-20}"
  if ours && live; then
    echo "[deploy] $pkg is live from $sha"
    exit 0
  fi
  echo "[deploy] live check $try of 5 failed" >&2
done

if ! ours; then
  dist_back
  stop "${uploaded:+uploaded, but }the live version is not this run's: $live_now. Nothing was rolled back; look at it with wrangler deployments list${uploaded:-, or run this again if only the upload failed}"
fi
[[ "$before" =~ ^[0-9a-f-]{36}@100$ ]] || stop "the new $pkg is live and fails its check, and there is no single version before it to go back to: ${before:-none}"
before=${before%@*}

if [[ "$app" == worker ]]; then
  why=""
  was=$(message_of "$before")
  was=$([[ "$was" =~ ^[0-9a-f]{40} ]] && echo "${BASH_REMATCH[0]}" || true)
  tags() { git show "$1:brnr-worker/wrangler.jsonc" | grep '"tag"' || true; }
  if [[ -z "$was" ]] || ! git cat-file -e "$was^{commit}" 2>/dev/null; then
    why="the version before doesn't say which commit it was built from"
  elif [[ "$(tags "$was")" != "$(tags "$sha")" ]]; then
    why="this release has a Durable Object migration"
  elif ! git diff --quiet "$was" "$sha" -- brnr-worker/src/store.ts; then
    why="src/store.ts, the stored format, changed since ${was:0:12}"
  fi
  [[ -z "$why" ]] || stop "the new $pkg is live and fails its check. Not rolled back: $why. Fix forward, or read MAINTENANCE.md (Deploying) before rolling back to $before"
fi

echo "[deploy] going back to $before" >&2
wrangler rollback "$before" --message "back from $sha: its live check failed" -y || true
dist_back
[[ "$(history | sed -n 1p)" == "$before@100" ]] || stop "the rollback to $before did not work either: look at wrangler deployments list"
stop "$before is live again; $sha failed its live check"
