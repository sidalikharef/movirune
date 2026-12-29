#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# Run the production Kotlin gate on the JVM, independent of Gradle/Android.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
src="$root/modules/movirune-transport/android/src/main/java/expo/modules/movirunetransport/PlaybackGeneration.kt"
test="$root/tests/android-player-gate.kt"
command -v kotlinc >/dev/null || { echo 'Install a Kotlin JVM compiler (2.1.21 used in validation).' >&2; exit 1; }
command -v java >/dev/null || { echo 'JDK required.' >&2; exit 1; }
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
kotlinc "$src" "$test" -include-runtime -d "$work/player-gate.jar"
java -jar "$work/player-gate.jar"
