// SPDX-License-Identifier: GPL-3.0-or-later
import test from "node:test";
import assert from "node:assert/strict";
import { describeSourceCapabilities, emptySourceState } from "../src/sourceDiagnosis.ts";
import { enabledProviderInfo, mobileSources } from "../src/sources.ts";

const owned = "https://owned-media.example.invalid";
const preview = (overrides = {}) => describeSourceCapabilities({
  platform: "ios",
  nativePlayback: false,
  peerDiagnostic: false,
  mediaOrigin: owned,
  explicitMediaOrigin: true,
  ...overrides,
});

test("iOS zero normalized rows explain transport limits rather than claim provider has no results", () => {
  const mode = preview();
  assert.equal(mode.native, false);
  assert.match(mode.title, /iPhone/);
  assert.match(mode.description, /normalized source list/);
  assert.match(mode.description, /direct HTTPS MP4/);
  assert.match(mode.description, /BitTorrent.*not supported/);
  assert.match(mode.peerDescription, /Expo Go/);
  const state = emptySourceState(mode, { enabled: 1, unavailable: 0 });
  assert.match(state.description, /Unsupported transports can be absent/);
  assert.match(state.description, /does not prove/);
  assert.match(mode.nextStep, /authorized non-redirecting HTTPS MP4/);
});

test("native peer diagnostic and real-title transport are independent capabilities", () => {
  const diagnostic = preview({ peerDiagnostic: true });
  assert.equal(diagnostic.native, false, "diagnostic-only module does not enable native playback");
  assert.match(diagnostic.peerDescription, /does not enable real-title/);
  const ios = preview({ peerDiagnostic: true, nativePlayback: true });
  assert.equal(ios.native, true, "explicit native capability flag enables the MP4 route");
  assert.match(ios.title, /verified MP4 preview/);
  assert.match(ios.description, /peer-source playback.*not supported/);
  const native = preview({ platform: "android", nativePlayback: true, peerDiagnostic: true });
  assert.equal(native.native, true);
  assert.match(native.title, /Native Android/);
  assert.match(emptySourceState(native, { enabled: 1, unavailable: 0 }).description, /native resolver/);
  const androidLimited = preview({ platform: "android", peerDiagnostic: true });
  assert.equal(androidLimited.native, false);
  assert.match(androidLimited.title, /limited preview/);
});

test("no enabled provider, zero results and returned but unavailable rows have distinct states", () => {
  const mode = preview();
  assert.match(emptySourceState(mode, { enabled: 0, unavailable: 0 }).title, /No streaming provider enabled/);
  assert.match(emptySourceState(mode, { enabled: 1, unavailable: 0 }).title, /No compatible sources returned/);
  assert.match(emptySourceState(mode, { enabled: 1, unavailable: 2 }).description, /Results were returned/);
});

test("build-specific trusted origin guidance never discloses the origin or rejected credentials", () => {
  const bad = "https://user:private-token@owned-media.example.invalid";
  const badMode = preview({ mediaOrigin: bad });
  assert.match(badMode.configuration, /missing or invalid/);
  assert.doesNotMatch(JSON.stringify(badMode), /private-token|owned-media\.example/);
  const defaultMode = preview({ explicitMediaOrigin: false });
  assert.match(defaultMode.configuration, /defaults to the trusted account host/);
  assert.doesNotMatch(JSON.stringify(defaultMode), /owned-media\.example/);
});

test("original owned HTTPS MP4 remains eligible only on the existing trusted host; Kids never receive results", () => {
  // Reserved synthetic hosts: no network access, no remote asset download.
  const url = owned + "/original-silent-sample.mp4";
  const rows = [
    { provider: "Owned clip", name: "Original silent sample", kind: "https", url },
    { provider: "Owned clip", name: "Other host", kind: "https", url: "https://other.example.invalid/original.mp4" },
    { provider: "Owned clip", name: "Adaptive sample", kind: "https", url: owned + "/original.m3u8" },
  ];
  const result = mobileSources(rows, owned, false);
  assert.equal(result[0].url, url);
  assert.ok(result.slice(1).every((row) => !row.url && row.reason));
  assert.deepEqual(mobileSources(rows, owned, true), []);
});

test("provider labels do not expose manifest or signed-link credentials in the compatibility UI", () => {
  const raw = [{
    enabled: true,
    origin: "https://provider.example.invalid/private?token=secret",
    manifest: { name: "Token=private", resources: ["stream"], needsConfig: true, platforms: ["android"] },
  }];
  assert.deepEqual(enabledProviderInfo(raw, "ios"), [{
    name: "Configured provider",
    desktopConfigRequired: true,
    desktopOnlyPlatform: true,
  }]);
  const rows = [{
    provider: "https://provider.example.invalid/private?token=secret",
    name: "Bearer secret",
    detail: "https://owned-media.example.invalid/sample.mp4?token=secret",
    kind: "https",
    url: owned + "/original-silent-sample.mp4",
  }];
  const [result] = mobileSources(rows, owned, false);
  assert.deepEqual([result.provider, result.name, result.detail], ["Configured provider", "Configured provider", ""]);
  assert.equal(result.url, rows[0].url);
});
