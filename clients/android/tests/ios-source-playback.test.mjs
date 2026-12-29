// SPDX-License-Identifier: GPL-3.0-or-later
import test from "node:test";
import assert from "node:assert/strict";
import { installations, providerSources, streamQuery } from "../src/sources.ts";
import { playbackCapability } from "../src/peerCapability.ts";

const query = streamQuery("tmdb:movie:42", "tt1234567");
const fixture = {
  enabled: true,
  origin: "https://owned-provider.example.invalid/manifest.json",
  manifest: { id: "org.owned.example", name: "Owned original fixtures", resources: ["stream"], platforms: ["ios"], types: ["movie"] },
};

test("native iOS selects only enabled adult profile installations that allow iOS", () => {
  assert.equal(installations([fixture], query, false, "ios")[0].reason, undefined);
  assert.ok(installations([fixture], query, false, "android")[0].reason);
  assert.deepEqual(installations([fixture], query, true, "ios"), []);
  assert.deepEqual(installations([{ ...fixture, enabled: false }], query, false, "ios"), []);
});

test("iOS native source candidates are only authorized HTTPS MP4, not alternate transports", () => {
  const [addon] = installations([fixture], query, false, "ios");
  const direct = "https://owned-media.example.invalid/original-silent-sample.mp4";
  const rows = [
    { url: direct },
    { url: "https://owned-media.example.invalid/original.m3u8" },
    { url: "https://owned-media.example.invalid/original.mkv" },
    { url: "https://owned-media.example.invalid/original.mpd" },
    { url: "https://owned-media.example.invalid/extensionless" },
    { url: direct, behaviorHints: { proxyHeaders: {} } },
    { url: direct, drm: true },
    { url: "https://127.0.0.1/original.mp4" },
    { url: "http://owned-media.example.invalid/original.mp4" },
    { url: "https://user:secret@owned-media.example.invalid/original.mp4" },
    { infoHash: "0".repeat(40) },
  ];
  const result = providerSources(rows, addon, false, "ios");
  assert.deepEqual(result[0].play, { kind: "https", target: direct });
  for (const row of rows.slice(1)) {
    const rejected = providerSources([row], addon, false, "ios");
    assert.ok(rejected.length > 0);
    assert.ok(rejected.every(candidate => candidate.reason && !candidate.play && !candidate.url));
  }
  assert.deepEqual(providerSources(rows, addon, true, "ios"), []);
  assert.doesNotMatch(JSON.stringify(result.slice(1)), /user:secret/);
});

test("native iOS JS boundary accepts only a capability returned from native playback", () => {
  assert.equal(playbackCapability("http://127.0.0.1:41889/" + "a".repeat(64)), "http://127.0.0.1:41889/" + "a".repeat(64));
  assert.throws(() => playbackCapability("https://owned-media.example.invalid/original.mp4"));
});
