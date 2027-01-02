/* SPDX-License-Identifier: GPL-3.0-or-later */
import {useEffect,useRef,useState,type MutableRefObject} from "react";
import type {Client} from "./shared/api";
import type {ConnectCapabilities,ConnectCommand,ConnectController,ConnectPlayback,ConnectTrack,Profile} from "./shared/contracts";

export type TVConnectBridge={
 snapshot:ConnectPlayback|null;
 capabilities:ConnectCapabilities;
 handler:((command:ConnectCommand)=>Promise<{status:"completed"|"failed";error?:string}>)|null;
};
const OFF:ConnectCapabilities={play:false,pause:false,resume:false,stop:false,seek:false,volume:false,mute:false,nextEpisode:false,previousEpisode:false,audioTracks:false,subtitleTracks:false,handoff:false};
export function createTVConnectBridge():TVConnectBridge{return{snapshot:null,capabilities:{...OFF},handler:null};}
const clean=(value:unknown,max:number)=>typeof value==="string"?value.replace(/[\u0000-\u001f\u007f-\u009f]/g," ").trim().slice(0,max):"";
const art=(value:unknown)=>{const text=typeof value==="string"?value.trim():"";return text.length<=240&&!text.includes("..")&&/^https:\/\/image\.tmdb\.org\/t\/p\/[A-Za-z0-9/_.-]{1,180}$/.test(text)?text:undefined;};
function tracks(raw:ConnectTrack[]|undefined){return Array.isArray(raw)?raw.slice(0,32).filter((track,index,list)=>Number.isInteger(track.id)&&track.id>=0&&track.id<=9999&&clean(track.label,80)&&list.findIndex(item=>item.id===track.id)===index).map(track=>({id:track.id,label:clean(track.label,80),...(track.selected?{selected:true}:{})})):[];}
export function tvPlayback(input:Partial<ConnectPlayback>&{state:ConnectPlayback["state"]}):ConnectPlayback{
 const states=["idle","loading","playing","paused","buffering","ended","error"] as const;
 const state=states.includes(input.state)?input.state:"idle";
 const position=Number.isFinite(input.position)?Math.max(0,Math.min(31536000,input.position!)):0;
 const duration=Number.isFinite(input.duration)?Math.max(0,Math.min(31536000,input.duration!)):0;
 const volume=Number.isFinite(input.volume)?Math.max(0,Math.min(1,input.volume!)):0;
 const audioTracks=tracks(input.audioTracks),subtitleTracks=tracks(input.subtitleTracks);
 const item=clean(input.item,128),title=clean(input.title,200),subtitle=clean(input.subtitle,160),backdrop=art(input.backdrop),poster=art(input.poster);
 return{state,position:duration>0?Math.min(position,duration):position,duration,volume,muted:Boolean(input.muted),...(item?{item}:{}),...(input.mediaType?{mediaType:input.mediaType}:{}),...(title?{title}:{}),...(subtitle?{subtitle}:{}),...(backdrop?{backdrop}:{}),...(poster?{poster}:{}),...(audioTracks.length?{audioTracks}:{}),...(subtitleTracks.length?{subtitleTracks}:{})};
}
export function tvCapabilities(bridge:TVConnectBridge,restricted:boolean):ConnectCapabilities{
 if(restricted||!bridge.handler||!bridge.snapshot||bridge.snapshot.state==="idle"||bridge.snapshot.state==="error")return{...OFF};
 return{...bridge.capabilities};
}
export type TVConnectActions={
 play?:()=>void|Promise<void>;pause?:()=>void|Promise<void>;resume?:()=>void|Promise<void>;stop?:()=>void|Promise<void>;
 seek?:(position:number)=>void|Promise<void>;volume?:(volume:number)=>void|Promise<void>;mute?:(muted:boolean)=>void|Promise<void>;
 nextEpisode?:()=>void|Promise<void>;previousEpisode?:()=>void|Promise<void>;audioTrack?:(id:number)=>void|Promise<void>;subtitleTrack?:(id:number)=>void|Promise<void>;
};
export function usePlayerConnect(bridge:MutableRefObject<TVConnectBridge>|undefined,snapshot:ConnectPlayback,actions:TVConnectActions){
 const actionsRef=useRef(actions);actionsRef.current=actions;
 const snapshotRef=useRef(snapshot);snapshotRef.current=snapshot;
 useEffect(()=>{
  const self=bridge?.current;if(!self)return;
  self.snapshot=snapshot;
  self.capabilities={
   play:Boolean(actions.play),pause:Boolean(actions.pause),resume:Boolean(actions.resume),stop:Boolean(actions.stop),
   seek:Boolean(actions.seek),volume:Boolean(actions.volume),mute:Boolean(actions.mute),
   nextEpisode:Boolean(actions.nextEpisode),previousEpisode:Boolean(actions.previousEpisode),
   audioTracks:Boolean(actions.audioTrack),subtitleTracks:Boolean(actions.subtitleTrack),handoff:false,
  };
 });
 useEffect(()=>{
  const self=bridge?.current;if(!self)return;
  const handler=async(command:ConnectCommand):Promise<{status:"completed"|"failed";error?:string}>=>{
   const current=actionsRef.current;
   try{
    switch(command.type){
     case "pause":if(!current.pause)return{status:"failed",error:"no_pause"};await current.pause();break;
     case "resume":case "play":if(!current.resume)return{status:"failed",error:"no_resume"};await current.resume();break;
     case "stop":if(!current.stop)return{status:"failed",error:"no_stop"};await current.stop();break;
     case "seek":if(!current.seek)return{status:"failed",error:"not_seekable"};if(typeof command.position!=="number"||!Number.isFinite(command.position))return{status:"failed",error:"invalid_position"};await current.seek(Math.max(0,Math.min(snapshotRef.current.duration||31536000,command.position)));break;
     case "volume":if(!current.volume)return{status:"failed",error:"no_volume"};if(typeof command.volume!=="number"||!Number.isFinite(command.volume))return{status:"failed",error:"invalid_volume"};await current.volume(Math.max(0,Math.min(1,command.volume)));break;
     case "mute":if(!current.mute)return{status:"failed",error:"no_mute"};await current.mute(Boolean(command.muted));break;
     case "next_episode":if(!current.nextEpisode)return{status:"failed",error:"no_next_episode"};await current.nextEpisode();break;
     case "previous_episode":if(!current.previousEpisode)return{status:"failed",error:"no_previous_episode"};await current.previousEpisode();break;
     case "audio_track":if(!current.audioTrack||typeof command.track!=="number")return{status:"failed",error:"no_track"};await current.audioTrack(command.track);break;
     case "subtitle_track":if(!current.subtitleTrack||typeof command.track!=="number")return{status:"failed",error:"no_track"};await current.subtitleTrack(command.track);break;
     default:return{status:"failed",error:"unsupported_command"};
    }
   }catch{return{status:"failed",error:"command_failed"};}
   return{status:"completed"};
  };
  self.handler=handler;
  return()=>{if(self.handler===handler){self.handler=null;self.snapshot=null;self.capabilities={...OFF};}};
 },[bridge]);
}
export function useTVConnectHost({client,profile,restricted,bridge}:{client:Client|null;profile:Profile|null;restricted:boolean;bridge:MutableRefObject<TVConnectBridge>}){
 const [enabled,setEnabled]=useState(false),[controllers,setControllers]=useState<ConnectController[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(""),[refresh,setRefresh]=useState(0);
 const available=Boolean(client&&profile&&!restricted);
 useEffect(()=>{
  if(!available||!client||!profile){setEnabled(false);setControllers([]);return;}
  let cancelled=false;let timer:ReturnType<typeof setTimeout>|undefined;
  const beat=async()=>{
   if(cancelled)return;
   try{
    const caps=tvCapabilities(bridge.current,restricted);caps.handoff=!restricted;
    const result=await client.connectPresence({profileId:profile.id,capabilities:caps,playback:bridge.current.snapshot??tvPlayback({state:"idle"})});
    if(cancelled)return;setEnabled(Boolean(result.remoteEnabled));setControllers(Array.isArray(result.controllers)?result.controllers:[]);setError("");
   }catch{if(!cancelled)setError("Remote control presence is unavailable.");}
   finally{if(!cancelled)timer=setTimeout(()=>void beat(),5000);}
  };
  void beat();
  return()=>{cancelled=true;if(timer)clearTimeout(timer);};
 },[available,client,profile?.id,restricted,bridge,refresh]);
 useEffect(()=>{
  if(!available||!enabled||!client||!profile)return;
  let cancelled=false;let timer:ReturnType<typeof setTimeout>|undefined;let inFlight=false;
  const poll=async()=>{
   if(cancelled)return;
   if(!inFlight){
    inFlight=true;
    try{
     const result=await client.connectPoll();
     if(cancelled)return;
     if(Array.isArray(result.controllers))setControllers(result.controllers);
     for(const command of Array.isArray(result.commands)?result.commands:[]){
      let status:"completed"|"failed"="completed";let code:string|undefined;
      const handler=bridge.current.handler;
      if(!handler){status="failed";code="no_player";}
      else{try{const outcome=await handler(command);status=outcome.status;code=outcome.error;}catch{status="failed";code="command_failed";}}
      try{await client.connectAck(command.id,status,status==="failed"?(code||"command_failed"):undefined);}catch{/* expired */}
     }
    }catch{/* retry */}
    finally{inFlight=false;}
   }
   if(!cancelled)timer=setTimeout(()=>void poll(),2000);
  };
  void poll();
  return()=>{cancelled=true;if(timer)clearTimeout(timer);};
 },[available,enabled,client,profile?.id,bridge]);
 async function toggle(next:boolean){
  if(!client||!available||busy)return;
  setBusy(true);setError("");
  try{const result=await client.connectSettings(next);setEnabled(Boolean(result.remoteEnabled));if(!result.remoteEnabled)setControllers([]);setRefresh(value=>value+1);}
  catch{setError("Remote control could not be updated.");}
  finally{setBusy(false);}
 }
 return{enabled,controllers,busy,error,available,toggle};
}
