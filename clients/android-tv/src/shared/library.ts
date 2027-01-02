/* SPDX-License-Identifier: GPL-3.0-or-later */
import {isProgress,mediaIdentity,type Entry,type Progress} from "./contracts.ts";

export type LibrarySection="continue"|"watchlist"|"favorites"|"history"|"calendar"|"notifications"|"statistics";
export const librarySections:readonly {id:LibrarySection;label:string}[]=[
 {id:"continue",label:"Continue"},
 {id:"watchlist",label:"Watchlist"},
 {id:"favorites",label:"Favorites"},
 {id:"history",label:"History"},
 {id:"calendar",label:"Calendar"},
 {id:"notifications",label:"Updates"},
 {id:"statistics",label:"Stats"},
];

export function sectionEntries(entries:Entry[],section:LibrarySection):Entry[]{
 const visible=entries.filter(entry=>entry.value!==null&&entry.value!==undefined);
 if(section==="continue")return visible.filter(entry=>entry.kind==="progress"&&isProgress(entry.value)&&!entry.value.completed&&mediaIdentity(entry.item)).sort((a,b)=>b.updated.localeCompare(a.updated));
 if(section==="watchlist")return visible.filter(entry=>entry.kind==="watchlist").sort((a,b)=>b.updated.localeCompare(a.updated));
 if(section==="favorites")return visible.filter(entry=>entry.kind==="favorite").sort((a,b)=>b.updated.localeCompare(a.updated));
 if(section==="history")return visible.filter(entry=>entry.kind==="progress"&&isProgress(entry.value)&&mediaIdentity(entry.item)).sort((a,b)=>{const pa=isProgress(a.value)?a.value:null,pb=isProgress(b.value)?b.value:null;return Number(pa?.completed??false)-Number(pb?.completed??false)||b.updated.localeCompare(a.updated);});
 return [];
}

export function progressEntry(entry:Entry):Progress|undefined{
 return entry.kind==="progress"&&isProgress(entry.value)?entry.value:undefined;
}

export type LibraryStatistics={trackedSeconds:number;finished:number;inProgress:number;titles:number;movies:number;series:number};
export function libraryStatistics(entries:Entry[]):LibraryStatistics{
 const seenParents=new Set<string>();let trackedSeconds=0,finished=0,inProgress=0,movies=0,series=0;
 for(const entry of entries){
  if(entry.kind!=="progress"||!isProgress(entry.value))continue;
  const progress=entry.value;const identity=mediaIdentity(entry.item);if(!identity)continue;
  const duration=progress.duration>0?progress.duration:0;const position=Math.max(0,progress.position);
  trackedSeconds+=progress.completed?(duration||position):Math.min(duration||position,position);
  if(progress.completed)finished++;else if(position>0)inProgress++;
  if(!seenParents.has(identity.parent)){seenParents.add(identity.parent);if(identity.kind==="movie")movies++;else series++;}
 }
 return {trackedSeconds,finished,inProgress,titles:seenParents.size,movies,series};
}

export function formatTrackedTime(seconds:number):string{
 if(!Number.isFinite(seconds)||seconds<=0)return "0m";
 if(seconds<60)return "Under a minute";
 const minutes=Math.floor(seconds/60),hours=Math.floor(minutes/60),remaining=minutes%60;
 if(hours>=100)return Math.round(hours/24)+"d";
 return hours>0?hours+"h "+remaining+"m":remaining+"m";
}

export function calendarStatus(event:{date?:string;released:boolean;daysRemaining?:number}):string{
 if(!event.date)return "Date unavailable";
 if(event.released)return "Released";
 if(typeof event.daysRemaining==="number"&&event.daysRemaining>=0)return event.daysRemaining===0?"Releases today":"Releases in "+event.daysRemaining+" day"+(event.daysRemaining===1?"":"s");
 return "Upcoming";
}

export function notificationKindLabel(kind:string):string{
 return kind==="new_episode"?"New episode":kind==="season_premiere"?"Season premiere":kind==="upcoming_movie"?"Upcoming movie":kind==="watchlist_release"?"Watchlist release":kind==="security"?"Device security":kind==="app_update"?"App update":"Notification";
}
