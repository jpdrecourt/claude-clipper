#!/usr/bin/env bash
# Orchestrates the end-to-end extension test (Git Bash / MINGW).
# Uses Brave: Chrome-branded builds removed --load-extension support.
set -e
cd "$(dirname "$0")"

[ -d node_modules ] || npm install --no-fund --no-audit

BRAVE="/c/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe"
EXT_DIR="$(node e2e.js prepare)"
PROFILE="$(dirname "$EXT_DIR")/profile"

"$BRAVE" --headless --no-sandbox --remote-debugging-port=9223 \
  --user-data-dir="$PROFILE" --no-first-run \
  --load-extension="$EXT_DIR" --disable-extensions-except="$EXT_DIR" \
  "about:blank" >/dev/null 2>&1 &
BRAVE_PID=$!
sleep 4

node e2e.js run
RC=$?

kill $BRAVE_PID 2>/dev/null || true
exit $RC
