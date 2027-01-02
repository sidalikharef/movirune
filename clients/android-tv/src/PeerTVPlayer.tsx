/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useEffect,useRef,useState,type MutableRefObject} from "react";
import {AppState,StyleSheet,type ViewStyle} from "react-native";
import {requireNativeViewManager} from "expo-modules-core";
import * as Crypto from "expo-crypto";
import type {PlaybackTarget,Progress} from "./shared/contracts";
import type {Transport} from "./shared/sources";
import {openPlayback,stopPlayback,playbackAvailable,openPeerDiagnostic} from "./nativePeer";
import {CinemaPlayer} from "./CinemaPlayer";
import type {PlaybackPhase} from "./playback-display";
import {tvPlayback,usePlayerConnect,type TVConnectBridge} from "./connectBridge";
type Event={error?:string;loading:boolean;state?:"ready"|"ended"|"buffering";position:number;duration:number;buffered?:number;ended:boolean;firstFrame?:boolean;playing?:boolean;seekable?:boolean;audioTracks?:boolean;textTracks?:boolean};
const NativeView=playbackAvailable?requireNativeViewManager<{style:ViewStyle;source:string;resumeAt:number;paused:boolean;customControls:boolean;command:string;onPlayback:(e:{nativeEvent:Event})=>void}>("MoviruneTransport"):null;
type Props={target:PlaybackTarget;play:Transport|"diagnostic";close:()=>void;save?:(p:Progress,key:string,base:number)=>Promise<unknown>;connectBridge?:MutableRefObject<TVConnectBridge>;remoteLabel?:string;onFirstFrame?:()=>void};
function nativeFailure(code:string){
 if(/DECOD|FORMAT_UNSUPPORTED/.test(code))return "The TV video decoder cannot play this format.";
 if(/PARSING|CONTENT_TYPE/.test(code))return "The media container or format is unsupported.";
 if(/IO_|NETWORK|TIMEOUT/i.test(code))return "The video stopped receiving readable data. Retry or choose another authorized source.";
 if(code==="policy")return "The secure media location could not be verified.";
 return "The player could not read or decode this media.";
}
export function PeerTVPlayer({target,play,close,save,connectBridge,remoteLabel,onFirstFrame}:Props){
 const [uri,setUri]=useState(""),[err,setErr]=useState(""),[phase,setPhase]=useState<PlaybackPhase>("opening"),[attempt,setAttempt]=useState(0),[busy,setBusy]=useState(false);
 const [progress,setProgress]=useState<Progress>(),[buffered,setBuffered]=useState(0),[firstFrame,setFirstFrame]=useState(false),[playing,setPlaying]=useState(false),[paused,setPaused]=useState(false);
 const [seekable,setSeekable]=useState(false),[audio,setAudio]=useState(false),[subtitles,setSubtitles]=useState(false),[command,setCommand]=useState("");
 const latest=useRef<Progress|undefined>(undefined),pending=useRef<{progress:Progress;key:string}|null>(null),lock=useRef(false),sequence=useRef(0),generation=useRef(0),active=useRef(false);
 const resume=useRef(target.progress?.completed?0:target.progress?.position??0);
 const demo=play==="diagnostic";
 useEffect(()=>{
  let alive=true;active.current=true;const ticket=++generation.current;
  const diagnostic=demo?openPeerDiagnostic():null;
  const stop=()=>{if(diagnostic)diagnostic.close();else stopPlayback();};
  const sub=AppState.addEventListener("change",state=>{if(state!=="active"&&alive){alive=false;active.current=false;stop();setUri("");setPhase("error");setPlaying(false);setErr("Playback stopped in the background. Retry when ready.");}});
  if(!NativeView){setErr("Native TV transport is unavailable in this build.");setPhase("error");}
  else void (diagnostic?diagnostic.ready:openPlayback(play as Transport)).then(url=>{if(alive&&generation.current===ticket){setUri(url);setPhase("buffering");}}).catch(e=>{if(alive&&generation.current===ticket){setPhase("error");setErr(e instanceof Error?e.message:"Unable to open media.");}});
  return()=>{alive=false;active.current=false;sub.remove();stop();};
 },[play,attempt,demo]);
 function report(e:Event,ticket:number){
  if(!active.current||ticket!==generation.current)return;
  if(e.error){active.current=false;setUri("");setPhase("error");setPlaying(false);setErr(nativeFailure(e.error));stopPlayback();return;}
  setFirstFrame(!!e.firstFrame);setPlaying(!!e.playing);setSeekable(!!e.seekable);setAudio(!!e.audioTracks);setSubtitles(!!e.textTracks);
  setPhase(e.ended?"ended":e.state==="ready"&&e.firstFrame?"ready":"buffering");
  if(Number.isSafeInteger(e.buffered)&&e.buffered!>=0)setBuffered(e.buffered!);
  if(e.firstFrame&&(e.state==="ready"||e.ended)&&Number.isSafeInteger(e.position)&&Number.isSafeInteger(e.duration)&&e.duration>0&&e.position>=0){
   const p={position:Math.min(e.position,e.duration),duration:e.duration,completed:e.ended||e.position>=e.duration-2,...(target.series?{series:target.series}:{})};
   latest.current=p;setProgress(p);
  }
 }
 function issue(action:string){setCommand(action+":"+(++sequence.current));}
 function retry(){
  if(lock.current||pending.current)return;
  resume.current=latest.current?.completed?0:latest.current?.position??resume.current;
  setErr("");setUri("");setPhase("opening");setPlaying(false);setFirstFrame(false);setBuffered(0);setPaused(false);setSeekable(false);setAudio(false);setSubtitles(false);setCommand("");setAttempt(n=>n+1);
 }
 async function saveClose(){
  if(demo||lock.current||!latest.current||!save||target.base===undefined)return;
  lock.current=true;setBusy(true);setPaused(true);setErr("");pending.current??={progress:latest.current,key:Crypto.randomUUID()};
  try{await save(pending.current.progress,pending.current.key,target.base);close();}
  catch{setErr("Progress was not confirmed. Retry saving the same checkpoint or exit without saving.");}
  finally{lock.current=false;setBusy(false);}
 }
 function leave(){if(!lock.current)close();}
 useEffect(()=>{if(firstFrame)onFirstFrame?.();},[firstFrame]);
 const ticket=generation.current;
 const snapshot=tvPlayback({item:target.item,title:target.title,mediaType:target.series?"series":"movie",state:err?"error":phase==="ended"?"ended":phase==="ready"&&firstFrame?(paused?"paused":"playing"):"loading",position:progress?.position??0,duration:progress?.duration??0,volume:0,muted:false});
 usePlayerConnect(connectBridge,snapshot,{
  play:()=>{if(phase==="ended")issue("restart");setPaused(false);},
  resume:()=>{if(phase==="ended")issue("restart");setPaused(false);},
  pause:()=>setPaused(true),
  stop:()=>{stopPlayback();setPaused(true);close();},
 });
 return <CinemaPlayer remoteLabel={remoteLabel} title={target.title} phase={phase} firstFrame={firstFrame} playing={playing} playIntent={!paused&&!busy&&!pending.current} position={progress?.position??0} duration={progress?.duration??0} buffered={buffered}
  error={err} busy={busy} canSeek={seekable&&!pending.current} audio={audio&&!pending.current} subtitles={subtitles&&!pending.current}
  onPlayPause={()=>{if(pending.current)return;if(phase==="ended"){issue("restart");setPaused(false);}else setPaused(v=>!v);}}
  onSeek={delta=>{if(seekable&&!pending.current)issue(delta<0?"back":"forward");}}
  onAudio={()=>issue("audio")} onSubtitles={()=>issue("subtitles")}
  onRetry={!pending.current?retry:undefined} onLeave={leave} onSave={!demo&&save&&target.base!==undefined?()=>void saveClose():undefined} canSave={!!progress}
 >
  {!!uri&&NativeView?<NativeView key={attempt} style={StyleSheet.absoluteFill} source={uri} resumeAt={resume.current} paused={paused||busy||!!pending.current} customControls={true} command={command} onPlayback={e=>report(e.nativeEvent,ticket)}/>:null}
 </CinemaPlayer>;
}
