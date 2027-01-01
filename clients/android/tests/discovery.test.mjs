import test from "node:test";
import assert from "node:assert/strict";
import {buildDiscoverQueries,defaultDiscoverFilters,groupSearchPeople,groupSearchResults,visibleSearchSections} from "../src/discovery.ts";
import {Client} from "../src/api.ts";
const item=(id,Name,extra={})=>({id,Name,Date:"2024-01-01",Language:"en",Rating:8,Popularity:100,Genres:["Drama"],...extra});
test("smart filters combine metadata fields for the phone API contract",()=>{
 const korean=buildDiscoverQueries({...defaultDiscoverFilters,type:"movie",genres:[53],originalLanguage:"ko",decade:2020},"en",2);
 assert.equal(korean.length,1);
 assert.equal(korean[0].from,"2020-01-01");
 assert.deepEqual(korean[0].genres,[53]);
 assert.equal(korean[0].originalLanguage,"ko");
 assert.equal(korean[0].page,2);
 const anime=buildDiscoverQueries({...defaultDiscoverFilters,type:"anime"},"en");
 assert.deepEqual(anime.map(query=>query.kind),["tv","movie"]);
});
test("search automatically groups exact matches and hides empty categories",()=>{
 const sections=groupSearchResults([
  item("tmdb:tv:2","Steins;Gate 0",{Anime:true,Language:"ja",Genres:["Animation"]}),
  item("tmdb:tv:1","Steins;Gate",{Anime:true,Language:"ja",Genres:["Animation"],Rating:9}),
  item("tmdb:movie:3","Steins;Gate: The Movie",{Anime:true,Language:"ja",Genres:["Animation"]}),
  item("tmdb:tv:4","Steins;Gate: OVA",{Anime:true,Language:"ja",Genres:["Animation"]}),
 ],"Steins;Gate");
 assert.equal(sections[0].id,"animeSeries");
 assert.equal(sections[0].items[0].item.Name,"Steins;Gate");
 assert.ok(sections.some(section=>section.id==="animeMovies"));
 assert.ok(sections.some(section=>section.id==="animeSpecials"));
 assert.equal(sections.some(section=>section.id==="tv"),false);
 assert.equal(visibleSearchSections(sections,"movies").every(section=>section.id==="movies"||section.id==="animeMovies"),true);
 assert.equal(groupSearchPeople([],"Steins;Gate"),null);
 assert.equal(groupSearchPeople([{id:"tmdb:person:1",name:"John Smith"}],"John")?.items[0].item.name,"John Smith");
});
test("phone home, discovery collections, people and feedback use account API contracts",async()=>{
 let calls=[];
 const transport=async(url,opts)=>{calls.push({path:new URL(url).pathname,method:opts.method,body:opts.body?JSON.parse(opts.body):null,auth:opts.headers.Authorization});if(url.endsWith("/login"))return new Response(JSON.stringify({access:"token",refresh:"refresh"}),{status:200});return new Response(JSON.stringify({}),{status:200});};
 const storage={get:async()=>null,set:async()=>{},remove:async()=>{}};
 const api=new Client("https://api.example.invalid",storage,transport);
 await api.login("user@example.invalid","secret-long-password",false);
 await api.home("profile",{language:"en",locale:"fr"});
 await api.homeShelf("profile","recommended-for-you",{language:"en"});
 await api.discoverCollections("profile",{locale:"ar"});
 await api.people("profile",{language:"en"});
 await api.feedback("profile",{item:"tmdb:movie:1",signal:"not_interested"});
 const paths=calls.map(call=>call.path);
 for(const expected of ["/v1/profiles/profile/home","/v1/profiles/profile/discover/collections","/v1/profiles/profile/people","/v1/profiles/profile/recommendations/feedback"])assert.ok(paths.includes(expected),expected);
 assert.ok(calls.some(call=>call.path.endsWith("/home")&&call.body===null));
 assert.deepEqual(calls.at(-1).body,{item:"tmdb:movie:1",signal:"not_interested"});
});
