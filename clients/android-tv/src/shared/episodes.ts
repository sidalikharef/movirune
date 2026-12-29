/* SPDX-License-Identifier: GPL-3.0-or-later */
import type {Chapter} from "./contracts.ts";
export function initialSeason(seasons:Chapter[]|null|undefined,today:string):number|null{
  if(!Array.isArray(seasons))return null;
  const available=seasons.filter(s=>Number.isInteger(s.Season)&&s.Season>=0&&s.Season<=999&&(s.EpisodeCount??1)>0).sort((a,b)=>a.Season-b.Season);
  return available.find(s=>s.Season>0&&!!s.Date&&s.Date<=today)?.Season
    ??available.find(s=>s.Season>0)?.Season??available[0]?.Season??null;
}
export function episodeGroups(episodes:Chapter[],today:string){
  const seen=new Set<number>();
  const valid=episodes.filter(e=>Number.isSafeInteger(e.Number)&&e.Number>0&&e.Number<=9999&&Number.isSafeInteger(e.Season)&&e.Season>=0&&Number.isSafeInteger(e.ID)&&!seen.has(e.ID)&&!!seen.add(e.ID)).sort((a,b)=>a.Number-b.Number);
  const released=valid.filter(e=>typeof e.Date==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(e.Date)&&e.Date<=today);
  const next=valid.find(e=>typeof e.Date==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(e.Date)&&e.Date>today);
  return {released,next};
}
