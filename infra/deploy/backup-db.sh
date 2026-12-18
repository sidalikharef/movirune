#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
mkdir -p backups/daily backups/weekly
chmod 700 backups backups/daily backups/weekly
set -a
# shellcheck disable=SC1091
source ./.env
set +a
stamp=$(date -u +%Y%m%dT%H%M%SZ)
file="backups/daily/movirune-${stamp}.sql.gz"
tmp="${file}.tmp"
docker compose -p movirune-develop -f compose.yaml exec -T db pg_dump -U movirune -d movirune | gzip -9 > "$tmp"
gzip -t "$tmp"
mv "$tmp" "$file"
chmod 600 "$file"
sha256sum "$file" > "${file}.sha256"
chmod 600 "${file}.sha256"
if [ "$(date -u +%u)" = "7" ]; then
  cp -p "$file" "backups/weekly/$(basename "$file")"
  cp -p "${file}.sha256" "backups/weekly/$(basename "${file}.sha256")"
fi
ls -1t backups/daily/movirune-*.sql.gz 2>/dev/null | tail -n +8 | while read -r old; do
  rm -f "$old" "${old}.sha256"
done
ls -1t backups/weekly/movirune-*.sql.gz 2>/dev/null | tail -n +5 | while read -r old; do
  rm -f "$old" "${old}.sha256"
done
echo "backup written: $file"
