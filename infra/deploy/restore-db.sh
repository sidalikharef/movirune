#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
BACKUP=${1:-}
[ -n "$BACKUP" ] && [ -f "$BACKUP" ] || { echo "usage: restore-db.sh /path/to/movirune-*.sql.gz" >&2; exit 1; }
echo "Restore requires a deliberate maintenance window. Use only on a disposable or explicitly approved database." >&2
[ "${CONFIRM_RESTORE:-}" = "yes" ] || { echo "set CONFIRM_RESTORE=yes after stopping API and taking a fresh backup" >&2; exit 1; }
gzip -t "$BACKUP"
if [ -f "${BACKUP}.sha256" ]; then sha256sum -c "${BACKUP}.sha256"; fi
gunzip -c "$BACKUP" | docker compose -p movirune-develop -f compose.yaml exec -T db psql -v ON_ERROR_STOP=1 -U movirune -d movirune
