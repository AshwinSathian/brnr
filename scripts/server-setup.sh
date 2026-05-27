#!/usr/bin/env bash
# =============================================================================
# scripts/server-setup.sh — BRNR backend setup for macOS
# =============================================================================
#
# Idempotent: safe to re-run on an existing machine. Each step checks whether
# the component is already installed/configured before touching anything.
#
# What this script does:
#   1.  Preflight — macOS version, architecture, required env
#   2.  Homebrew — install if absent
#   3.  NVM + Node.js v20 — install if absent, pin to .nvmrc version
#   4.  PM2 — install globally if absent
#   5.  Redis — install via Homebrew, enable as a login service
#   6.  npm workspace dependencies — npm ci from repo root
#   7.  .env file — copy from .env.example; generate secrets; prompt for missing
#   8.  Build — contracts + NestJS (brnr-api)
#   9.  ~/.brnr scaffold — log dir, watchdog, deploy, status scripts
#   10. PM2 — register brnr-api, save dump
#   11. LaunchAgent: com.brnr.pm2 — watchdog with KeepAlive: true
#   12. Git pre-push hook — smart build+restart, skips mobile-only pushes
#   13. Smoke test — PM2 list, local health check
#   14. Summary
#
# Usage:
#   bash scripts/server-setup.sh [--skip-cloudflare] [--force-env]
#
#   --skip-cloudflare  Skip cloudflared tunnel setup (set up manually later)
#   --force-env        Overwrite an existing .env file

set -euo pipefail

# ── Colours ───────────────────────────────────────────────────────────────────
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
CYAN='\033[0;36m'; BOLD='\033[1m'; RESET='\033[0m'

info()    { echo -e "${CYAN}[setup]${RESET} $*"; }
success() { echo -e "${GREEN}[setup]${RESET} $*"; }
warn()    { echo -e "${YELLOW}[setup]${RESET} $*"; }
die()     { echo -e "${RED}[setup] FATAL:${RESET} $*" >&2; exit 1; }
hr()      { echo -e "${BOLD}────────────────────────────────────────────────────────────${RESET}"; }
step()    { echo; hr; echo -e "${BOLD}  $*${RESET}"; hr; }

# ── Argument parsing ──────────────────────────────────────────────────────────
SKIP_CLOUDFLARE=false
FORCE_ENV=false
for arg in "$@"; do
  case "$arg" in
    --skip-cloudflare) SKIP_CLOUDFLARE=true ;;
    --force-env)       FORCE_ENV=true ;;
    *) die "Unknown argument: $arg" ;;
  esac
done

# ── Paths ─────────────────────────────────────────────────────────────────────
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
BRNR_API_DIR="$REPO_ROOT/brnr-api"
BRNR_HOME="$HOME/.brnr"
LOG_DIR="$BRNR_HOME/logs"
NODE_VERSION="$(cat "$REPO_ROOT/.nvmrc" | tr -d '[:space:]')"
NVM_DIR="$HOME/.nvm"
# These are resolved after NVM is set up
NODE_BIN=""
PM2=""
NPM=""

# ── Step 1: Preflight ─────────────────────────────────────────────────────────
step "1/13  Preflight"

# macOS only
[[ "$(uname -s)" == "Darwin" ]] || die "This script is macOS-only."

SW_VERSION=$(sw_vers -productVersion)
SW_MAJOR=$(echo "$SW_VERSION" | cut -d. -f1)
[[ "$SW_MAJOR" -ge 13 ]] || warn "macOS $SW_VERSION detected. Script tested on 13+."

info "macOS $SW_VERSION ($(uname -m))"
info "Repo root: $REPO_ROOT"
info "Target Node: v$NODE_VERSION"

# Xcode CLT (needed for git, make, etc.)
if ! xcode-select -p &>/dev/null; then
  info "Installing Xcode Command Line Tools..."
  xcode-select --install
  info "Re-run this script after the installer completes."
  exit 0
fi
success "Xcode CLT present."

# ── Step 2: Homebrew ──────────────────────────────────────────────────────────
step "2/13  Homebrew"

if command -v brew &>/dev/null; then
  success "Homebrew already installed: $(brew --version | head -1)"
else
  info "Installing Homebrew..."
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
  # Apple Silicon path
  [[ -f /opt/homebrew/bin/brew ]] && eval "$(/opt/homebrew/bin/brew shellenv)"
  # Intel path
  [[ -f /usr/local/bin/brew ]]    && eval "$(/usr/local/bin/brew shellenv)"
  success "Homebrew installed."
fi

