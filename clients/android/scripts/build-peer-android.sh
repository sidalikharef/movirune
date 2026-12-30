#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
set -euo pipefail
abis="${MOVIRUNE_ANDROID_ABIS:-arm64-v8a,x86_64}"
case "$abis" in ''|,*|*,|*,,*) echo 'Invalid Android ABI list'; exit 1;; esac
IFS=',' read -r -a requested <<< "$abis"
seen=","
for abi in "${requested[@]}"; do
  [[ "$seen" != *",$abi,"* ]] || { echo "Duplicate Android ABI: $abi"; exit 1; }
  seen="$seen$abi,"
  case "$abi" in armeabi-v7a|arm64-v8a|x86_64) ;; *) echo "Unsupported Android ABI: $abi"; exit 1;; esac
done
root="$(cd "$(dirname "$0")/../../.." && pwd)"
out="$root/clients/android/modules/movirune-transport/android/src/main/jniLibs"
ndk="${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-}}"
[[ -d "$ndk/toolchains/llvm/prebuilt" ]] || { echo 'Set ANDROID_NDK_HOME to an installed Android NDK'; exit 1; }
case "$(uname -s)" in Linux) host=linux-x86_64;; Darwin) host=darwin-x86_64;; *) echo 'Use Linux or macOS for this build'; exit 1;; esac
bin="$ndk/toolchains/llvm/prebuilt/$host/bin"
[[ -x "$bin/llvm-ar" ]] || { echo 'NDK toolchain unavailable'; exit 1; }
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$root/target}"
cd "$root"
# The locked verifier uses three JVM classes via JNI. Extract only classes.jar:
# the upstream AAR also declares its own network security policy.
version=$(awk '/^name = "rustls-platform-verifier-android"$/ { getline; gsub(/"/,"",$3); print $3 }' Cargo.lock)
[[ "$version" == 0.2.0 ]] || { echo "Review updated verifier and checksum"; exit 1; }
aar="$CARGO_TARGET_DIR/rustls-platform-verifier-$version.aar"
mkdir -p "$CARGO_TARGET_DIR" "$out/../../../libs"
if [[ ! -s "$aar" ]]; then
  curl -fsSL --retry 3 --proto '=https' "https://raw.githubusercontent.com/rustls/rustls-platform-verifier/maven-archive/android-release-support/maven/org/rustls/rustls-platform-verifier/$version/rustls-platform-verifier-$version.aar" -o "$aar.tmp"
  mv "$aar.tmp" "$aar"
fi
if command -v sha256sum >/dev/null; then sum=$(sha256sum "$aar"); else sum=$(shasum -a 256 "$aar"); fi
[[ "${sum%% *}" == aa021794230fbc2f0be355999e2cf67398dd563de066a2e17001ffbd0b69101b ]] || { echo "Invalid verifier checksum"; exit 1; }
unzip -p "$aar" classes.jar > "$out/../../../libs/verifier.jar"

for abi in "${requested[@]}"; do
 case "$abi" in
  armeabi-v7a) target=armv7-linux-androideabi; linker=armv7a-linux-androideabi24-clang; elf_class=ELF32; elf_machine=ARM;;
  arm64-v8a) target=aarch64-linux-android; linker=aarch64-linux-android24-clang; elf_class=ELF64; elf_machine=AArch64;;
  x86_64) target=x86_64-linux-android; linker=x86_64-linux-android24-clang; elf_class=ELF64; elf_machine='Advanced Micro Devices X86-64';;
 esac
 [[ -x "$bin/$linker" ]] || { echo "NDK linker unavailable: $linker"; exit 1; }
 rustup target add "$target"
 upper="$(printf %s "$target" | tr "[:lower:]-" "[:upper:]_")"
 lower="${target//-/_}"
 export "CARGO_TARGET_${upper}_LINKER=$bin/$linker" "CC_${lower}=$bin/$linker" "AR_${lower}=$bin/llvm-ar"
 cargo build --locked --release -p movirune-mobile-transport --target "$target"
 mkdir -p "$out/$abi"
 install -m 644 "$CARGO_TARGET_DIR/$target/release/libmovirune_mobile_transport.so" "$out/$abi/"
 "$bin/llvm-strip" --strip-unneeded "$out/$abi/libmovirune_mobile_transport.so"
 header=$("$bin/llvm-readelf" -h "$out/$abi/libmovirune_mobile_transport.so")
 [[ "$header" == *"$elf_class"* && "$header" == *"$elf_machine"* ]] || { echo "Unexpected ELF ABI for $abi"; exit 1; }
 echo "Verified $abi ($elf_class, $elf_machine)"
done
