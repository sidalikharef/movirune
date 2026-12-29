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

test("Discover and all-title search combine movies and series without forcing a category",()=>{
 const queries=catalogueRequests("all",false,"",1);
 assert.deepEqual(queries.map(q=>[q.kind,q.feed]),[["movie","trending"],["tv","trending"]]);
 assert.ok(catalogueRequests("all",true,"Galaxy",1).every(q=>q.query==="Galaxy"));
});

test("recent catalogue snapshot avoids duplicate fetches and has bounded retention", async()=>{
 const {CatalogueCache}=await import("../src/browse.ts");
 const cache=new CatalogueCache(2,100,2);
 const snapshot={category:"all",query:"",page:1,items:[{id:"tmdb:movie:1",Name:"Test"}],more:true,offset:0,savedAt:1000};
 cache.save("profile-a:Home",snapshot);
 cache.scroll("profile-a:Home",240);
 assert.equal(cache.read("profile-a:Home",1050)?.offset,240);
 assert.equal(cache.read("profile-b:Home",1050),undefined);
 cache.save("profile-a:Search",{...snapshot,query:"title"});
 cache.read("profile-a:Home",1050);
 cache.save("profile-a:Anime",snapshot);
 assert.equal(cache.read("profile-a:Search",1050),undefined);
 assert.equal(cache.read("profile-a:Home",1100),undefined);
 cache.save("profile-a:Movies",{...snapshot,items:[...snapshot.items,...snapshot.items,...snapshot.items]});
 assert.equal(cache.read("profile-a:Movies",1050),undefined);
 cache.discard("profile-a:Anime");
 assert.equal(cache.read("profile-a:Anime",1050),undefined);
 cache.save("profile-a:Home",snapshot);
 const oldScope=cache.scope;
 cache.clear();
 assert.equal(cache.read("profile-a:Home",1050),undefined);
 cache.save("profile-a:Home",snapshot,oldScope);
 assert.equal(cache.read("profile-a:Home",1050),undefined);
 cache.save("profile-a:Home",snapshot,cache.scope);
 cache.scroll("profile-a:Home",900,oldScope);
 cache.discard("profile-a:Home",oldScope);
 assert.equal(cache.read("profile-a:Home",1050)?.offset,0);
});
