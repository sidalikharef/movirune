import test from "node:test";
import assert from "node:assert/strict";
import {streamQuery,mobileSources,enabledStreamProviderNames,enabledProviderInfo} from "../src/sources.ts";
test("synced provider requests distinguish movie and released episode identifiers",()=>{
 assert.deepEqual(streamQuery("tmdb:movie:42","tt1234567"),{type:"movie",ids:["tt1234567","tmdb:movie:42"]});
 assert.deepEqual(streamQuery("tmdb:tv:42:s2:e5","tt1234567"),{type:"series",ids:["tt1234567:2:5","tmdb:tv:42:2:5"]});
 assert.equal(streamQuery("tmdb:tv:42"),null);
 assert.equal(streamQuery("malformed"),null);
});
test("mobile source list only grants direct authorized same-origin MP4; Kids never receive sources",()=>{
 const rows=[{provider:"Fixture",name:"Direct",kind:"https",url:"https://owned.example.invalid/film.mp4"},{provider:"Fixture",name:"Other",kind:"https",url:"https://unknown.example.invalid/x.mp4"},{provider:"Fixture",name:"Playlist",kind:"https",url:"https://owned.example.invalid/live.m3u8"},{provider:"Fixture",name:"Unsupported",kind:"info"}];
 const results=mobileSources(rows,"https://owned.example.invalid",false);
 assert.equal(results[0].url,rows[0].url);
 assert.ok(results.slice(1).every(x=>!x.url&&x.reason));
 assert.ok(mobileSources(rows,"",false).every(x=>!x.url));
 assert.deepEqual(mobileSources(rows,"https://owned.example.invalid",true),[]);
 assert.equal(mobileSources([rows[0],rows[0]],"https://owned.example.invalid",false).length,1);
});

test("profile provider view lists only enabled streaming providers and discards sensitive origins",()=>{
 assert.deepEqual(enabledStreamProviderNames([{enabled:true,manifest:{name:"Fixture",resources:["stream"]},origin:"https://example.invalid/private"},{enabled:false,manifest:{name:"Disabled",resources:["stream"]}},{enabled:true,manifest:{name:"Metadata only",resources:["meta"]}}]),["Fixture"]);
 assert.throws(()=>enabledStreamProviderNames({}));
});

test("provider diagnostics disclose neither the profile URL nor local credentials",()=>{
 assert.deepEqual(enabledProviderInfo([{enabled:true,origin:"https://private.example.invalid/secret",manifest:{name:"Fixture",resources:["stream"],platforms:["linux"],needsConfig:true}},{enabled:true,manifest:{name:"Another",resources:["stream"],platforms:["ios"]}}],"ios"),[{name:"Fixture",desktopConfigRequired:true,desktopOnlyPlatform:true},{name:"Another",desktopConfigRequired:false,desktopOnlyPlatform:false}]);
});
