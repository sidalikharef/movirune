#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
pnpm install --frozen-lockfile
pnpm build
pnpm exec playwright install chromium
node scripts/measure.mjs
