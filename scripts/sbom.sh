#!/usr/bin/env bash
set -euo pipefail
dir="${1:-dist/release}"
mkdir -p "$dir"
if command -v syft >/dev/null 2>&1; then
  syft dir:. -o spdx-json > "$dir/sbom.spdx.json"
  echo "wrote $dir/sbom.spdx.json"
  exit 0
fi
cat > "$dir/SBOM.README.txt" <<'TXT'
SBOM generation requires syft.
Install syft and run: ./scripts/sbom.sh <artifact-dir>
Manual fallback: record dependency manifests (pnpm-lock.yaml, Cargo.lock, go.mod/go.sum) and tool versions used for the release.
TXT
echo "syft not found; wrote $dir/SBOM.README.txt" >&2
exit 0
