#!/bin/bash
# Installs BRNR's own Redis (127.0.0.1:6380, no persistence) as the com.brnr.redis LaunchAgent.
# Idempotent: keeps existing passwords, and restarts Redis only when the conf, users or plist
# changed (a restart drops every chat: nothing is persisted).
#   bash infra/redis/install.sh
# Files go to ~/.brnr/redis/ because launchd agents can't reliably read ~/Documents.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BRNR_HOME="$HOME/.brnr"
DIR="$BRNR_HOME/redis"
PLIST="$HOME/Library/LaunchAgents/com.brnr.redis.plist"
DOMAIN="gui/$(id -u)"
REDIS_SERVER="$(command -v redis-server)" || { echo "redis-server not found (brew install redis)" >&2; exit 1; }
mkdir -p "$DIR" "$BRNR_HOME/logs"

# Users (brnr-redis.conf explains the rules). Passwords are kept; rules are rewritten each run.
pass_of() { awk -v u="$1" '$1=="user" && $2==u {print substr($4,2)}' "$DIR/auth.conf" 2>/dev/null || true; }
API_PASS="$(pass_of default)"; API_PASS="${API_PASS:-$(openssl rand -hex 32)}"
TEST_PASS="$(pass_of brnr-test)"; TEST_PASS="${TEST_PASS:-$(openssl rand -hex 32)}"
(umask 077; cat > "$DIR/auth.conf.next" <<AUTH
user default on >$API_PASS ~* &* +@all -@dangerous +info
user brnr-test on >$TEST_PASS ~brnr-jest:* ~brnr-e2e:* &* +@all -@dangerous +info
AUTH
)
sed -e "s|__REDIS_SERVER__|$REDIS_SERVER|g" -e "s|__BRNR_HOME__|$BRNR_HOME|g" \
  "$HERE/com.brnr.redis.plist" > "$DIR/plist.next"
export REDISCLI_AUTH="$API_PASS"

if cmp -s "$HERE/brnr-redis.conf" "$DIR/brnr-redis.conf" \
   && cmp -s "$DIR/auth.conf.next" "$DIR/auth.conf" \
   && cmp -s "$DIR/plist.next" "$PLIST" \
   && launchctl print "$DOMAIN/com.brnr.redis" >/dev/null 2>&1 \
   && [[ "$(redis-cli -p 6380 ping 2>/dev/null)" == PONG ]]; then
  rm -f "$DIR/auth.conf.next" "$DIR/plist.next"
  echo "com.brnr.redis: unchanged and answering; not restarted"
  exit 0
fi

cp "$HERE/brnr-redis.conf" "$DIR/brnr-redis.conf"
mv "$DIR/auth.conf.next" "$DIR/auth.conf"
mv "$DIR/plist.next" "$PLIST"
chmod 644 "$PLIST"

launchctl bootout "$DOMAIN/com.brnr.redis" 2>/dev/null || true
# A copy started by hand (not by launchd) would hold the port. The ACL denies SHUTDOWN;
# SIGTERM stops it without saving (nothing is configured to save).
pkill -TERM -f 'redis-server 127.0.0.1:6380' 2>/dev/null || true
sleep 2
launchctl bootstrap "$DOMAIN" "$PLIST" || { sleep 3; launchctl bootstrap "$DOMAIN" "$PLIST"; }

for _ in 1 2 3 4 5 6 7 8 9 10; do
  if [[ "$(redis-cli -p 6380 ping 2>/dev/null)" == PONG ]]; then
    echo "com.brnr.redis: PONG on 127.0.0.1:6380 (auth required)"
    exit 0
  fi
  sleep 1
done
echo "com.brnr.redis did not answer; see $BRNR_HOME/logs/redis.log" >&2
exit 1
