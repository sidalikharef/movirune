#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-or-later
set -euo pipefail
[[ "$(uname -s)" == Darwin ]] || { echo 'iOS native compilation requires macOS and Xcode'; exit 1; }
root="$(cd "$(dirname "$0")/../../.." && pwd)"
module="$root/clients/android/modules/movirune-transport/ios"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$root/target}"
export IPHONEOS_DEPLOYMENT_TARGET=16.4
cd "$root"
for target in aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios; do
 rustup target add "$target"
 cargo build --locked --release -p movirune-mobile-transport --target "$target"
done
temp="$(mktemp -d)"
trap 'rm -rf "$temp"' EXIT
mkdir -p "$temp/device" "$temp/simulator"
cp "$CARGO_TARGET_DIR/aarch64-apple-ios/release/libmovirune_mobile_transport.a" "$temp/device/libMovirunePeerCore.a"
lipo -create "$CARGO_TARGET_DIR/aarch64-apple-ios-sim/release/libmovirune_mobile_transport.a" "$CARGO_TARGET_DIR/x86_64-apple-ios/release/libmovirune_mobile_transport.a" -output "$temp/simulator/libMovirunePeerCore.a"
xcodebuild -create-xcframework -library "$temp/device/libMovirunePeerCore.a" -headers "$module/include" -library "$temp/simulator/libMovirunePeerCore.a" -headers "$module/include" -output "$temp/MovirunePeerCore.xcframework"
rm -rf "$module/MovirunePeerCore.xcframework"
mv "$temp/MovirunePeerCore.xcframework" "$module/"
