import test from "node:test";
import assert from "node:assert/strict";
import { catalogueRequests, combinePages, appendUnique } from "../src/browse.ts";
test("movie and series discovery use the current Go API contract", () => {
  assert.deepEqual(catalogueRequests("movies", false, "", 1), [{kind:"movie", feed:"trending", page:1, language:"en"}]);
  assert.deepEqual(catalogueRequests("series", true, "  Severance  ", 2), [{kind:"tv", feed:"search", query:"Severance", page:2, language:"en"}]);
});
test("anime browses both movie and TV Japanese animation on the real filter contract", () => {
  const requests = catalogueRequests("anime", false, "", 1);
  assert.deepEqual(requests.map(r => r.kind), ["tv", "movie"]);
  assert.ok(requests.every(r => r.feed === "filter" && r.genre === 16 && r.originalLanguage === "ja" && r.language === "en"));
  assert.ok(catalogueRequests("anime", true, "Naruto", 1).every(r => r.feed === "search" && r.query === "Naruto"));
  assert.deepEqual(catalogueRequests("anime", true, "   ", 1), []);
  assert.throws(() => catalogueRequests("movies", false, "", 501));
});
test("anime search keeps only explicit API anime flags; combines feeds and deduplicates", () => {
  const a = {id:"tmdb:tv:1", Name:"Series", Anime:true};
  const b = {id:"tmdb:movie:2", Name:"Movie", Anime:true};
  const c = {id:"tmdb:tv:3", Name:"Not anime"};
  assert.deepEqual(combinePages("anime", [{Items:[a,c], More:false}, {Items:[b,a], More:true}]), {Items:[a,b], More:true});
  assert.deepEqual(appendUnique([a], [a,b,b]), [a,b]);
  assert.deepEqual(combinePages("series", [{Items:[c], More:false}]).Items, [c]);
});
