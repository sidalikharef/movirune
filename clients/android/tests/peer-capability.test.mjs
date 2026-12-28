import test from "node:test";
import assert from "node:assert/strict";
import {peerCapability} from "../src/peerCapability.ts";
test("native player URL is strictly a tokenized IPv4 loopback capability",()=>{
 const token="a".repeat(32),good="http://127.0.0.1:43210/"+token+"/video.mp4";
 assert.equal(peerCapability(good),good);
 for(const invalid of [
  "https://example.org/video.mp4","http://localhost:43210/"+token+"/video.mp4",
  "http://127.0.0.1:65536/"+token+"/video.mp4",good+"?x=1",good+"#x",
  "http://127.0.0.1:43210/short/video.mp4","http://127.0.0.1:43210/"+token+"/../video.mp4",
  "http://user@127.0.0.1:43210/"+token+"/video.mp4",null
 ]) assert.throws(()=>peerCapability(invalid),/Invalid native player address/);
});
