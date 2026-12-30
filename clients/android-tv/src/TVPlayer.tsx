/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useEffect,useRef,useState} from "react";
import {Alert,AppState,BackHandler,Text,View,StyleSheet} from "react-native";
import {useVideoPlayer,VideoView} from "expo-video";
import * as Crypto from "expo-crypto";
import type {PlaybackTarget,Progress} from "./shared/contracts";
import {FocusButton,Message,Loading,Heading,color,s} from "./TVUI";
type Props={source:string|number;origin?:string;target:PlaybackTarget;save?:(p:Progress,key:string,base:number)=>Promise<unknown>;close:()=>void;demo?:boolean};
function clock(seconds:number){const whole=Math.max(0,Math.floor(seconds));return Math.floor(whole/60)+":"+String(whole%60).padStart(2,"0");}
import { AuthorizedTVPlayer } from "./AuthorizedTVPlayer";
export function TVPlayer(props:Props){
 if(typeof props.source==="number"&&props.demo) return <LocalTVPlayer {...props}/>;
 if(typeof props.source==="string"&&!props.demo&&props.origin) return <AuthorizedTVPlayer source={props.source} origin={props.origin} target={props.target} save={props.save} close={props.close}/>;
 return <View style={p.root}><Heading title="Playback unavailable" sub="Use the local diagnostic or a verified authorized source."/><FocusButton label="Back to sources" preferred onPress={props.close}/></View>;
}
function LocalTVPlayer({source,target,save,close,demo=false}:Props){
 const player=useVideoPlayer(typeof source==="number"?source:null,p=>{p.loop=false;p.timeUpdateEventInterval=1;p.play();});
 const [status,setStatus]=useState("loading"),[error,setError]=useState(""),[playing,setPlaying]=useState(true),[position,setPosition]=useState(0),[duration,setDuration]=useState(0),[busy,setBusy]=useState(false);
 const alive=useRef(true),restored=useRef(false),lock=useRef(false),pending=useRef<{key:string;progress:Progress}|null>(null);
 useEffect(()=>{alive.current=true;const sub=AppState.addEventListener("change",state=>{if(state!=="active")try{player.pause();}catch{}});const report=(st:string)=>{setStatus(st);if(st==="error"){setError("The authorized file could not be opened.");try{player.pause();}catch{}}if(st==="readyToPlay"&&!restored.current){restored.current=true;const saved=target.progress;if(saved&&!saved.completed&&saved.position<player.duration)player.currentTime=saved.position;setDuration(Number.isFinite(player.duration)?player.duration:0);}};const statusSub=player.addListener("statusChange",event=>report(event.status));const progressSub=player.addListener("timeUpdate",event=>{if(Number.isFinite(event.currentTime))setPosition(event.currentTime);if(Number.isFinite(player.duration))setDuration(player.duration);});const playingSub=player.addListener("playingChange",e=>setPlaying(e.isPlaying));report(player.status);
  return()=>{alive.current=false;sub.remove();statusSub.remove();progressSub.remove();playingSub.remove();try{player.pause();}catch{}};
 },[player,target.progress]);
 const ready=status==="readyToPlay";
 function leave(){if(lock.current)return;try{player.pause();}catch{}if(demo||position<=0){close();return;}Alert.alert("Leave playback?","Unsaved viewing progress is not written. Use Save progress & close to synchronize the confirmed checkpoint.",[{text:"Stay",style:"cancel"},{text:"Close without saving",onPress:close}]);}
 useEffect(()=>{const sub=BackHandler.addEventListener("hardwareBackPress",()=>{leave();return true;});return()=>sub.remove();},[position,busy,demo,close,player]);
 async function saveClose(){if(lock.current||!save||target.base===undefined||demo)return;lock.current=true;setBusy(true);setError("");player.pause();try{
   if(!pending.current){const d=Math.floor(player.duration),p=Math.max(0,Math.min(d,Math.floor(player.currentTime)));if(!Number.isSafeInteger(d)||!Number.isSafeInteger(p)||d<=0)throw Error("Playback checkpoint is not valid.");pending.current={key:Crypto.randomUUID(),progress:{position:p,duration:d,completed:p>=d-2,...(target.series?{series:target.series}:{})}};}
   const original=pending.current;await save(original.progress,original.key,target.base);if(alive.current)close();
  }catch{if(alive.current)setError("Progress was not confirmed. Retry the same saved checkpoint or close without saving.");}
  finally{lock.current=false;if(alive.current)setBusy(false);}
 }
 function seek(delta:number){if(!ready||busy||pending.current)return;const d=player.duration;if(!Number.isFinite(d)||d<=0)return;player.currentTime=Math.max(0,Math.min(d,player.currentTime+delta));}
 return <View style={p.root}><Heading title={target.title} sub={demo?"Original silent local player diagnostic · no network or history writes":"Authorized media · Now playing"}/>
  <View style={p.videoFrame}><VideoView player={player} style={p.video} nativeControls={false} contentFit="contain" focusable={false}/>
   {status==="loading"?<View style={p.overlay}><Loading label="Preparing video…"/></View>:null}</View>
  <Text style={s.muted}>{clock(position)} / {clock(duration)}{status==="loading"?" · Buffering":""}</Text>
  <Message text={error}/>
  <View style={p.controls}><FocusButton label="−10 seconds" disabled={!ready||busy||!!pending.current} onPress={()=>seek(-10)}/><FocusButton label={playing?"Pause":"Play"} preferred disabled={!ready||busy||!!pending.current} onPress={()=>{if(player.playing)player.pause();else player.play();}}/><FocusButton label="+10 seconds" disabled={!ready||busy||!!pending.current} onPress={()=>seek(10)}/>
   {demo?<FocusButton label="Replay sample" disabled={!ready} onPress={()=>{player.currentTime=0;player.play();}}/>:target.base!==undefined?<FocusButton label={busy?"Saving…":"Save progress & close"} disabled={busy||!ready&&!pending.current} onPress={()=>void saveClose()}/>:null}
   <FocusButton label={demo?"Close test":"Close / Sources"} disabled={busy} onPress={leave}/>
  </View>
 </View>;
}
const p=StyleSheet.create({root:{flex:1,padding:20,gap:10,backgroundColor:color.bg},videoFrame:{flex:1,backgroundColor:"#000",borderRadius:9,overflow:"hidden",justifyContent:"center"},video:{width:"100%",height:"100%"},overlay:{position:"absolute",left:0,right:0,top:0,bottom:0,alignItems:"center",justifyContent:"center",backgroundColor:"#0008"},controls:{flexDirection:"row",flexWrap:"wrap",gap:10}});