# Ensure brew is on PATH for the rest of this script
[[ -f /opt/homebrew/bin/brew ]] && eval "$(/opt/homebrew/bin/brew shellenv)" || true
[[ -f /usr/local/bin/brew ]]    && eval "$(/usr/local/bin/brew shellenv)" || true

# ── Step 3: NVM + Node.js ─────────────────────────────────────────────────────
step "3/13  NVM + Node.js v$NODE_VERSION"

if [[ -s "$NVM_DIR/nvm.sh" ]]; then
  success "NVM already installed."
else
  info "Installing NVM..."
  curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
fi

export NVM_DIR="$HOME/.nvm"
# shellcheck source=/dev/null
source "$NVM_DIR/nvm.sh"

if nvm ls "$NODE_VERSION" &>/dev/null; then
  success "Node v$NODE_VERSION already installed via NVM."
else
  info "Installing Node v$NODE_VERSION via NVM..."
  nvm install "$NODE_VERSION"
fi

nvm use "$NODE_VERSION"
nvm alias default "$NODE_VERSION"

NODE_BIN="$NVM_DIR/versions/node/v$NODE_VERSION/bin"
NPM="$NODE_BIN/npm"
NODE="$NODE_BIN/node"
PM2="$NODE_BIN/pm2"

export PATH="$NODE_BIN:$PATH"

success "Using Node $(node --version), npm $(npm --version)"

# ── Step 4: PM2 ───────────────────────────────────────────────────────────────
step "4/13  PM2"

if [[ -x "$PM2" ]]; then
  success "PM2 already installed: $($PM2 --version)"
else
  info "Installing PM2 globally..."
  "$NPM" install -g pm2
  success "PM2 installed: $($PM2 --version)"
fi

# ── Step 5: Redis ─────────────────────────────────────────────────────────────
step "5/13  Redis"

if brew list redis &>/dev/null; then
  success "Redis already installed: $(redis-server --version | awk '{print $3}')"
else
  info "Installing Redis via Homebrew..."
  brew install redis
fi

if brew services list | grep -qE "^redis\s+started"; then
  success "Redis service already running."
else
  info "Starting Redis as a login service..."
  brew services start redis
  success "Redis started."
fi

# Quick connectivity test
if redis-cli ping &>/dev/null; then
  success "Redis responds to PING."
else
  warn "Redis did not respond. Check: brew services list | grep redis"
fi

# ── Step 6: npm workspace dependencies ───────────────────────────────────────
step "6/13  npm workspace install"

cd "$REPO_ROOT"
info "Running npm ci (workspace-aware from repo root)..."
"$NPM" ci
success "Dependencies installed."

# ── Step 7: .env file ─────────────────────────────────────────────────────────
step "7/13  Environment (.env)"

ENV_FILE="$BRNR_API_DIR/.env"
ENV_EXAMPLE="$BRNR_API_DIR/.env.example"

generate_secret() {
  "$NODE" -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))"
}

if [[ -f "$ENV_FILE" ]] && ! $FORCE_ENV; then
  success ".env already exists — skipping. Use --force-env to overwrite."
else
  [[ -f "$ENV_EXAMPLE" ]] || die ".env.example not found at $ENV_EXAMPLE"

  info "Generating .env from .env.example..."

  # Inject freshly-generated JWT secrets
  ACCESS_SECRET=$(generate_secret)
  REFRESH_SECRET=$(generate_secret)

  # Start from example, patch the secrets
  sed \
    -e "s|^JWT_ACCESS_SECRET=.*|JWT_ACCESS_SECRET=$ACCESS_SECRET|" \
    -e "s|^JWT_REFRESH_SECRET=.*|JWT_REFRESH_SECRET=$REFRESH_SECRET|" \
    "$ENV_EXAMPLE" > "$ENV_FILE"

  success ".env written with fresh JWT secrets."
  warn "Review $ENV_FILE and fill in any remaining values (FCM, APNs, etc.) before enabling push."
fi

# Validate required keys are present
for key in JWT_ACCESS_SECRET JWT_REFRESH_SECRET REDIS_URL; do
  if ! grep -q "^${key}=" "$ENV_FILE"; then
    die "Required key $key is missing from $ENV_FILE"
  fi
done
success ".env validation passed."

# ── Step 8: Build ─────────────────────────────────────────────────────────────
step "8/13  Build (contracts + NestJS)"

info "Building @brnr/contracts..."
"$NPM" -w @brnr/contracts run build

info "Building brnr-api..."
"$NPM" -w brnr-api run build

