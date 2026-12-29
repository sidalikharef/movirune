// SPDX-License-Identifier: GPL-3.0-or-later
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const json = (name) => JSON.parse(readFileSync(new URL("../" + name, import.meta.url), "utf8"));
const eas = json("eas.json");
const pkg = json("package.json");
const app = json("app.json").expo;

test("Expo build profiles use native SDK 58 and keep public store releases separate", () => {
  const { development, preview, production } = eas.build;
  assert.equal(development.developmentClient, true);
  assert.equal(development.distribution, "internal");
  assert.equal(eas.build["development-simulator"].extends, "development");
  assert.equal(eas.build["development-simulator"].ios.simulator, true);
  assert.equal(preview.distribution, "internal");
  assert.equal(preview.android.buildType, "apk");
  assert.notEqual(preview.developmentClient, true);
  assert.equal(production.distribution, "store");
  assert.equal(production.android.buildType, "app-bundle");
  assert.notEqual(production.developmentClient, true);
  for (const profile of [development, preview, production]) {
    assert.equal(profile.android.image, "sdk-58");
    assert.equal(profile.android.ndk, "27.1.12297006");
    assert.equal(profile.ios.image, "sdk-58");
    assert.equal(profile.env.EXPO_PUBLIC_MOVIRUNE_DEV_HTTP, "0");
  }
  assert.equal(eas.cli.requireCommit, true);
  assert.equal(app.android.package, "cc.sidalikharef.movirune");
  assert.equal(app.ios.bundleIdentifier, "cc.sidalikharef.movirune");
  assert.equal(app.android.allowBackup, false);
  assert.equal(pkg.dependencies["expo-dev-client"], "58.0.23");
  assert.ok(app.plugins.includes("expo-dev-client"));
  assert.equal(json("package-lock.json").packages[""].dependencies["expo-dev-client"], "58.0.23");
});

test("native preinstall hook refuses an unknown platform and exists before native builds", () => {
  assert.equal(pkg.scripts["eas-build-pre-install"], "bash scripts/prepare-native-expo-build.sh");
  const url = new URL("../scripts/prepare-native-expo-build.sh", import.meta.url);
  const result = spawnSync("bash", [fileURLToPath(url), "invalid"], { env: { ...process.env, EAS_BUILD_PLATFORM: "" }, encoding: "utf8" });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Expected EAS_BUILD_PLATFORM/);
  const source = readFileSync(url, "utf8");
  assert.match(source, /Cargo\.lock/);
  assert.match(source, /build-peer-android\.sh/);
  assert.match(source, /build-peer-ios\.sh/);
  assert.match(source, /Rust installer checksum mismatch/);
});
