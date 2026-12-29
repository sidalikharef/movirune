/* SPDX-License-Identifier: GPL-3.0-or-later */
import {test} from "node:test";
import assert from "node:assert/strict";
import {nativeCatalog} from "../src/native-catalog.ts";
import {playbackCapability} from "../src/peerCapability.ts";
const profile={id:"owner",name:"Fixture",avatar:"space",locked:false,max_age:18};
const target={item:"tmdb:tv:7:s2:e3",imdb:"tt1234567",title:"Original fixture"};
const addon={enabled:true,origin:"https://fixture.example.invalid/config/manifest.json",manifest:{id:"fixture",name:"Owned media",resources:["stream"],types:["series"],idPrefixes:["tt"],needsConfig:false}};
const signal=()=>new AbortController().signal;
test("native lookup follows account-enabled compatible manifest and episode id",async()=>{
 const calls=[];const r=await nativeCatalog({addons:async id=>{assert.equal(id,"owner");return [addon,{...addon,enabled:false}];}},profile,target,async url=>{calls.push(url);return [{name:"Owned sample",url:"https://media.example.invalid/sample.mp4"},{name:"Owned peer fixture",infoHash:"a".repeat(40),fileIdx:2},{name:"Unsupported",url:"http://private.invalid/sample.mp4"}];},signal());
 assert.equal(calls.length,1);assert.equal(calls[0],"https://fixture.example.invalid/config/stream/series/tt1234567%3A2%3A3.json");
 assert.deepEqual(r.sources.filter(s=>s.play).map(s=>s.play.kind),["https","torrent"]);assert.equal(r.sources[1].play.index,2);assert.ok(r.sources[2].reason);
});
test("no lookup for kids, disabled or needs-config provider; no arbitrary manifest override",async()=>{
 let calls=0;const client={addons:async()=>[addon]},fetch=async()=>{calls++;return [];};
 assert.equal((await nativeCatalog(client,{...profile,system_kind:"kids"},target,fetch,signal())).state,"restricted");
 const r=await nativeCatalog({addons:async()=>[{...addon,manifest:{...addon.manifest,needsConfig:true}}]},profile,target,fetch,signal());assert.match(r.sources[0].reason,/desktop/);assert.equal(calls,0);
});
test("lookup errors are distinguishable and no internal URL is rendered",async()=>{
 const r=await nativeCatalog({addons:async()=>[addon]},profile,target,async()=>{throw Error("private");},signal());assert.equal(r.state,"unavailable");assert.equal(r.sources[0].play,undefined);assert.ok(!JSON.stringify(r).includes("private"));
});
test("native player accepts only capability URL, not arbitrary remote or LAN addresses",()=>{
 const token="a".repeat(32);assert.equal(playbackCapability("http://127.0.0.1:4567/"+token+"/video.mp4"),"http://127.0.0.1:4567/"+token+"/video.mp4");
 for(const invalid of ["https://media.example.invalid/clip.mp4","http://192.168.1.1:4567/"+token+"/video.mp4","http://127.0.0.1:4567/bad/video.mp4"])assert.throws(()=>playbackCapability(invalid));
});
