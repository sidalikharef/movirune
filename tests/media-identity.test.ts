import test from "node:test";
import assert from "node:assert/strict";
import { canonicalMediaIdentity } from "../apps/desktop/src/mediaIdentity.ts";

test("canonical media identity resolves parent series and episode coordinates", () => {
  assert.deepEqual(canonicalMediaIdentity("tmdb:tv:73223:s2:e3"), {
    provider: "tmdb", parentId: "tmdb:tv:73223", kind: "tv", number: 73223, season: 2, episode: 3,
  });
  assert.deepEqual(canonicalMediaIdentity("tmdb:movie:1003596"), {
    provider: "tmdb", parentId: "tmdb:movie:1003596", kind: "movie", number: 1003596, season: undefined, episode: undefined,
  });
  assert.equal(canonicalMediaIdentity("tt1234567:s1:e2").parentId, "tt1234567");
  assert.equal(canonicalMediaIdentity("addon:abcdef:series:tt1:s2:e4").kind, "tv");
  assert.equal(canonicalMediaIdentity("local:abc").provider, "local");
  assert.equal(canonicalMediaIdentity("anime:42:s1:e1").provider, "anime");
});
