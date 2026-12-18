#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
PORT=$(grep -E '^API_PORT=' .env 2>/dev/null | cut -d= -f2- | tr -d '"' || true)
PORT=${PORT:-17642}
echo "deployment dir: $(pwd)"
echo "source sha: $(cat .source-sha 2>/dev/null || echo unknown)"
echo "current image: $(cat .current_image 2>/dev/null || echo unknown)"
echo "previous image: $(cat .previous_image 2>/dev/null || echo none)"
docker compose -p movirune-develop -f compose.yaml ps
printf 'readyz: '
curl -fsS --max-time 4 "http://127.0.0.1:${PORT}/readyz" || printf 'unavailable'
printf '\n'
printf 'healthz: '
curl -fsS --max-time 4 "http://127.0.0.1:${PORT}/healthz" || printf 'unavailable'
printf '\n'
echo "latest backup: $(ls -1t backups/daily/movirune-*.sql.gz 2>/dev/null | head -1 || echo none)"
df -h . | tail -1
