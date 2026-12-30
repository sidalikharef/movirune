/* SPDX-License-Identifier: GPL-3.0-or-later */
import type {MobileSource} from "./shared/sources.ts";
export type SourceOrder = "balanced"|"peers"|"quality";
export type SourceStats = { resolution:number|null; peers:number|null; size:string|null };
/** Metadata is advisory and untrusted. Never interpret a displayed count as
 * verified peer availability, a decoder guarantee or permission to play. */
export function sourceStats(row:MobileSource):SourceStats {
 const text=(row.name+" "+row.detail).slice(0,400);
 const res=/(?:\b(4320|2160|1440|1080|720|576|480|360)p\b|\b(8k|4k|2k|fhd|hd)\b)/i.exec(text);
 const aliases:Record<string,number>={"8k":4320,"4k":2160,"2k":1440,"fhd":1080,"hd":720};
 const resolution=res?(res[1]?Number(res[1]):aliases[res[2]!.toLowerCase()]??null):null;
 const count=/(?:👤|👥|\b(?:seeders?|peers?)\s*[:=]?)\s*(\d{1,3}(?:,\d{3})+|\d{1,7})(?![\d\w,])/iu.exec(text);
 const n=count?Number(count[1]!.replace(/,/g,"")):null;
 const peers=Number.isSafeInteger(row.reportedPeers)&&row.reportedPeers!>=0&&row.reportedPeers!<=1000000?row.reportedPeers!:n!==null&&n<=1000000?n:null;
 const size=/\b(\d{1,4}(?:[.,]\d{1,2})?)\s*(GB|GiB|MB|MiB)\b/i.exec(text);
 return {resolution,peers,size:size?size[1]+" "+size[2]:null};
}
export function rankSources(rows:readonly MobileSource[],mode:SourceOrder="balanced"):MobileSource[]{
 const priority=(r:number|null)=>r===1080?0:r===720?1:r!==null&&r<=1440?2:r===2160?3:r===4320?4:5;
 return rows.map((row,index)=>({row,index,stats:sourceStats(row)})).sort((a,b)=>{
  const available=Number(!!(b.row.play||b.row.url))-Number(!!(a.row.play||a.row.url));
  if(available)return available;
  if(mode==="peers"){
   const peer=(b.stats.peers??-1)-(a.stats.peers??-1);
   if(peer)return peer;
   return priority(a.stats.resolution)-priority(b.stats.resolution)||a.index-b.index;
  }
  if(mode==="quality") return (b.stats.resolution??0)-(a.stats.resolution??0)||(b.stats.peers??-1)-(a.stats.peers??-1)||a.index-b.index;
  // Prefer direct authorized files and sensible HD candidates on smaller TV
  // hardware. These are advisory rankings, not playback guarantees.
  const direct=Number(!!(b.row.url||b.row.play?.kind==="https"))-Number(!!(a.row.url||a.row.play?.kind==="https"));
  return direct||priority(a.stats.resolution)-priority(b.stats.resolution)||(b.stats.peers??-1)-(a.stats.peers??-1)||a.index-b.index;
 }).map(x=>x.row);
}
