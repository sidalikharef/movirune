#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
[ -f .env ] || { echo "missing .env; copy .env.example and set a random POSTGRES_PASSWORD" >&2; exit 1; }
chmod 600 .env
exec 9>".deploy.lock"
flock -n 9 || { echo "another deployment is already running" >&2; exit 1; }
SHA=${GIT_SHA:-$(cat .source-sha 2>/dev/null || true)}
[ -n "$SHA" ] || { echo "set GIT_SHA or create .source-sha" >&2; exit 1; }
[[ "$SHA" =~ ^[A-Za-z0-9._-]{1,128}$ ]] || { echo "invalid git sha" >&2; exit 1; }
[ -f compose.yaml ] || { echo "missing compose.yaml" >&2; exit 1; }
[ -f api/Dockerfile ] || { echo "missing api/Dockerfile" >&2; exit 1; }
export API_IMAGE="movirune-api:${SHA}"
if grep -q '^API_IMAGE=' .env; then
  sed -i "s|^API_IMAGE=.*|API_IMAGE=${API_IMAGE}|" .env
else
  printf '\nAPI_IMAGE=%s\n' "$API_IMAGE" >> .env
fi
chmod 600 .env
docker compose -p movirune-develop -f compose.yaml config >/dev/null
if ! docker image inspect "$API_IMAGE" >/dev/null 2>&1; then
  docker compose -p movirune-develop -f compose.yaml build api
fi
CURRENT_IMAGE=$(cat .current_image 2>/dev/null || true)
if [ -n "$CURRENT_IMAGE" ] && [ "$CURRENT_IMAGE" != "$API_IMAGE" ]; then
  printf '%s\n' "$CURRENT_IMAGE" > .previous_image
fi
printf '%s\n' "$API_IMAGE" > .current_image
docker compose -p movirune-develop -f compose.yaml up -d --wait
PORT=${API_PORT:-17642}
for _ in $(seq 1 30); do
  if curl -fsS --max-time 3 "http://127.0.0.1:${PORT}/readyz" >/dev/null; then
    printf 'deployed %s on loopback port %s\n' "$API_IMAGE" "$PORT"
    exit 0
  fi
  sleep 2
done
echo "health check failed; inspect docker compose ps/logs and consider rollback.sh" >&2
exit 1
