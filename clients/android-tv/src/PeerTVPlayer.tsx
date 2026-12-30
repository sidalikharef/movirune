/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useEffect,useRef,useState} from "react";
import {AppState,BackHandler,View,Text,StyleSheet,type ViewStyle} from "react-native";
import {requireNativeViewManager} from "expo-modules-core";
import * as Crypto from "expo-crypto";
import type {PlaybackTarget,Progress} from "./shared/contracts";
import type {Transport} from "./shared/sources";
import {openPlayback,stopPlayback,playbackAvailable,openPeerDiagnostic} from "./nativePeer";
import {FocusButton,Heading,Message,Loading,color,s} from "./TVUI";
type Event={error?:string;loading:boolean;position:number;duration:number;ended:boolean};
const NativeView=playbackAvailable?requireNativeViewManager<{style:ViewStyle;source:string;resumeAt:number;paused:boolean;onPlayback:(e:{nativeEvent:Event})=>void}>("MoviruneTransport"):null;
type Props={target:PlaybackTarget;play:Transport|"diagnostic";close:()=>void;save?:(p:Progress,key:string,base:number)=>Promise<unknown>};
export function PeerTVPlayer({target,play,close,save}:Props){
 const [uri,setUri]=useState(""),[err,setErr]=useState(""),[loading,setLoading]=useState(true),[attempt,setAttempt]=useState(0),[busy,setBusy]=useState(false),[progress,setProgress]=useState<Progress>();
 const latest=useRef<Progress|undefined>(undefined),pending=useRef<{progress:Progress;key:string}|null>(null),lock=useRef(false);
 const resume=useRef(target.progress?.completed?0:target.progress?.position??0);
 const demo=play==="diagnostic";
 useEffect(()=>{
  let alive=true;const diagnostic=demo?openPeerDiagnostic():null;
  const stop=()=>{if(diagnostic)diagnostic.close();else stopPlayback();};
  const sub=AppState.addEventListener("change",state=>{if(state!=="active"&&alive){alive=false;stop();setUri("");setLoading(false);setErr("Playback stopped in the background. Retry when ready.");}});
  if(!NativeView){setErr("Native TV transport is unavailable in this build.");setLoading(false);}
  else void (diagnostic?diagnostic.ready:openPlayback(play as Transport)).then(url=>{if(alive)setUri(url);}).catch(e=>{if(alive){setLoading(false);setErr(e instanceof Error?e.message:"Unable to open media.");}});
  return()=>{alive=false;sub.remove();stop();};
 },[play,attempt,demo]);
 useEffect(()=>{const sub=BackHandler.addEventListener("hardwareBackPress",()=>{if(!lock.current)close();return true;});return()=>sub.remove();},[close]);
 function report(e:Event){if(e.error){setUri("");setLoading(false);setErr("Playback could not decode or read this source. Choose another compatible source.");stopPlayback();return;}setLoading(e.loading);if(Number.isSafeInteger(e.position)&&Number.isSafeInteger(e.duration)&&e.duration>0&&e.position>=0){const p={position:Math.min(e.position,e.duration),duration:e.duration,completed:e.ended||e.position>=e.duration-2,...(target.series?{series:target.series}:{})};latest.current=p;setProgress(p);}}
 async function saveClose(){if(demo||lock.current||!latest.current||!save||target.base===undefined)return;lock.current=true;setBusy(true);pending.current??={progress:latest.current,key:Crypto.randomUUID()};try{await save(pending.current.progress,pending.current.key,target.base);close();}catch{setErr("Progress was not confirmed. Retry saving or close without saving.");}finally{lock.current=false;setBusy(false);}}
 return <View style={styles.root}><Heading title={target.title} sub={demo?"Original owned-media transport diagnostic":"Native TV playback"}/><View style={styles.video}>{!!uri&&NativeView?<NativeView style={{width:"100%",height:"100%"}} source={uri} resumeAt={resume.current} paused={busy||!!pending.current} onPlayback={e=>report(e.nativeEvent)}/>:null}{loading&&!err?<View style={styles.overlay}><Loading label={uri?"Buffering…":demo?"Starting local diagnostic…":"Preparing secure video stream…"}/></View>:null}</View><Message text={err}/>{progress?<Text style={s.muted}>{Math.floor(progress.position/60)}:{String(progress.position%60).padStart(2,"0")} / {Math.floor(progress.duration/60)} min</Text>:null}<View style={styles.actions}>{err&&!pending.current?<FocusButton label="Retry" preferred onPress={()=>{resume.current=latest.current?.position??resume.current;setErr("");setUri("");setLoading(true);setAttempt(n=>n+1);}}/>:null}{!demo&&target.base!==undefined?<FocusButton label={busy?"Saving…":"Save & close"} disabled={busy||!progress} onPress={()=>void saveClose()}/>:null}<FocusButton label={demo?"Close diagnostic":"Back to sources"} preferred={!err} disabled={busy} onPress={close}/></View></View>;
}
const styles=StyleSheet.create({root:{flex:1,backgroundColor:color.bg,padding:20,gap:12},video:{flex:1,backgroundColor:"#000",justifyContent:"center"},overlay:{position:"absolute",top:0,bottom:0,left:0,right:0,justifyContent:"center",alignItems:"center",backgroundColor:"#0008"},actions:{flexDirection:"row",gap:12}});
