#!/bin/bash
# Daily rotation for BRNR's own logs (~/.brnr/logs: PM2 apps and cloudflared).
# Keeps at most one gzipped copy per log, so no line is older than ~48 h
# (the Privacy page promise). Run by the com.brnr.logrotate LaunchAgent that
# scripts/server-setup.sh installs. BRNR-only on purpose: pm2-logrotate is
# global to the PM2 daemon and would also rotate other projects' logs.
#
# Truncating in place is safe: PM2 and launchd open these files O_APPEND.
# Lines written between the copy and the truncate are lost; acceptable.
set -euo pipefail
LOG_DIR="${BRNR_LOG_DIR:-$HOME/.brnr/logs}"
shopt -s nullglob

for f in "$LOG_DIR"/*.log; do
  if [[ -s "$f" ]]; then
    gzip -c "$f" > "$f.1.gz.tmp"
    mv "$f.1.gz.tmp" "$f.1.gz"
    : > "$f"
  else
    rm -f "$f.1.gz"
  fi
done

# Backstop: copies of logs that no longer exist.
find "$LOG_DIR" -maxdepth 1 -name '*.1.gz' -mmin +2880 -delete
