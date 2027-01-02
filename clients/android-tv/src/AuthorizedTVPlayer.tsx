/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useEffect,useRef,useState,type MutableRefObject} from "react";
import {AppState,StyleSheet,View,type ViewStyle} from "react-native";
import {requireNativeViewManager} from "expo-modules-core";
import {requireOptionalNativeModule} from "expo";
import * as Crypto from "expo-crypto";
import type {PlaybackTarget,Progress} from "./shared/contracts";
import {CinemaPlayer} from "./CinemaPlayer";
import {tvPlayback,usePlayerConnect,type TVConnectBridge} from "./connectBridge";

type PlaybackEvent = {status: "loading"|"ready"|"ended"|"error"; reason?: "network"|"decoder"|"format"|"policy"; position?:number;duration?:number;playing?:boolean;buffered?:number;firstFrame?:boolean;seekable?:boolean};
const nativeAvailable = !!requireOptionalNativeModule("MoviruneTVMedia");
const NativeView = nativeAvailable ? requireNativeViewManager<{
  source:string;origin:string;resumeAt:number;paused:boolean;command:string;style:ViewStyle;
  onPlayback:(e:{nativeEvent:PlaybackEvent})=>void;
}>("MoviruneTVMedia"):null;

type Props={source:string;origin:string;target:PlaybackTarget;save?:(p:Progress,key:string,base:number)=>Promise<unknown>;close:()=>void;connectBridge?:MutableRefObject<TVConnectBridge>;remoteLabel?:string;onFirstFrame?:()=>void};
function failure(reason:PlaybackEvent["reason"]){
 if(reason==="decoder")return "This TV could not decode the authorized video.";
 if(reason==="format")return "This source did not provide a supported progressive MP4.";
 if(reason==="policy")return "The TV blocked this media location or its response.";
 return "Unable to read the authorized media file. Check connectivity, TLS and range support.";
}
export function AuthorizedTVPlayer({source,origin,target,save,close,connectBridge,remoteLabel,onFirstFrame}:Props){
 const [status,setStatus]=useState<PlaybackEvent["status"]>("loading"),[error,setError]=useState(""),[paused,setPaused]=useState(false),[busy,setBusy]=useState(false),[muted,setMuted]=useState(false);
 const [position,setPosition]=useState(0),[duration,setDuration]=useState(0),[command,setCommand]=useState(""),[attempt,setAttempt]=useState(0);
 const [mounted,setMounted]=useState(true),[firstFrame,setFirstFrame]=useState(false),[playing,setPlaying]=useState(false),[buffered,setBuffered]=useState(0),[seekable,setSeekable]=useState(false);
 const sequence=useRef(0),lock=useRef(false),active=useRef(true),latest=useRef<Progress|undefined>(undefined),pending=useRef<{progress:Progress;key:string}|undefined>(undefined);
 const resume=useRef(target.progress&&!target.progress.completed?target.progress.position:0);
 function issue(name:string){setCommand(name+":"+(++sequence.current));}
 function report(e:PlaybackEvent){
  if(!active.current)return;
  setStatus(e.status);setFirstFrame(!!e.firstFrame);setPlaying(!!e.playing);setSeekable(!!e.seekable);if(Number.isFinite(e.buffered))setBuffered(Math.max(0,e.buffered!));
  if(e.status==="error"){setError(failure(e.reason));setPaused(true);return;}
  if(e.firstFrame&&(e.status==="ready"||e.status==="ended")&&Number.isFinite(e.position)&&Number.isFinite(e.duration)&&e.position!>=0&&e.duration!>0){
   const d=Math.floor(e.duration!),p=Math.min(d,Math.floor(e.position!));
   if(d>0){setPosition(p);setDuration(d);latest.current={position:p,duration:d,completed:e.status==="ended"||p>=d,...(target.series?{series:target.series}:{})};}
  }
 }
 function leave(){if(!lock.current){setPaused(true);close();}}
 useEffect(()=>{
  active.current=true;
  const sub=AppState.addEventListener("change",state=>{
   if(state!=="active"){setPaused(true);setMounted(false);setError("Playback paused in the background. Select Retry to reopen the authorized source.");}
  });
  return()=>{active.current=false;sub.remove();};
 },[]);
 async function saveClose(){
  if(lock.current||!save||target.base===undefined||!latest.current)return;
  lock.current=true;setBusy(true);setPaused(true);setError("");
  pending.current??={progress:latest.current,key:Crypto.randomUUID()};
  try{await save(pending.current.progress,pending.current.key,target.base);if(active.current)close();}
  catch{if(active.current)setError("Progress was not confirmed. Retry the same checkpoint or close without saving.");}
  finally{lock.current=false;if(active.current)setBusy(false);}
 }
 function retry(){
  if(lock.current||pending.current)return;
  resume.current=latest.current&&!latest.current.completed?latest.current.position:0;
  setAttempt(n=>n+1);setStatus("loading");setError("");setCommand("");setMounted(true);setFirstFrame(false);setPlaying(false);setBuffered(0);setSeekable(false);setPaused(false);
 }
 useEffect(()=>{if(firstFrame)onFirstFrame?.();},[firstFrame]);
 const phase=error?"error":status==="ended"?"ended":status==="ready"&&firstFrame?"ready":"buffering";
 const snapshot=tvPlayback({item:target.item,title:target.title,mediaType:target.series?"series":"movie",state:error?"error":status==="ended"?"ended":status==="ready"&&firstFrame?(paused?"paused":"playing"):"loading",position,duration,volume:muted?0:1,muted});
 usePlayerConnect(connectBridge,snapshot,{
  play:()=>{if(status==="ended")issue("restart");setPaused(false);},
  resume:()=>{if(status==="ended")issue("restart");setPaused(false);},
  pause:()=>setPaused(true),
  stop:()=>{setPaused(true);close();},
  mute:value=>{setMuted(value);issue(value?"mute":"unmute");},
 });
 return <CinemaPlayer remoteLabel={remoteLabel} title={target.title} phase={phase} firstFrame={firstFrame} playing={playing} playIntent={!paused&&!busy&&!pending.current}
  position={position} duration={duration} buffered={buffered} error={!NativeView?"Secure TV player unavailable in this build.":error}
  busy={busy} canSeek={seekable&&!pending.current} onPlayPause={()=>{if(pending.current)return;if(status==="ended"){issue("restart");setPaused(false);}else setPaused(v=>!v);}}
  onSeek={delta=>{if(seekable&&!pending.current)issue(delta<0?"back":"forward");}}
  onRetry={!pending.current&&NativeView?retry:undefined} onLeave={leave}
  onSave={target.base!==undefined&&save?()=>void saveClose():undefined} canSave={!!latest.current}
 >
  {mounted&&NativeView?<NativeView key={attempt} source={source} origin={origin} resumeAt={resume.current} paused={paused} command={command} style={StyleSheet.absoluteFill} onPlayback={e=>report(e.nativeEvent)}/>:null}
 </CinemaPlayer>;
}
