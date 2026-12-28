#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
SOURCE=${1:-}
SHA=${2:-${GIT_SHA:-}}
[ -n "$SOURCE" ] && [ -d "$SOURCE" ] || { echo "usage: update-develop.sh /path/to/apps/api [git-sha]" >&2; exit 1; }
[ -f "$SOURCE/Dockerfile" ] || { echo "source must contain Dockerfile" >&2; exit 1; }
[ -f compose.yaml ] || { echo "missing compose.yaml; run from deployment directory" >&2; exit 1; }
command -v rsync >/dev/null || { echo "rsync is required" >&2; exit 1; }
mkdir -p api
rsync -a --delete --exclude '.env' --exclude 'api' "$SOURCE/" api/
if [ -n "$SHA" ]; then printf '%s\n' "$SHA" > .source-sha; fi
GIT_SHA=${SHA:-$(cat .source-sha 2>/dev/null || true)} ./deploy-develop.sh
