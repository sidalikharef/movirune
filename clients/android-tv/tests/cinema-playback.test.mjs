/* SPDX-License-Identifier: GPL-3.0-or-later */
import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {rankSources,sourceStats} from "../src/source-presentation.ts";
import {fractions,loadingLabel,timeLabel} from "../src/playback-display.ts";
const candidate=(key,name,detail,reportedPeers,kind="torrent")=>({key,name,detail,reportedPeers,provider:"Authorized demo",play:kind==="torrent"?{kind,target:"a".repeat(40),index:0}:{kind,target:"https://media.example.invalid/original.mp4"}});
test("advisory sorting uses explicit bounded metadata without inventing peer counts",()=>{
 const uhd=candidate("4k","2160p","Original footage",7);
 const hd=candidate("hd","1080p","Owned video · 👤 54 · 300 MB");
 const sd=candidate("sd","720p","Owned video",100);
 const direct=candidate("direct","1080p","Direct licensed sample",undefined,"https");
 const blocked={key:"blocked",name:"4320p",detail:"",provider:"demo",reason:"unavailable",reportedPeers:999};
 const rows=[uhd,blocked,hd,direct,sd];
 assert.deepEqual(sourceStats(hd),{resolution:1080,peers:54,size:"300 MB"});
 assert.equal(sourceStats(direct).peers,null);
 assert.equal(sourceStats(candidate("bad","test","👤 9999999",9999999)).peers,null);
 assert.deepEqual(rankSources(rows,"peers").map(r=>r.key),["sd","hd","4k","direct","blocked"]);
 assert.deepEqual(rankSources(rows,"balanced").map(r=>r.key),["direct","hd","sd","4k","blocked"]);
 assert.equal(rankSources(rows,"quality")[0].key,"4k");
 assert.deepEqual(rows.map(r=>r.key),["4k","blocked","hd","direct","sd"]);
});
test("fullscreen timeline is bounded and unknown time stays truthful",()=>{
 assert.deepEqual(fractions(30,60,120),{played:25,buffered:50});
 assert.deepEqual(fractions(200,10,100),{played:100,buffered:100});
 assert.deepEqual(fractions(10,20,0),{played:0,buffered:0});
 assert.deepEqual(fractions(NaN,Infinity,30),{played:0,buffered:0});
 assert.equal(timeLabel(3661),"1:01:01");
 assert.equal(timeLabel(NaN),"—");
 assert.equal(loadingLabel("opening",false,false),"Opening source");
 assert.equal(loadingLabel("buffering",false,false),"Waiting for the first video frame");
 assert.equal(loadingLabel("buffering",true,true),"Buffering stalled");
 assert.equal(loadingLabel("ready",true,false),"");
});
test("inline consent, native fullscreen, and checkpoint safeguards retain policy",()=>{
 const screens=readFileSync(new URL("../src/Screens.tsx",import.meta.url),"utf8");
 const peer=readFileSync(new URL("../src/PeerTVPlayer.tsx",import.meta.url),"utf8");
 const chrome=readFileSync(new URL("../src/CinemaPlayer.tsx",import.meta.url),"utf8");
 const native=readFileSync(new URL("../../android/modules/movirune-transport/android/src/main/java/expo/modules/movirunetransport/MoviruneTransportModule.kt",import.meta.url),"utf8");
 assert.match(screens,/Selecting a Play action confirms you own or have permission/);
 assert.match(screens,/if\(!adultPlayback\(profile\)\|\|\(!row\.play&&!row\.url\)\)return/);
 assert.doesNotMatch(screens,/Alert\.alert\("Confirm playback"/);
 assert.match(peer,/customControls=\{true\}/);
 assert.match(peer,/if\(e\.firstFrame&&\(e\.state==="ready"\|\|e\.ended\)&&Number\.isSafeInteger/);
 assert.match(peer,/pending\.current\?\?=\{progress:latest\.current,key:Crypto\.randomUUID\(\)\}/);
 assert.match(chrome,/useTVEventHandler/);
 assert.match(chrome,/IDLE_MS=4000,STALL_MS=22000/);
 assert.match(native,/view\.source = value\.takeIf \{ it == current \}/);
});
