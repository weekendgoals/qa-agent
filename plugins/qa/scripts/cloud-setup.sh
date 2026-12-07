#!/usr/bin/env bash
# Prepares a cloud session (a scheduled QA run) from the repository, so the
# cloud environment itself needs only network access and the test login as
# environment variables. Safe to run every time: it skips what is done.
#
#   bash <plugin>/scripts/cloud-setup.sh [product…]
#
# 1. Installs Playwright and Chromium in $QA_BROWSER_DIR (default
#    /opt/qa-browser) for scripts/browse.mjs, unless they are there already.
# 2. Writes each product's login file from the environment variables its
#    profile names (doctor.mjs from-env), mode 600. Never prints a value.
# 3. Runs doctor.mjs check and prints its JSON; exits with its status.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
DIR="${QA_BROWSER_DIR:-/opt/qa-browser}"

if node -e "require('$DIR/node_modules/playwright')" 2>/dev/null \
   && ls "${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"/chromium* >/dev/null 2>&1; then
  echo "browser: already installed in $DIR" >&2
else
  echo "browser: installing Playwright and Chromium in $DIR (a few minutes, once)" >&2
  mkdir -p "$DIR"
  ( cd "$DIR"
    [ -f package.json ] || npm init -y >/dev/null
    npm install --no-audit --no-fund playwright@1 >/dev/null
    npx playwright install --with-deps chromium >/dev/null ) \
    || echo "browser: install failed; checks that need a browser will say so" >&2
fi

if ! prepared="$(node "$HERE/doctor.mjs" from-env "$@")"; then
  echo "login: could not write the login file:" >&2
  echo "$prepared" >&2
  exit 1
fi
export QA_BROWSER_DIR="$DIR"
node "$HERE/doctor.mjs" check "$@"
