import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
test("offline player sample is a small bundled MP4 with fast-start metadata",()=>{
 const clip=readFileSync(new URL("../assets/demo/player-test.mp4",import.meta.url));
 assert.equal(clip.toString("ascii",4,8),"ftyp");
 assert.ok(clip.indexOf(Buffer.from("moov"))<clip.indexOf(Buffer.from("mdat")));
 assert.ok(clip.includes(Buffer.from("avc1")));
 assert.ok(clip.length>1000&&clip.length<128*1024);
});
