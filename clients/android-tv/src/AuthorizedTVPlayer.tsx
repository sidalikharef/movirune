/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useEffect,useRef,useState} from "react";
import {Alert,AppState,BackHandler,StyleSheet,Text,View,type ViewStyle} from "react-native";
import {requireNativeViewManager} from "expo-modules-core";
import {requireOptionalNativeModule} from "expo";
import * as Crypto from "expo-crypto";
import type {PlaybackTarget,Progress} from "./shared/contracts";
import {FocusButton,Heading,Loading,Message,color,s} from "./TVUI";

type PlaybackEvent = {status: "loading"|"ready"|"ended"|"error"; reason?: "network"|"decoder"|"format"|"policy"; position?:number;duration?:number;playing?:boolean};
const nativeAvailable = !!requireOptionalNativeModule("MoviruneTVMedia");
const NativeView = nativeAvailable ? requireNativeViewManager<{
  source:string;origin:string;resumeAt:number;paused:boolean;command:string;style:ViewStyle;
  onPlayback:(e:{nativeEvent:PlaybackEvent})=>void;
}>("MoviruneTVMedia"):null;

type Props={source:string;origin:string;target:PlaybackTarget;save?:(p:Progress,key:string,base:number)=>Promise<unknown>;close:()=>void};
const clock=(seconds:number)=>{const whole=Math.max(0,Math.floor(seconds));return Math.floor(whole/60)+":"+String(whole%60).padStart(2,"0");};
function failure(reason:PlaybackEvent["reason"]){
 if(reason==="decoder")return "This TV could not decode the authorized video.";
 if(reason==="format")return "This source did not provide a supported progressive MP4.";
 if(reason==="policy")return "The TV blocked this media location or its response.";
 return "Unable to read the authorized media file. Check connectivity, TLS and range support.";
}
export function AuthorizedTVPlayer({source,origin,target,save,close}:Props){
 const [status,setStatus]=useState<PlaybackEvent["status"]>("loading"),[error,setError]=useState(""),[paused,setPaused]=useState(false),[muted,setMuted]=useState(false),[busy,setBusy]=useState(false);
 const [position,setPosition]=useState(0),[duration,setDuration]=useState(0),[command,setCommand]=useState(""),[attempt,setAttempt]=useState(0);
 const [mounted,setMounted]=useState(true);
 const sequence=useRef(0),lock=useRef(false),active=useRef(true),latest=useRef<Progress|undefined>(undefined),pending=useRef<{progress:Progress;key:string}|undefined>(undefined);
 const resume=useRef(target.progress&&!target.progress.completed?target.progress.position:0);
 function issue(name:string){setCommand(name+":"+(++sequence.current));}
 function report(e:PlaybackEvent){
  if(!active.current)return;
  setStatus(e.status);
  if(e.status==="error"){setError(failure(e.reason));setPaused(true);return;}
  if(Number.isFinite(e.position)&&Number.isFinite(e.duration)&&e.position!>=0&&e.duration!>0){
   const d=Math.floor(e.duration!),p=Math.min(d,Math.floor(e.position!));
   if(d>0){setPosition(p);setDuration(d);latest.current={position:p,duration:d,completed:e.status==="ended"||p>=d,...(target.series?{series:target.series}:{})};}
  }
 }
 function leave(){
  if(lock.current)return;
  setPaused(true);
  if(!latest.current||latest.current.position===0){close();return;}
  Alert.alert("Leave playback?","Use Save progress & close to synchronize the confirmed checkpoint.",[{text:"Stay",style:"cancel"},{text:"Close without saving",onPress:close}]);
 }
 useEffect(()=>{
  active.current=true;
  const sub=AppState.addEventListener("change",state=>{
   if(state!=="active"){setPaused(true);setMounted(false);setError("Playback paused in the background. Select Retry to reopen the authorized source.");}
  });
  return()=>{active.current=false;sub.remove();};
 },[]);
 useEffect(()=>{const sub=BackHandler.addEventListener("hardwareBackPress",()=>{leave();return true;});return()=>sub.remove();},[close,position]);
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
  setAttempt(n=>n+1);setStatus("loading");setError("");setCommand("");setMounted(true);setMuted(false);setPaused(false);
 }
 if(!NativeView)return <View style={p.root}><Heading title="Secure TV player unavailable" sub="Rebuild and install the Android TV development APK. The previous APK does not contain the required native player."/><FocusButton label="Back to sources" preferred onPress={close}/></View>;
 const ready=status==="ready"||status==="ended",blocked=busy||!!pending.current||!ready;
 return <View style={p.root}>
  <Heading title={target.title} sub="Authorized progressive MP4 · protected TV transport"/>
  <View style={p.frame}>{mounted?<NativeView key={attempt} source={source} origin={origin} resumeAt={resume.current} paused={paused} command={command} style={p.video} onPlayback={e=>report(e.nativeEvent)}/>:null}
   {status==="loading"&&mounted?<View style={p.overlay}><Loading label="Preparing authorized video…"/></View>:null}
  </View>
  <Text style={s.muted}>{clock(position)} / {clock(duration)}{status==="loading"?" · Buffering":""}</Text>
  <Message text={error}/>
  <View style={p.controls}>
   <FocusButton label="−10 seconds" disabled={blocked} onPress={()=>issue("back")}/>
   <FocusButton label={paused?"Play":"Pause"} preferred disabled={blocked} onPress={()=>setPaused(v=>!v)}/>
   <FocusButton label="+10 seconds" disabled={blocked} onPress={()=>issue("forward")}/>
   <FocusButton label={muted?"Unmute":"Mute"} disabled={blocked} onPress={()=>{issue(muted?"unmute":"mute");setMuted(v=>!v);}}/>
   <FocusButton label="Restart" disabled={blocked} onPress={()=>{issue("restart");setPaused(false);}}/>
   {(error||!mounted)&&!pending.current?<FocusButton label="Retry source" disabled={busy} onPress={retry}/>:null}
   {target.base!==undefined&&save?<FocusButton label={busy?"Saving…":"Save progress & close"} disabled={busy||!latest.current} onPress={()=>void saveClose()}/>:null}
   <FocusButton label="Close / Sources" disabled={busy} onPress={leave}/>
  </View>
 </View>;
}
const p=StyleSheet.create({root:{flex:1,padding:20,gap:10,backgroundColor:color.bg},frame:{flex:1,backgroundColor:"#000",borderRadius:9,overflow:"hidden",justifyContent:"center"},video:{width:"100%",height:"100%"},overlay:{position:"absolute",left:0,right:0,top:0,bottom:0,alignItems:"center",justifyContent:"center",backgroundColor:"#0008"},controls:{flexDirection:"row",flexWrap:"wrap",gap:10}});
