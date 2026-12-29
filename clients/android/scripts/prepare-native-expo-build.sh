#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
# EAS pre-install must build the vendored Rust libraries before iOS pod install.
set -euo pipefail
app="$(cd "$(dirname "$0")/.." && pwd)"
root="$(cd "$app/../.." && pwd)"
platform="${EAS_BUILD_PLATFORM:-${1:-}}"
case "$platform" in
  android|ios) ;;
  *) echo 'Expected EAS_BUILD_PLATFORM or argument android/ios' >&2; exit 1 ;;
esac
test -f "$root/Cargo.lock" || { echo 'Build archive must contain the repository-root Cargo workspace' >&2; exit 1; }
if [[ "$platform" == ios && "$(uname -s)" != Darwin ]]; then
  echo 'iOS native compilation requires macOS/Xcode' >&2
  exit 1
fi
if [[ "$platform" == android ]]; then
  sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
  if [[ -z "$sdk" ]]; then
    echo 'Set ANDROID_HOME or ANDROID_SDK_ROOT to your Android SDK' >&2
    exit 1
  fi
  # Match Expo SDK 58 and the existing CI's exact NDK. Leave SDK licensing to its owner.
  ndk="${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-$sdk/ndk/27.1.12297006}}"
  test -d "$ndk/toolchains/llvm/prebuilt" || { echo 'Install Android NDK 27.1.12297006 first' >&2; exit 1; }
  export ANDROID_NDK_HOME="$ndk"
fi
export PATH="${CARGO_HOME:-$HOME/.cargo}/bin:$PATH"
if ! command -v rustup >/dev/null; then
  # EAS build hosts do not promise a Rust installation. On a local machine,
  # leave installation to the user rather than silently modifying their tools.
  [[ "${EAS_BUILD:-}" == true ]] || { echo 'Install Rust using rustup.rs first' >&2; exit 1; }
  case "$(uname -s):$(uname -m)" in
    Linux:x86_64) host=x86_64-unknown-linux-gnu ;;
    Darwin:x86_64) host=x86_64-apple-darwin ;;
    Darwin:arm64) host=aarch64-apple-darwin ;;
    *) echo 'Unsupported native build host' >&2; exit 1 ;;
  esac
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  url="https://static.rust-lang.org/rustup/dist/$host/rustup-init"
  curl --fail --silent --show-error --proto '=https' --tlsv1.2 "$url" -o "$tmp/rustup-init"
  curl --fail --silent --show-error --proto '=https' --tlsv1.2 "$url.sha256" -o "$tmp/rustup-init.sha256"
  expected="$(awk 'NR == 1 {print $1}' "$tmp/rustup-init.sha256")"
  [[ "$expected" =~ ^[0-9a-fA-F]{64}$ ]] || { echo 'Invalid Rust installer checksum' >&2; exit 1; }
  if command -v sha256sum >/dev/null; then
    actual="$(sha256sum "$tmp/rustup-init" | awk '{print $1}')"
  else
    actual="$(shasum -a 256 "$tmp/rustup-init" | awk '{print $1}')"
  fi
  [[ "$actual" == "$expected" ]] || { echo 'Rust installer checksum mismatch' >&2; exit 1; }
  chmod 700 "$tmp/rustup-init"
  "$tmp/rustup-init" -y --no-modify-path --profile minimal --default-toolchain stable
fi
rustup toolchain install stable --profile minimal
export RUSTUP_TOOLCHAIN=stable
rustc --version
case "$platform" in
  android) bash "$app/scripts/build-peer-android.sh" ;;
  ios) bash "$app/scripts/build-peer-ios.sh" ;;
esac
