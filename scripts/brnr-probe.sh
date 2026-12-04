#!/bin/bash
# One outside-in health probe of BRNR (TO-10). The PM2 watchdog runs it every minute.
# After 3 failed probes in a row it posts one macOS notification naming what is down, and one more
# when everything answers again. It only alerts: the watchdog and PM2 do the restarting.
# Probes the public URLs, so a dead tunnel or Redis (health answers 503) counts as down too.
# On demand, it also runs the two-browser production smoke (scripts/smoke-prod.mjs):
# `touch ~/.brnr/smoke.request`; the next probe runs it once, writes ~/.brnr/smoke.last and
# notifies only if it fails.
# ponytail: alerts reach only this Mac's screen; add an off-machine monitor if nobody watches it.
set -uo pipefail
STATE="${BRNR_PROBE_STATE:-$HOME/.brnr/probe.state}"
URLS="${BRNR_PROBE_URLS:-https://brnr-api.ashwinsathian.com/v1/health https://chat.brnr.ashwinsathian.com/}"
THRESHOLD=3
SMOKE_REQUEST="${BRNR_SMOKE_REQUEST:-$HOME/.brnr/smoke.request}"
SMOKE_LAST="${BRNR_SMOKE_LAST:-$HOME/.brnr/smoke.last}"
SMOKE_CMD="${BRNR_SMOKE_CMD:-node ${BRNR_REPO:-$HOME/Documents/Personal/brnr}/scripts/smoke-prod.mjs}"

notify() { osascript -e "display notification \"$1\" with title \"BRNR\"" >/dev/null 2>&1 || true; }

failed=""
for url in $URLS; do
  curl -fsS -o /dev/null --max-time 10 "$url" 2>/dev/null || failed="$failed $url"
done

count=$(cat "$STATE" 2>/dev/null || echo 0)
[[ "$count" =~ ^[0-9]+$ ]] || count=0
if [[ -z "$failed" ]]; then
  ((count >= THRESHOLD)) && { notify "BRNR is back up"; echo "[probe] recovered after $count failed probes"; }
  count=0
else
  count=$((count + 1))
  echo "[probe] failed ($count):$failed"
  ((count == THRESHOLD)) && notify "BRNR is down:$failed"
fi
echo "$count" > "$STATE"

if [[ -f "$SMOKE_REQUEST" ]]; then
  rm -f "$SMOKE_REQUEST"
  # In the background: the smoke takes longer than the watchdog's 30 s cap on a probe, and a
  # forked child doesn't inherit that alarm.
  (
    out=$($SMOKE_CMD 2>&1); ok=$?
    printf '%s %s\n' "$(date -u +%FT%TZ)" "$out" > "$SMOKE_LAST"
    ((ok == 0)) || notify "BRNR smoke test failed: see $SMOKE_LAST"
  ) </dev/null >/dev/null 2>&1 &
  echo "[probe] smoke started"
fi
