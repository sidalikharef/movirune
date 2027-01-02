/* SPDX-License-Identifier: GPL-3.0-or-later */
import {test} from "node:test";
import assert from "node:assert/strict";
import {createTVConnectBridge,tvCapabilities,tvPlayback} from "../src/connectBridge.ts";
test("TV Connect snackbar capabilities stay truthful and bounded",()=>{
 const bridge=createTVConnectBridge();
 assert.equal(tvCapabilities(bridge,false).pause,false);
 bridge.snapshot=tvPlayback({item:"tmdb:movie:1",title:"  Arrival  ",state:"playing",position:10,duration:100,volume:0.5,backdrop:"https://image.tmdb.org/t/p/w780/a.jpg",audioTracks:[{id:1,label:" English ",selected:true},{id:1,label:"dup"}]});
 bridge.handler=async()=>({status:"completed"});
 bridge.capabilities={...bridge.capabilities,pause:true,resume:true,stop:true,volume:true,mute:true};
 const caps=tvCapabilities(bridge,false);
 assert.equal(caps.pause,true);
 assert.equal(caps.seek,false);
 assert.equal(tvCapabilities(bridge,true).pause,false);
 assert.equal(bridge.snapshot.title,"Arrival");
 assert.deepEqual(bridge.snapshot.audioTracks,[{id:1,label:"English",selected:true}]);
 bridge.snapshot=tvPlayback({state:"idle"});
 assert.equal(tvCapabilities(bridge,false).pause,false);
 bridge.snapshot=tvPlayback({state:"error"});
 assert.equal(tvCapabilities(bridge,false).pause,false);
});
test("TV playback strips controls, scripts and oversized values",()=>{
 const snap=tvPlayback({state:"hacked",title:"A\nB",position:Number.NaN,duration:Number.POSITIVE_INFINITY,volume:9,muted:"yes",poster:"https://evil.example/x.jpg",backdrop:"http://image.tmdb.org/t/p/w780/x.jpg"});
 assert.equal(snap.state,"idle");
 assert.equal(snap.title,"A B");
 assert.equal(snap.position,0);
 assert.equal(snap.duration,0);
 assert.equal(snap.volume,1);
 assert.equal(snap.muted,true);
 assert.equal(snap.poster,undefined);
 assert.equal(snap.backdrop,undefined);
});