[[ -f "$BRNR_API_DIR/dist/main.js" ]] || die "Build completed but dist/main.js not found."
success "Build complete — dist/main.js ready."

# ── Step 9: ~/.brnr scaffold ──────────────────────────────────────────────────
step "9/13  ~/.brnr scaffold"

mkdir -p "$LOG_DIR"
info "Log directory: $LOG_DIR"

# ── pm2-watchdog.sh ──
WATCHDOG="$BRNR_HOME/pm2-watchdog.sh"
cat > "$WATCHDOG" <<'WATCHDOG_EOF'
#!/bin/bash
# pm2-watchdog.sh — persistent bash daemon that keeps PM2 (and brnr-api) alive.
# This script is supervised by launchd (com.brnr.pm2, KeepAlive: true).
# Being bash, it survives `killall node`. PM2 ping is checked every 10 s;
# if the daemon is gone, pm2 resurrect brings everything back.

NODE_BIN="$HOME/.nvm/versions/node/v__NODE_VERSION__/bin"
PM2="$NODE_BIN/pm2"
ECOSYSTEM="$HOME/Documents/Personal/brnr/brnr-api/ecosystem.config.js"
POLL_INTERVAL=10
PING_TIMEOUT_SEC=5

export PATH="$NODE_BIN:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && source "$NVM_DIR/nvm.sh"

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] [pm2-watchdog] $*"; }

ping_pm2() {
  /usr/bin/perl -e "alarm($PING_TIMEOUT_SEC); exec '$PM2', 'ping'" >/dev/null 2>&1
}

resurrect_pm2() {
  log "Attempting pm2 resurrect..."
  if "$PM2" resurrect 2>/dev/null; then
    log "pm2 resurrect succeeded."; return 0
  fi
  log "resurrect failed (no dump?), starting via ecosystem.config.js..."
  if "$PM2" start "$ECOSYSTEM" 2>/dev/null; then
    log "Ecosystem start succeeded."
    "$PM2" save >/dev/null 2>&1 || true; return 0
  fi
  log "All restart attempts failed."; return 1
}

log "Watchdog starting — node bin: $NODE_BIN"
sleep 3
resurrect_pm2 || true
sleep 5

CONSECUTIVE_FAILURES=0
while true; do
  sleep "$POLL_INTERVAL"
  if ping_pm2; then
    CONSECUTIVE_FAILURES=0
  else
    CONSECUTIVE_FAILURES=$((CONSECUTIVE_FAILURES + 1))
    log "PM2 daemon unresponsive (failure #${CONSECUTIVE_FAILURES}) — resurrecting..."
    resurrect_pm2 || true
  fi
done
WATCHDOG_EOF

# Substitute the actual node version into the watchdog
sed -i '' "s/__NODE_VERSION__/$NODE_VERSION/g" "$WATCHDOG"
chmod +x "$WATCHDOG"
success "pm2-watchdog.sh written."

# ── deploy.sh ──
DEPLOY="$BRNR_HOME/deploy.sh"
cat > "$DEPLOY" <<DEPLOY_EOF
#!/bin/bash
# deploy.sh — manual build + restart for brnr-api.
# Usage: bash ~/.brnr/deploy.sh [--no-restart]

set -euo pipefail
NODE_BIN="\$HOME/.nvm/versions/node/v$NODE_VERSION/bin"
NPM="\$NODE_BIN/npm"
PM2="\$NODE_BIN/pm2"
REPO_ROOT="$REPO_ROOT"
NO_RESTART=false
for arg in "\$@"; do [[ "\$arg" == "--no-restart" ]] && NO_RESTART=true; done

log() { echo "[\$(date '+%H:%M:%S')] \$*"; }
log "Building brnr-api..."
cd "\$REPO_ROOT"
"\$NPM" -w brnr-api run build
log "Build complete."

if \$NO_RESTART; then log "--no-restart: done."; exit 0; fi

log "Restarting brnr-api via PM2..."
export PATH="\$NODE_BIN:\$PATH"
if "\$PM2" describe brnr-api >/dev/null 2>&1; then
  "\$PM2" restart brnr-api --update-env
  "\$PM2" save >/dev/null 2>&1 || true
  log "brnr-api restarted."
else
  log "PM2 process not found — starting..."
  "\$PM2" start "\$REPO_ROOT/brnr-api/ecosystem.config.js"
  "\$PM2" save >/dev/null 2>&1 || true
fi
log "Deployment complete."
DEPLOY_EOF
chmod +x "$DEPLOY"
success "deploy.sh written."

