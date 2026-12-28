#!/usr/bin/env bash
set -euo pipefail
if [ "$#" -lt 1 ]; then
  echo "usage: $0 <artifact>..." >&2
  exit 2
fi
out_dir=$(dirname "$(realpath "$1")")
mkdir -p "$out_dir"
(
  cd "$out_dir"
  files=()
  for arg in "$@"; do
    f=$(basename "$arg")
    test -f "$f" || { echo "missing artifact: $f" >&2; exit 1; }
    files+=("$f")
  done
  sha256sum "${files[@]}" > SHA256SUMS
)
echo "wrote $out_dir/SHA256SUMS"
