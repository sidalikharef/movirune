// SPDX-License-Identifier: GPL-3.0-or-later
import assert from "node:assert/strict";
import test from "node:test";
import {
  installations,
  providerSources,
  resourceURL,
  streamQuery,
  transportLabel,
} from "../src/sources.ts";
import { playbackCapability } from "../src/peerCapability.ts";

const query = streamQuery("tmdb:tv:42:s2:e5", "tt1234567");
const installed = {
  enabled: true,
  origin: "https://provider.invalid/manifest.json",
  manifest: {
    name: "Test",
    id: "org.test",
    resources: ["stream"],
    resourceSpecs: [{ name: "stream", types: ["series"], idPrefixes: ["tt"] }],
  },
};
const [addon] = installations([installed], query, false);
test("profile isolation, platform, type, ID and secure configuration", () => {
  assert.deepEqual(installations([installed], query, true), []);
  assert.deepEqual(
    installations([{ ...installed, enabled: false }], query, false),
    [],
  );
  assert.deepEqual(addon.ids, ["tt1234567:2:5"]);
  assert.equal(
    resourceURL(addon, null, "series", addon.ids[0]),
    "https://provider.invalid/stream/series/tt1234567%3A2%3A5.json",
  );
  assert.throws(() => resourceURL(addon, null, "series", "tt1234567:2:6"));
  const disabled = installations(
    [
      {
        ...installed,
        manifest: { ...installed.manifest, platforms: ["linux"] },
      },
    ],
    query,
    false,
  )[0];
  assert.ok(disabled.reason);
  assert.deepEqual(
    providerSources([{ url: "https://media.invalid/a.mp4" }], disabled, false),
    [],
  );
  const configured = { ...addon, needsConfig: true };
  assert.throws(() => resourceURL(configured, null, "series", addon.ids[0]));
  for (const bad of [
    "https://another.invalid/manifest.json",
    "https://user@provider.invalid/manifest.json",
    "https://provider.invalid/other",
    "http://provider.invalid/manifest.json",
  ])
    assert.throws(() => resourceURL(configured, bad, "series", addon.ids[0]));
  assert.equal(
    resourceURL(
      configured,
      "https://provider.invalid/config=abc/manifest.json?key=123",
      "series",
      addon.ids[0],
    ),
    "https://provider.invalid/config=abc/stream/series/tt1234567%3A2%3A5.json?key=123",
  );
});
test("distinct signed, adaptive, progressive and indexed torrent sources", () => {
  const infoHash = "a".repeat(40);
  const rows = [
    "movie.mp4",
    "show.mkv",
    "web.webm",
    "main.m3u8",
    "main.mpd",
    "resolve?signature=test",
  ].map((path) => ({
    url: "https://media.invalid/" + path,
    quality: "1080p",
    language: "en",
  }));
  rows.push(
    { infoHash, fileIdx: 2 },
    { infoHash, fileIdx: 3 },
    { infoHash, fileIdx: 3 },
  );
  assert.deepEqual(providerSources(rows, addon, true), []);
  const out = providerSources(rows, addon, false);
  assert.equal(out.length, 8);
  assert.ok(out.every((r) => r.play && !r.url));
  assert.match(out[0].detail, /1080p.*en/);
  assert.match(transportLabel(out[3].play), /HLS/);
  assert.match(transportLabel(out[4].play), /DASH/);
  assert.deepEqual(out[6].play, {
    kind: "torrent",
    target: infoHash,
    index: 2,
  });
});
test("unavailable results never become media and do not display links", () => {
  const unsafe = [
    "http://media.invalid/a.mp4",
    "https://127.0.0.1/video",
    "https://media.local/v",
    "https://u:p@media.invalid/show",
    "https://media.invalid:444/hls",
    "file:///sdcard/v",
  ].map((url) => ({ url, title: "https://private.invalid/token" }));
  unsafe.push(
    { infoHash: "short" },
    { infoHash: "a".repeat(40), fileIdx: -1 },
    { externalUrl: "https://media.invalid/a" },
    { ytId: "abc" },
    { url: "https://media.invalid/x", behaviorHints: { proxyHeaders: {} } },
    { url: "https://media.invalid/x", drm: true },
  );
  const result = providerSources(unsafe, addon, false);
  assert.ok(result.length >= 6);
  assert.ok(result.every((r) => r.reason && !r.play && !r.url && !r.detail));
});
test("only native playback capabilities reach the player", () => {
  const base = "http://127.0.0.1:5555/" + "b".repeat(32);
  for (const url of [
    base + "a".repeat(32),
    base + "/master.mpd",
    base + "/master.m3u8",
    base + "/video.webm",
    base + "/video.mkv",
  ])
    assert.equal(playbackCapability(url), url);
  for (const url of [
    base,
    base + "/master.mpd?x",
    base + "/video.avi",
    "https://media.invalid/x.mp4",
    base.replace("5555", "70000") + "/video.mp4",
  ])
    assert.throws(() => playbackCapability(url));
});