# ── brnr-status.sh ──
STATUS="$BRNR_HOME/brnr-status.sh"
cat > "$STATUS" <<STATUS_EOF
#!/bin/bash
NODE_BIN="\$HOME/.nvm/versions/node/v$NODE_VERSION/bin"
PM2="\$NODE_BIN/pm2"
hr() { printf '%0.s─' {1..60}; echo; }
export PATH="\$NODE_BIN:\$PATH"
echo; hr; echo " PM2 Processes"; hr
"\$PM2" list
echo; hr; echo " PM2 Watchdog (com.brnr.pm2)"; hr
WPID=\$(launchctl list com.brnr.pm2 2>/dev/null | grep '"PID"' | grep -oE '[0-9]+' || true)
if [[ -n "\$WPID" ]]; then
  echo "Status  : running (PID \$WPID)"
  echo "Uptime  : \$(ps -o etime= -p "\$WPID" 2>/dev/null | xargs || echo unknown)"
else
  echo "Status  : NOT running"
fi
echo "Last log: \$(tail -1 ~/.brnr/logs/pm2-startup.out.log 2>/dev/null || echo no log)"
echo; hr; echo " Redis"; hr
redis-cli ping
echo; hr; echo " API Health (local)"; hr
curl -s --max-time 5 http://localhost:3000/health || echo "unreachable"
echo; hr
STATUS_EOF
chmod +x "$STATUS"
success "brnr-status.sh written."

# ── Step 10: PM2 register + save ─────────────────────────────────────────────
step "10/13  PM2 — register brnr-api"

export PATH="$NODE_BIN:$PATH"

if "$PM2" describe brnr-api &>/dev/null; then
  info "brnr-api already registered in PM2 — reloading with latest config..."
  "$PM2" reload "$BRNR_API_DIR/ecosystem.config.js" --update-env
else
  info "Starting brnr-api via ecosystem.config.js..."
  "$PM2" start "$BRNR_API_DIR/ecosystem.config.js"
fi

"$PM2" save
success "PM2 process saved to dump."

# ── Step 11: LaunchAgent com.brnr.pm2 ────────────────────────────────────────
step "11/13  LaunchAgent — com.brnr.pm2"

PLIST="$HOME/Library/LaunchAgents/com.brnr.pm2.plist"
PLIST_LABEL="com.brnr.pm2"

# Unload existing service if present (harmless if not loaded)
launchctl unload "$PLIST" 2>/dev/null || true

cat > "$PLIST" <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$PLIST_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>$WATCHDOG</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>StandardOutPath</key>
  <string>$LOG_DIR/pm2-startup.out.log</string>
  <key>StandardErrorPath</key>
  <string>$LOG_DIR/pm2-startup.err.log</string>
</dict>
</plist>
PLIST_EOF

launchctl load "$PLIST"

# Verify it started
sleep 2
if launchctl list "$PLIST_LABEL" 2>/dev/null | grep -q '"PID"'; then
  WPID=$(launchctl list "$PLIST_LABEL" 2>/dev/null | grep '"PID"' | grep -oE '[0-9]+')
  success "com.brnr.pm2 watchdog running (PID $WPID)."
else
  warn "Watchdog did not start immediately. Check: launchctl list com.brnr.pm2"
fi

# ── Step 12: Git pre-push hook ────────────────────────────────────────────────
step "12/13  Git pre-push hook"

HOOK="$REPO_ROOT/.git/hooks/pre-push"

cat > "$HOOK" <<HOOK_EOF
#!/bin/bash
# pre-push hook — rebuild brnr-api and restart the server when API or
# contracts files change. Push is aborted on build failure.

set -euo pipefail
NODE_BIN="\$HOME/.nvm/versions/node/v$NODE_VERSION/bin"
NPM="\$NODE_BIN/npm"
PM2="\$NODE_BIN/pm2"
REPO_ROOT="\$(git rev-parse --show-toplevel)"
NULL_SHA="0000000000000000000000000000000000000000"
BACKEND_PATH_RE='^(brnr-api|brnr-contracts)/'
needs_build=false

while IFS=' ' read -r local_ref local_sha remote_ref remote_sha; do
  [[ "\$local_sha" == "\$NULL_SHA" ]] && continue
  if [[ "\$remote_sha" == "\$NULL_SHA" ]]; then
    base_sha="\$(git rev-list --max-parents=0 "\$local_sha")"
  else
    base_sha="\$remote_sha"
  fi
  if git diff --name-only "\$base_sha" "\$local_sha" 2>/dev/null \
       | grep -qE "\$BACKEND_PATH_RE"; then
    needs_build=true; break
  fi
done

