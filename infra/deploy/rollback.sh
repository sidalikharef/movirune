#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
PREVIOUS=$(cat .previous_image 2>/dev/null || true)
[ -n "$PREVIOUS" ] || { echo "no previous image recorded" >&2; exit 1; }
docker image inspect "$PREVIOUS" >/dev/null 2>&1 || { echo "previous image not present: $PREVIOUS" >&2; exit 1; }
CURRENT=$(cat .current_image 2>/dev/null || true)
export API_IMAGE="$PREVIOUS"
if grep -q '^API_IMAGE=' .env; then
  sed -i "s|^API_IMAGE=.*|API_IMAGE=${API_IMAGE}|" .env
else
  printf '\nAPI_IMAGE=%s\n' "$API_IMAGE" >> .env
fi
chmod 600 .env
docker compose -p movirune-develop -f compose.yaml up -d --no-build --wait
PORT=$(grep -E '^API_PORT=' .env 2>/dev/null | cut -d= -f2- | tr -d '"' || true)
PORT=${PORT:-17642}
curl -fsS --max-time 4 "http://127.0.0.1:${PORT}/readyz" >/dev/null
printf '%s\n' "$CURRENT" > .previous_image
printf '%s\n' "$PREVIOUS" > .current_image
echo "rolled back api image to $PREVIOUS; database schema was not rolled back"
