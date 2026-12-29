import assert from "node:assert/strict";
import test from "node:test";
import {
  approvedVideo,
  artwork,
  trustedOrigin,
  type ResolvedSource,
} from "../apps/vidaa/src/api";
const origin = "https://media.example.invalid";
const source: ResolvedSource = {
  provider: "fixture",
  name: "authorized fixture",
  kind: "https",
  transport: "progressive",
  url: origin + "/authorized.mp4",
};
test("VIDAA requires an explicitly configured exact HTTPS MP4 origin", () => {
  assert.equal(approvedVideo(source, origin), source.url);
  assert.equal(approvedVideo(source, ""), undefined);
  for (const url of [
    "http://media.example.invalid/authorized.mp4",
    "https://media.example.invalid.evil.invalid/test.mp4",
    "https://u:p@media.example.invalid/test.mp4",
    origin + "/test.m3u8",
    origin + "/test.mp4#x",
  ])
    assert.equal(approvedVideo({ ...source, url }, origin), undefined);
  assert.equal(approvedVideo({ ...source, kind: "p2p" }, origin), undefined);
  assert.equal(
    approvedVideo({ ...source, transport: "hls" }, origin),
    undefined,
  );
  assert.throws(() => trustedOrigin("http://remote.invalid"));
  assert.throws(() => trustedOrigin(origin + "/path"));
  assert.equal(trustedOrigin("http://localhost:8080"), "http://localhost:8080");
  assert.equal(
    artwork("https://image.tmdb.org/t/p/w500/fixture.jpg"),
    "https://image.tmdb.org/t/p/w500/fixture.jpg",
  );
  assert.equal(
    artwork("https://image.tmdb.org.evil.invalid/fixture.jpg"),
    undefined,
  );
});

import {
  mediaIdentity,
  watchIdentity,
  progressValue,
  nextChange,
  entryKey,
} from "../apps/vidaa/src/library";
test("TV library uses the same profile revision and episode identity as desktop", () => {
  assert.deepEqual(mediaIdentity("tmdb:tv:12:s2:e4"), {
    parent: "tmdb:tv:12",
    kind: "tv",
    id: 12,
    season: 2,
    episode: 4,
  });
  assert.equal(mediaIdentity("https://example.invalid/video"), undefined);
  assert.equal(
    watchIdentity("tmdb:tv:12", { Season: 2, Number: 4 }),
    "tmdb:tv:12:s2:e4",
  );
  assert.deepEqual(progressValue(12.9, 90.7, false, "tmdb:tv:12"), {
    position: 12,
    duration: 90,
    completed: false,
    series: "tmdb:tv:12",
  });
  assert.equal(progressValue(10, Infinity, false), undefined);
  const entries = new Map([
    [
      entryKey("favorite", "tmdb:movie:1"),
      {
        item: "tmdb:movie:1",
        kind: "favorite" as const,
        value: null,
        revision: 7,
        updated: "2026-01-01",
      },
    ],
  ]);
  assert.equal(
    nextChange(entries, { kind: "favorite", item: "tmdb:movie:1" }, "fixture")
      .base,
    7,
  );
});
