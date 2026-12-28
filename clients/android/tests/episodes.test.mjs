import test from "node:test";
import assert from "node:assert/strict";
import {initialSeason,episodeGroups} from "../src/episodes.ts";
test("initial season prefers a released regular season and doesn't invent episodes",()=>{
 assert.equal(initialSeason([{Season:0,EpisodeCount:3},{Season:2,EpisodeCount:8,Date:"2027-01-01"},{Season:1,EpisodeCount:8,Date:"2025-01-01"}],"2026-12-28"),1);
 assert.equal(initialSeason([{Season:1,EpisodeCount:0}],"2026-12-28"),null);
});
test("release filtering allows only real dated released episodes and shows one next upcoming",()=>{
 const ep=(Number,Date,ID=Number)=>({Season:1,Number,ID,Date});
 const result=episodeGroups([ep(1,"2026-12-01"),ep(2,"2027-01-01"),ep(3,"2027-01-08"),ep(4,undefined),ep(1,"2026-12-01")],"2026-12-28");
 assert.deepEqual(result.released.map(e=>e.Number),[1]);assert.equal(result.next.Number,2);
});
