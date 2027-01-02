/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useEffect,useState,type MutableRefObject} from "react";
import {AppState,StyleSheet,View} from "react-native";
import {useVideoPlayer,VideoView} from "expo-video";
import type {PlaybackTarget,Progress} from "./shared/contracts";
import {CinemaPlayer} from "./CinemaPlayer";
import {AuthorizedTVPlayer} from "./AuthorizedTVPlayer";
import {tvPlayback,usePlayerConnect,type TVConnectBridge} from "./connectBridge";
type Props={source:string|number;origin?:string;target:PlaybackTarget;save?:(p:Progress,key:string,base:number)=>Promise<unknown>;close:()=>void;demo?:boolean;connectBridge?:MutableRefObject<TVConnectBridge>;remoteLabel?:string;onFirstFrame?:()=>void};
export function TVPlayer(props:Props){
 if(typeof props.source==="number"&&props.demo)return <LocalTVPlayer source={props.source} target={props.target} close={props.close}/>;
 if(typeof props.source==="string"&&!props.demo&&props.origin)return <AuthorizedTVPlayer source={props.source} origin={props.origin} target={props.target} save={props.save} close={props.close}/>;
 return <CinemaPlayer title={props.target.title} phase="error" firstFrame={false} playing={false} position={0} duration={0} buffered={0}
  error="Playback unavailable. Use the original diagnostic or an authorized source." onPlayPause={()=>{}} onSeek={()=>{}} onLeave={props.close}><View/></CinemaPlayer>;
}
function LocalTVPlayer({source,target,close,connectBridge,remoteLabel,onFirstFrame}:{source:number;target:PlaybackTarget;close:()=>void;connectBridge?:MutableRefObject<TVConnectBridge>;remoteLabel?:string;onFirstFrame?:()=>void}){
 const player=useVideoPlayer(source,p=>{p.loop=false;p.timeUpdateEventInterval=.5;p.play();});
 const [status,setStatus]=useState("loading"),[error,setError]=useState(""),[playing,setPlaying]=useState(false),[position,setPosition]=useState(0),[duration,setDuration]=useState(0),[buffered,setBuffered]=useState(0),[firstFrame,setFirstFrame]=useState(false),[ended,setEnded]=useState(false);
 useEffect(()=>{
  const sub=AppState.addEventListener("change",state=>{if(state!=="active")try{player.pause();}catch{}});
  const report=(st:string)=>{setStatus(st);if(st==="error"){setError("The original local diagnostic could not be opened.");try{player.pause();}catch{}}if(st==="readyToPlay")setDuration(Number.isFinite(player.duration)?player.duration:0);};
  const statusSub=player.addListener("statusChange",event=>report(event.status));
  const progressSub=player.addListener("timeUpdate",event=>{if(Number.isFinite(event.currentTime))setPosition(event.currentTime);if(Number.isFinite(player.duration))setDuration(player.duration);if(Number.isFinite(event.bufferedPosition))setBuffered(Math.max(0,event.bufferedPosition));});
  const playingSub=player.addListener("playingChange",e=>setPlaying(e.isPlaying));
  const endSub=player.addListener("playToEnd",()=>setEnded(true));
  report(player.status);
  return()=>{sub.remove();statusSub.remove();progressSub.remove();playingSub.remove();endSub.remove();try{player.pause();}catch{}};
 },[player]);
 function seek(delta:number){if(status!=="readyToPlay"||!Number.isFinite(player.duration)||player.duration<=0)return;player.currentTime=Math.max(0,Math.min(player.duration,player.currentTime+delta));setEnded(false);}
 useEffect(()=>{if(firstFrame)onFirstFrame?.();},[firstFrame]);
 function toggle(){if(ended){player.currentTime=0;setEnded(false);player.play();}else if(player.playing)player.pause();else player.play();}
 const snapshot=tvPlayback({item:target.item,title:target.title,subtitle:target.series?target.title:undefined,mediaType:target.series?"series":"movie",state:error?"error":ended?"ended":status==="readyToPlay"?(player.playing?"playing":"paused"):"loading",position,duration,volume:Number.isFinite(player.volume)?player.volume:1,muted:Boolean(player.muted)});
 usePlayerConnect(connectBridge,snapshot,{
  play:()=>{if(ended){player.currentTime=0;setEnded(false);}player.play();},
  resume:()=>{if(ended){player.currentTime=0;setEnded(false);}player.play();},
  pause:()=>{player.pause();},
  stop:()=>{try{player.pause();}catch{}close();},
  seek:status==="readyToPlay"?positionValue=>{if(!Number.isFinite(player.duration)||player.duration<=0)throw Error("not seekable");const next=Math.max(0,Math.min(player.duration,positionValue));player.currentTime=next;setPosition(next);setEnded(false);}:undefined,
  volume:status==="readyToPlay"?value=>{player.volume=value;}:undefined,
  mute:status==="readyToPlay"?value=>{player.muted=value;}:undefined,
 });
 return <CinemaPlayer remoteLabel={remoteLabel} title={target.title} phase={error?"error":ended?"ended":status==="readyToPlay"&&firstFrame?"ready":"buffering"} firstFrame={firstFrame}
  playing={playing} position={position} duration={duration} buffered={buffered} error={error} canSeek={status==="readyToPlay"} onPlayPause={toggle} onSeek={seek} onLeave={close}>
  <VideoView player={player} style={StyleSheet.absoluteFill} nativeControls={false} contentFit="contain" focusable={false} onFirstFrameRender={()=>setFirstFrame(true)}/>
 </CinemaPlayer>;
}
