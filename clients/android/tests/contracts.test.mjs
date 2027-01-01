import test from "node:test";
import assert from "node:assert/strict";
import {art,authorizedMedia,isProgress,mediaIdentity,safeOrigin} from "../src/contracts.ts";
import {Client} from "../src/api.ts";
const origin="https://api.example.invalid";
function memory(){let value=null;return{get:async()=>value,set:async v=>{value=v;},remove:async()=>{value=null;}};}
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json"}});
test("metadata paths, progress, and exact approved MP4 origin fail closed",()=>{
 assert.deepEqual(mediaIdentity("tmdb:tv:12:s2:e3"),{kind:"tv",id:12,season:2,episode:3,parent:"tmdb:tv:12"});
 assert.equal(mediaIdentity("tmdb:movie:12:s2:e3"),null);
 assert.equal(art("/poster.jpg"),"https://image.tmdb.org/t/p/w342/poster.jpg");
 assert.equal(art("https://unknown.invalid/foo.jpg"),undefined);
 assert.ok(isProgress({position:4,duration:10,completed:false}));assert.equal(isProgress({position:11,duration:10,completed:false}),false);
 assert.equal(authorizedMedia("https://media.example.invalid/my-file.mp4","https://media.example.invalid",true,false),"https://media.example.invalid/my-file.mp4");
 for(const url of ["http://media.example.invalid/movie.mp4","https://other.invalid/movie.mp4","https://media.example.invalid/movie.m3u8","https://user:secret@media.example.invalid/movie.mp4","https://media.example.invalid/movie.mp4#x","file:///movie.mp4"])assert.throws(()=>authorizedMedia(url,"https://media.example.invalid",true,false));
 assert.throws(()=>authorizedMedia("https://media.example.invalid/a.mp4","https://media.example.invalid",true,true));
 assert.throws(()=>authorizedMedia("https://media.example.invalid/a.mp4","https://media.example.invalid",false,false));
 assert.throws(()=>safeOrigin("http://10.0.2.2:8080"));assert.equal(safeOrigin("http://10.0.2.2:8080",true),"http://10.0.2.2:8080");
});
test("login stores refresh only, rotates concurrent 401 once, and logout clears state",async()=>{
 const storage=memory();let refreshes=0,seen=[];
 const transport=async(url,opts)=>{const path=new URL(url).pathname;seen.push([path,opts.headers.Authorization]);if(path.endsWith("/login"))return json({access:"access1",refresh:"refresh1"});if(path.endsWith("/refresh")){refreshes++;assert.equal(JSON.parse(opts.body).refresh,"refresh1");assert.equal(opts.headers.Authorization,undefined);return json({access:"access2",refresh:"refresh2"});}if(path.endsWith("/profiles"))return opts.headers.Authorization==="Bearer access1"?json({error:"expired"},401):json([{id:"profile"}]);if(path.endsWith("/logout"))return json({ok:true});throw Error("Unexpected endpoint");};
 const api=new Client(origin,storage,transport);await api.login("fixture@example.invalid","fixture-password",true);assert.equal(await storage.get(),"refresh1");
 await Promise.all([api.profiles(),api.profiles()]);assert.equal(refreshes,1);assert.equal(await storage.get(),"refresh2");
 await api.logout();assert.equal(await storage.get(),null);await assert.rejects(api.profiles());
 assert.ok(seen.every(([path])=>path.startsWith("/v1/")));
});
test("Kids entry can clear persisted refresh without dropping current in-memory session",async()=>{
 const storage=memory();const api=new Client(origin,storage,async(url)=>url.endsWith("/login")?json({access:"token",refresh:"refresh"}):json([]));
 await api.login("fixture@example.invalid","fixture-password",true);await api.disableRemember();assert.equal(await storage.get(),null);assert.deepEqual(await api.profiles(),[]);
});
test("profile discovery and checkpoint use exact Go API contracts, no media URL",async()=>{
 let sent=[];const api=new Client(origin,memory(),async(url,options)=>{sent.push({path:new URL(url).pathname,body:options.body?JSON.parse(options.body):null});if(url.endsWith("/login"))return json({access:"token",refresh:"refresh"});if(url.includes("/history"))return json({cursor:3,more:false,entries:[{item:"tmdb:movie:1",revision:3,kind:"progress",value:{position:3,duration:10,completed:false}}]});if(url.endsWith("/sync"))return json({revisions:[4]});return json({Items:[],More:false});});
 await api.login("fixture@example.invalid","fixture-password",false);
 await api.discovery("profile",{kind:"tv",feed:"details",id:42,season:2,page:1});
 const entries=await api.entries("profile","history");assert.equal(entries[0].revision,3);
 await api.sync("profile","tmdb:movie:1",3,{position:5,duration:10,completed:false},"unique-key");
 assert.deepEqual(sent.at(-1),{path:"/v1/profiles/profile/sync",body:{changes:[{key:"unique-key",kind:"progress",item:"tmdb:movie:1",base:3,position:5,duration:10,completed:false}]}});
});
test("phone discovery cancels stale search and reports the configured device platform",async()=>{
 let device,requests=0;
 const api=new Client(origin,memory(),async(url,opts)=>{
   if(url.endsWith("/login")){device=JSON.parse(opts.body).device;return json({access:"token",refresh:"refresh"});}
   requests++;
   return new Promise((_,reject)=>opts.signal.addEventListener("abort",()=>reject(new Error("cancelled")),{once:true}));
 },false,"iOS");
 await api.login("fixture@example.invalid","fixture-password",false);
 assert.equal(device,"iOS");
 const controller=new AbortController();
 const pending=api.discovery("profile",{kind:"movie",feed:"search",query:"a",page:1},controller.signal);
 controller.abort();
 await assert.rejects(pending,/cancelled/);
 await assert.rejects(api.discovery("profile",{kind:"tv",feed:"search",query:"b",page:1},controller.signal),/canceled/);
 assert.equal(requests,1);
});
test("watch sources are resolved from the signed-in profile's existing account configuration without changing add-ons",async()=>{
 let requests=[];
 const api=new Client(origin,memory(),async(url,opts)=>{
  if(url.endsWith("/login"))return json({access:"token",refresh:"refresh"});
  requests.push({path:new URL(url).pathname,body:JSON.parse(opts.body),auth:opts.headers.Authorization});
  return json([{provider:"Test provider",name:"Authorized media",kind:"https",url:"https://owned.example.invalid/fixture.mp4"}]);
 });
 await api.login("fixture@example.invalid","fixture-password",false);
 const result=await api.streams("profile","series","tt1234567:1:2");
 assert.equal(result.length,1);
 assert.deepEqual(requests,[{path:"/v1/profiles/profile/community",body:{action:"streams",type:"series",id:"tt1234567:1:2"},auth:"Bearer token"}]);
});
test("selected checkpoint stops as soon as the matching revision is found, including tombstones",async()=>{
 let calls=0;
 const api=new Client(origin,memory(),async(url)=>{
   if(url.endsWith("/login"))return json({access:"token",refresh:"refresh"});
   calls++;const after=Number(new URL(url).searchParams.get("after"));
   assert.ok(url.includes("/sync?"));
   return after===0?json({cursor:10,more:true,entries:[{item:"tmdb:movie:12",kind:"progress",revision:10,value:null}]}):json({cursor:42,more:true,entries:[{item:"tmdb:movie:42",kind:"progress",revision:42,value:null}]});
 });
 await api.login("fixture@example.invalid","fixture-password",false);
 const entry=await api.checkpoint("profile","tmdb:movie:42");
 assert.equal(entry.revision,42);assert.equal(entry.value,null);assert.equal(calls,2);
});
test("absent checkpoint is null only after a complete read, incomplete or malformed reads reject",async()=>{
 let mode="complete",calls=0;
 const api=new Client(origin,memory(),async(url)=>{
   if(url.endsWith("/login"))return json({access:"token",refresh:"refresh"});
   calls++;const after=Number(new URL(url).searchParams.get("after"));
   if(mode==="failure")return json({error:"offline"},503);
   if(mode==="stalled")return json({cursor:after,more:true,entries:[]});
   return json({cursor:after+1,more:mode==="incomplete",entries:[]});
 });
 await api.login("fixture@example.invalid","fixture-password",false);
 assert.equal(await api.checkpoint("profile","tmdb:movie:42"),null);
 mode="stalled";await assert.rejects(api.checkpoint("profile","tmdb:movie:42"),/Invalid checkpoint/);
 mode="failure";await assert.rejects(api.checkpoint("profile","tmdb:movie:42"));
 mode="incomplete";calls=0;await assert.rejects(api.checkpoint("profile","tmdb:movie:42"),/incomplete/);assert.equal(calls,20);
});
test("free registration sends the same display-name and terms policy as desktop",async()=>{
 let sent;
 const storage=memory();
 const api=new Client(origin,storage,async(url,opts)=>{sent={path:new URL(url).pathname,body:JSON.parse(opts.body),auth:opts.headers.Authorization};return json({access:"new-access",refresh:"new-refresh"});});
 await api.register("viewer@example.invalid","correct-horse-battery",true," Viewer Name ");
 assert.equal(sent.path,"/v1/register");
 assert.deepEqual(sent.body,{email:"viewer@example.invalid",password:"correct-horse-battery",device:"Android",name:"Viewer Name",acceptTerms:true});
 assert.equal(sent.auth,undefined);
 assert.equal(await storage.get(),"new-refresh");
});
