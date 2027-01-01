import test from "node:test";
import assert from "node:assert/strict";
import {buildDiscoverQueries,defaultDiscoverFilters,groupSearchResults,visibleSearchSections} from "../src/shared/discovery.ts";
const item=(id,Name,extra={})=>({id,Name,Date:"2024-01-01",Language:"en",Rating:8,Popularity:100,Genres:["Drama"],...extra});
test("TV smart filters and automatic search grouping match shared contracts",()=>{
 const arabic=buildDiscoverQueries({...defaultDiscoverFilters,type:"movie",genres:[35],originalLanguage:"ar",runtimeMax:100},"ar");
 assert.equal(arabic[0].originalLanguage,"ar");
 assert.equal(arabic[0].runtimeMax,100);
 const sections=groupSearchResults([
  item("tmdb:tv:2","One Piece",{Anime:true,Language:"ja",Genres:["Animation"]}),
  item("tmdb:movie:3","One Piece Film: Red",{Anime:true,Language:"ja",Genres:["Animation"]}),
  item("tmdb:movie:4","A Different Film"),
 ],"One Piece");
 assert.equal(sections[0].id,"animeSeries");
 assert.equal(sections[0].items[0].item.Name,"One Piece");
 assert.ok(sections.some(section=>section.id==="animeMovies"));
 assert.equal(sections.some(section=>section.id==="animeSpecials"),false);
 assert.equal(visibleSearchSections(sections,"anime").length,2);
 assert.equal(visibleSearchSections(sections,"people").length,0);
});
