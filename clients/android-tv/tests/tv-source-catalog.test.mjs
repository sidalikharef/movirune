/* SPDX-License-Identifier: GPL-3.0-or-later */
import assert from "node:assert/strict";
import test from "node:test";
import { loadTVSourceCatalog, authorizedTVSources } from "../src/tv-policy.ts";
const adult={id:"adult",name:"Fixture",avatar:"orbit",locked:false,max_age:18};
const target={item:"tmdb:movie:99",imdb:"tt1234567",title:"Owned fixture"};
const host="https://media.example.invalid",url=host+"/fixture.mp4";
const provider=[{enabled:true,manifest:{name:"Fixture source",resources:["stream"]}}];
const signal=new AbortController().signal;
test("source query does not depend on the player host and never displays raw links",async()=>{
 const calls=[];
 const client={addons:async (id)=>{calls.push(id);return provider;},streams:async (id,type,item)=>{calls.push([id,type,item]);return [{kind:"https",provider:"Fixture source",name:"Owned example",url},{kind:"info",provider:"Fixture source",name:"Not a video",detail:"https://not-displayed.example.invalid/token"}];}};
 const result=await loadTVSourceCatalog(client,adult,target,"",signal);
 assert.deepEqual(calls,["adult",["adult","movie","tt1234567"],["adult","movie","tmdb:movie:99"]]);
 assert.equal(result.state,"results");assert.equal(result.sources.length,2);assert.equal(result.sources.filter(x=>x.url).length,0);
 assert.match(result.sources[0].reason,/no authorized TV media origin/i);
 assert.match(result.sources[1].reason,/information only/i);
 assert.ok(!JSON.stringify(result).includes("not-displayed"));
 const play=await loadTVSourceCatalog(client,adult,target,host,signal);
 assert.equal(play.sources.filter(x=>x.url).length,1);assert.equal(play.sources[0].url,url);
});
test("account state, failure, empty and partial results are distinguishable",async()=>{
 let requests=0;
 const unavailable={addons:async()=>{throw Error("sensitive");},streams:async()=>{requests++;}};
 assert.equal((await loadTVSourceCatalog(unavailable,adult,target,host,signal)).state,"unavailable");
 assert.equal(requests,0);
 assert.equal((await loadTVSourceCatalog(unavailable,{...adult,max_age:12},target,host,signal)).state,"restricted");
 const none={addons:async()=>[],streams:async()=>{requests++;return [];}};
 assert.equal((await loadTVSourceCatalog(none,adult,target,host,signal)).state,"no-providers");
 assert.equal(requests,0);
 const empty={addons:async()=>provider,streams:async()=>[]};
 assert.equal((await loadTVSourceCatalog(empty,adult,target,host,signal)).state,"no-results");
 const partial={addons:async()=>provider,streams:async(_id,_type,item)=>{if(item.startsWith("tt"))throw Error("failed");return [{kind:"https",name:"Fixture",url}];}};
 const result=await loadTVSourceCatalog(partial,adult,target,host,signal);
 assert.equal(result.state,"partially-unavailable");assert.equal(result.errors,1);assert.equal(result.sources[0].url,url);
 const cancel=new AbortController();cancel.abort();
 await assert.rejects(loadTVSourceCatalog(empty,adult,target,host,cancel.signal));
});
test("only exact public-host progressive MP4 route is offered",()=>{
 const rows=authorizedTVSources([
  {kind:"https",url},{kind:"https",url:"https://media.example.invalid.evil.invalid/fixture.mp4"},
  {kind:"https",url:host+"/fixture.mp4?secret=hidden"},
  {kind:"https",url:host+"/fixture.m3u8"},
  {kind:"https",url,transport:"hls"},
  {kind:"https",url:"https://10.0.0.1/fixture.mp4"},
  {kind:"torrent",url:"magnet:?xt=not-a-media-link"}
 ],host,adult);
 assert.equal(rows.filter(r=>r.url).length,1);
 assert.ok(!JSON.stringify(rows).includes("secret=hidden"));
});
