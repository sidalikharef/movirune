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
