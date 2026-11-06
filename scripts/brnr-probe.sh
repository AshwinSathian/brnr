#!/bin/bash
# One outside-in health probe of BRNR (TO-10). The PM2 watchdog runs it every minute.
# After 3 failed probes in a row it posts one macOS notification naming what is down, and one more
# when everything answers again. It only alerts: the watchdog and PM2 do the restarting.
# Probes the public URLs, so a dead tunnel or Redis (health answers 503) counts as down too.
# ponytail: alerts reach only this Mac's screen; add an off-machine monitor if nobody watches it.
set -uo pipefail
STATE="${BRNR_PROBE_STATE:-$HOME/.brnr/probe.state}"
URLS="${BRNR_PROBE_URLS:-https://brnr-api.ashwinsathian.com/v1/health https://brnr.ashwinsathian.com/}"
THRESHOLD=3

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
