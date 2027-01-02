/* SPDX-License-Identifier: GPL-3.0-or-later */
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const script = readFileSync(new URL("../../../scripts/build-android-tv-apk.sh", import.meta.url), "utf8");
const ignore = readFileSync(new URL("../.gitignore", import.meta.url), "utf8");
test("Android TV build script is reproducible across ARMv7, ARM64 and x86_64", () => {
  assert.match(script, /MOVIRUNE_ANDROID_ABIS:-armeabi-v7a,arm64-v8a,x86_64/);
  assert.match(script, /prebuild --platform android --no-install --clean/);
  assert.match(script, /rm -f android\/app\/build\/generated\/assets\/react\/release\/index\.android\.bundle/);
  assert.match(script, /-PreactNativeArchitectures="\$abis"/);
  assert.match(script, /build-android-apk|build-peer-android\.sh/);
  assert.match(script, /debug-signed/);
  assert.match(script, /Preserving existing artifact/);
  assert.match(ignore, /modules\/\*\/android\/build\//);
});
test("Android TV build script validates manifest, permissions and native ABIs", () => {
  for (const check of [
    "cc.sidalikharef.movirune.tv",
    "android.software.leanback",
    "android.hardware.touchscreen",
    "LEANBACK_LAUNCHER",
    "usesCleartextTraffic",
    "networkSecurityConfig",
    "android.permission.CAMERA",
    "android.permission.RECORD_AUDIO",
    "movirunetvmedia/MoviruneTVMediaModule",
    "rustls/platformverifier/CertificateVerifier",
  ]) assert.ok(script.includes(check), "missing verification for " + check);
});
