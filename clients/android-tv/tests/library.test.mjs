import assert from "node:assert/strict";
import test from "node:test";
import {calendarStatus,formatTrackedTime,libraryStatistics,notificationKindLabel,sectionEntries} from "../src/shared/library.ts";

const entries=[
 {item:"tmdb:movie:1",kind:"watchlist",value:{name:"Saved"},revision:1,updated:"2027-01-02T10:00:00Z"},
 {item:"tmdb:movie:2",kind:"favorite",value:{name:"Loved"},revision:2,updated:"2027-01-02T11:00:00Z"},
 {item:"tmdb:movie:3",kind:"progress",value:{position:60,duration:120,completed:false},revision:3,updated:"2027-01-02T12:00:00Z"},
 {item:"tmdb:movie:4",kind:"progress",value:{position:120,duration:120,completed:true},revision:4,updated:"2027-01-02T13:00:00Z"},
 {item:"tmdb:tv:5:s1:e1",kind:"progress",value:{position:30,duration:60,completed:true},revision:5,updated:"2027-01-02T14:00:00Z"},
 {item:"tmdb:movie:6",kind:"progress",value:null,revision:6,updated:"2027-01-02T15:00:00Z"},
];
test("library sections separate saved, favorite, active and completed entries",()=>{
 assert.deepEqual(sectionEntries(entries,"continue").map(x=>x.item),["tmdb:movie:3"]);
 assert.deepEqual(sectionEntries(entries,"watchlist").map(x=>x.item),["tmdb:movie:1"]);
 assert.deepEqual(sectionEntries(entries,"favorites").map(x=>x.item),["tmdb:movie:2"]);
 const history=sectionEntries(entries,"history").map(x=>x.item);
 assert.deepEqual(history,["tmdb:movie:3","tmdb:tv:5:s1:e1","tmdb:movie:4"]);
});
test("statistics estimate tracked time without double-counting removed or tombstoned entries",()=>{
 assert.deepEqual(libraryStatistics(entries),{trackedSeconds:240,finished:2,inProgress:1,titles:3,movies:2,series:1});
 assert.equal(formatTrackedTime(240),"4m");
 assert.equal(formatTrackedTime(3660),"1h 1m");
});
test("calendar status uses server release state and never invents dates",()=>{
 assert.equal(calendarStatus({released:false}),"Date unavailable");
 assert.equal(calendarStatus({date:"2027-02-01",released:true}),"Released");
 assert.equal(calendarStatus({date:"2027-02-01",released:false,daysRemaining:1}),"Releases in 1 day");
 assert.equal(calendarStatus({date:"2027-02-01",released:false,daysRemaining:3}),"Releases in 3 days");
 assert.equal(notificationKindLabel("security"),"Device security");
});
