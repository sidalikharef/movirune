#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
out="$root/clients/android/modules/movirune-transport/android/src/main/jniLibs"
ndk="${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-}}"
[[ -d "$ndk/toolchains/llvm/prebuilt" ]] || { echo 'Set ANDROID_NDK_HOME to an installed Android NDK'; exit 1; }
case "$(uname -s)" in Linux) host=linux-x86_64;; Darwin) host=darwin-x86_64;; *) echo 'Use Linux or macOS for this build'; exit 1;; esac
bin="$ndk/toolchains/llvm/prebuilt/$host/bin"
[[ -x "$bin/llvm-ar" ]] || { echo 'NDK toolchain unavailable'; exit 1; }
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$root/target}"
cd "$root"
for entry in 'aarch64-linux-android arm64-v8a aarch64-linux-android24-clang' 'x86_64-linux-android x86_64 x86_64-linux-android24-clang'; do
 read -r target abi linker <<< "$entry"
 rustup target add "$target"
 upper="$(printf %s "$target" | tr "[:lower:]-" "[:upper:]_")"
 lower="${target//-/_}"
 export "CARGO_TARGET_${upper}_LINKER=$bin/$linker" "CC_${lower}=$bin/$linker" "AR_${lower}=$bin/llvm-ar"
 cargo build --locked --release -p movirune-mobile-transport --target "$target"
 mkdir -p "$out/$abi"
 install -m 644 "$CARGO_TARGET_DIR/$target/release/libmovirune_mobile_transport.so" "$out/$abi/"
 "$bin/llvm-strip" --strip-unneeded "$out/$abi/libmovirune_mobile_transport.so"
done
