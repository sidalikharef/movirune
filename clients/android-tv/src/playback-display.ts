/* SPDX-License-Identifier: GPL-3.0-or-later */
export type PlaybackPhase="opening"|"buffering"|"ready"|"ended"|"error";
export function timeLabel(seconds:number){
 if(!Number.isFinite(seconds)||seconds<0)return "—";
 const n=Math.floor(seconds),h=Math.floor(n/3600),m=Math.floor(n/60)%60,s=String(n%60).padStart(2,"0");
 return h?h+":"+String(m).padStart(2,"0")+":"+s:m+":"+s;
}
export function fractions(position:number,buffered:number,duration:number){
 if(!Number.isFinite(duration)||duration<=0)return {played:0,buffered:0};
 const pct=(n:number)=>Number.isFinite(n)?Math.max(0,Math.min(100,n/duration*100)):0;
 const played=pct(position);
 return {played,buffered:Math.max(played,pct(buffered))};
}
export function loadingLabel(phase:PlaybackPhase,firstFrame:boolean,stalled:boolean){
 if(phase==="opening")return stalled?"Opening is taking longer than expected":"Opening source";
 if(phase==="buffering")return stalled?"Buffering stalled":firstFrame?"Buffering":"Waiting for the first video frame";
 return "";
}
