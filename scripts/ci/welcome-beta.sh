#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../pwa"
channel=src/lib/server/release-channel.json
backup="$(mktemp)"
cp "$channel" "$backup"
trap 'cp "$backup" "$channel"; rm -f "$backup"' EXIT
printf '{ "channel": "beta" }\n' > "$channel"
npm run test:e2e -- --config=e2e/welcome-beta.playwright.config.ts --output=test-results/welcome-beta