if ! \$needs_build; then
  echo "[brnr] No backend changes — skipping build & restart."; exit 0
fi

echo "[brnr] Backend changes detected — building before push..."
echo "[brnr] This may take ~30-60 s (contracts + NestJS compile)."
echo ""
cd "\$REPO_ROOT"
if ! "\$NPM" -w brnr-api run build; then
  echo ""; echo "[brnr] BUILD FAILED — push aborted."; exit 1
fi

echo ""; echo "[brnr] Build succeeded — restarting brnr-api..."
export PATH="\$NODE_BIN:\$PATH"
if "\$PM2" describe brnr-api >/dev/null 2>&1; then
  "\$PM2" restart brnr-api --update-env
  "\$PM2" save >/dev/null 2>&1 || true
  echo "[brnr] brnr-api restarted."
else
  echo "[brnr] WARNING: PM2 process 'brnr-api' not found."
fi

echo ""; echo "[brnr] Deploy complete. Proceeding with push."
exit 0
HOOK_EOF

chmod +x "$HOOK"
success "pre-push hook installed at .git/hooks/pre-push."

# ── Step 13: Smoke test ───────────────────────────────────────────────────────
step "13/13  Smoke test"

info "Waiting 3 s for brnr-api to come up..."
sleep 3

info "PM2 process list:"
"$PM2" list

# Local health check
HTTP_CODE=$(curl -o /dev/null -s -w "%{http_code}" --max-time 8 http://localhost:3000/health 2>/dev/null || echo "000")
if [[ "$HTTP_CODE" == "200" ]]; then
  BODY=$(curl -s --max-time 5 http://localhost:3000/health 2>/dev/null || echo "")
  success "Health check passed — HTTP $HTTP_CODE: $BODY"
else
  warn "Health check returned HTTP $HTTP_CODE. Check logs: pm2 logs brnr-api"
fi

# Redis
if redis-cli ping &>/dev/null; then
  success "Redis: PONG"
else
  warn "Redis did not respond — check: brew services list | grep redis"
fi

# ── Cloudflare tunnel notice ──────────────────────────────────────────────────
if ! $SKIP_CLOUDFLARE; then
  echo
  hr
  echo -e "${YELLOW}  Cloudflare tunnel${RESET}"
  hr
  if [[ -f "$HOME/.cloudflared/config.yml" ]]; then
    info "Existing cloudflared config found. Checking service..."
    if launchctl list | grep -q "com.brnr.cloudflared"; then
      success "com.brnr.cloudflared is already running."
    else
      CFPLIST="$HOME/Library/LaunchAgents/com.brnr.cloudflared.plist"
      if [[ -f "$CFPLIST" ]]; then
        launchctl load "$CFPLIST" && success "com.brnr.cloudflared loaded." || warn "Failed to load cloudflared plist."
      else
        warn "No com.brnr.cloudflared.plist found. Set up the tunnel manually."
      fi
    fi
  else
    cat <<TUNNEL_INSTRUCTIONS

  No cloudflared config found. To expose brnr-api publicly, set up a named tunnel:

    1. brew install cloudflared
    2. cloudflared tunnel login
    3. cloudflared tunnel create brnr
    4. cloudflared tunnel route dns brnr your-subdomain.yourdomain.com
    5. Create ~/.cloudflared/config.yml:

         tunnel: <tunnel-id>
         credentials-file: ~/.cloudflared/<tunnel-id>.json
         ingress:
           - hostname: your-subdomain.yourdomain.com
             service: http://localhost:3000
           - service: http_status:404

    6. Create ~/Library/LaunchAgents/com.brnr.cloudflared.plist and load it.
    Run with --skip-cloudflare to suppress this message.

TUNNEL_INSTRUCTIONS
  fi
fi

# ── Final summary ─────────────────────────────────────────────────────────────
echo
hr
echo -e "${BOLD}  Setup complete${RESET}"
hr
cat <<SUMMARY
  Node       v$NODE_VERSION  (via NVM)
  PM2        $($PM2 --version)
  Redis      $(redis-server --version 2>/dev/null | awk '{print $3}' || echo installed)
  Log dir    $LOG_DIR
  Watchdog   $WATCHDOG
  Deploy     $DEPLOY
  Status     $STATUS
  Hook       $REPO_ROOT/.git/hooks/pre-push

  Quick reference:
    bash ~/.brnr/brnr-status.sh    — full health snapshot
    bash ~/.brnr/deploy.sh         — manual build + restart
    pm2 logs brnr-api              — live API logs
    pm2 monit                      — live CPU/RAM dashboard
SUMMARY
hr
