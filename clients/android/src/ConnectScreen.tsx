/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useCallback,useEffect,useRef,useState} from "react";
import {ActivityIndicator,Image,Pressable,ScrollView,StyleSheet,Text,View} from "react-native";
import * as Crypto from "expo-crypto";
import {ApiError,type Client} from "./api";
import type {ConnectCommandType,ConnectDevice,ConnectPlayback,Profile} from "./contracts";
import {BackControl} from "./ProfileScreens";
import {CinemaBackground} from "./AuthScreens";

const c={bg:"#07070c",surface:"#12131a",raised:"#1a1c26",ink:"#f5f3ff",muted:"#a8a6b8",brand:"#8b5cf6",soft:"#c4b5fd",line:"#ffffff1a",error:"#fda4af",green:"#86efac"};
const delay=(ms:number)=>new Promise<void>(resolve=>setTimeout(resolve,ms));
const clock=(seconds:number)=>{const value=Math.max(0,Math.floor(Number.isFinite(seconds)?seconds:0));return Math.floor(value/60)+":"+String(value%60).padStart(2,"0");};
const remoteError=(error:unknown)=>{
 if(error instanceof ApiError){
  const map:Record<string,string>={remote_disabled:"Remote control is disabled on that device.",not_attached:"Reconnect to that device first.",device_offline:"That device is offline.",stale_command:"The command expired. Try again.",unsupported_command:"That control is not supported by the current device state.",profile_restricted:"Kids profiles cannot be controlled remotely.",pin_required:"Unlock that PIN-protected profile on this phone first.",no_active_profile:"Choose an active profile on that device first.",rate_limited:"Too many remote commands. Wait a moment.",unauthorized:"Your session expired. Sign in again."};
  return map[error.code]||"Remote request failed ("+error.status+").";
 }
 return error instanceof Error&&error.message?error.message:"Remote control failed.";
};

export function ConnectScreen({client,profile,back}:{client:Client;profile:Profile;back:()=>void}){
 const kids=profile.system_kind==="kids";
 const [devices,setDevices]=useState<ConnectDevice[]>([]),[selected,setSelected]=useState<ConnectDevice|null>(null),[attached,setAttached]=useState(false);
 const [loading,setLoading]=useState(!kids),[busy,setBusy]=useState(false),[error,setError]=useState(""),[message,setMessage]=useState("");
 const attachedId=useRef<string|null>(null),sequence=useRef(1),mounted=useRef(true),busyRef=useRef(false);
 busyRef.current=busy;

 const refresh=useCallback(async(silent=false)=>{
  if(kids)return;
  try{
   const result=await client.connectDevices();
   if(!mounted.current)return;
   setDevices(Array.isArray(result.devices)?result.devices:[]);
   if(!silent)setError("");
   const active=attachedId.current;
   if(active){
    const found=(Array.isArray(result.devices)?result.devices:[]).find(device=>device.id===active);
    if(found)setSelected(found);
    else setSelected(current=>current?{...current,online:false}:current);
   }
  }catch(e){if(mounted.current&&!silent)setError(remoteError(e));}
  finally{if(mounted.current)setLoading(false);}
 },[client,kids]);

 useEffect(()=>{
  mounted.current=true;
  if(kids)return;
  void refresh();
  const timer=setInterval(()=>void refresh(true),4000);
  return ()=>{mounted.current=false;clearInterval(timer);const active=attachedId.current;attachedId.current=null;if(active)void client.connectDetach(active).catch(()=>undefined);};
 },[client,kids,refresh]);

 useEffect(()=>{
  if(!attached||!selected)return;
  const id=selected.id;
  const timer=setInterval(()=>{
   void client.connectAttach(id).then(result=>{
    if(!mounted.current||attachedId.current!==id)return;
    sequence.current=Math.max(sequence.current,result.nextSequence);
    setSelected(result.device);
   }).catch(()=>{if(mounted.current&&attachedId.current===id)setSelected(current=>current?{...current,online:false}:current);});
  },20000);
  return ()=>clearInterval(timer);
 },[attached,selected?.id,client]);

 async function connect(device:ConnectDevice){
  if(busyRef.current||!device.online||!device.remoteEnabled||device.isCurrent)return;
  setBusy(true);setError("");setMessage("");
  try{
   const result=await client.connectAttach(device.id);
   if(!mounted.current)return;
   attachedId.current=device.id;sequence.current=result.nextSequence;
   setSelected(result.device);setAttached(true);setMessage("Connected to "+device.device+".");
   void refresh(true);
  }catch(e){if(mounted.current)setError(remoteError(e));}
  finally{if(mounted.current)setBusy(false);}
 }

 async function disconnect(){
  const id=attachedId.current;
  attachedId.current=null;setAttached(false);setSelected(null);setMessage("");
  if(id)await client.connectDetach(id).catch(()=>undefined);
  void refresh(true);
 }

 async function send(type:ConnectCommandType,extra:Partial<{position:number;volume:number;muted:boolean;track:number}>={}){
  if(busyRef.current||!attached||!selected||!selected.online)return;
  const id=Crypto.randomUUID();
  const seq=sequence.current++;
  setBusy(true);setError("");setMessage("Sending…");
  try{
   const command=await client.connectCommand(selected.id,{id,sequence:seq,type,...extra});
   if(!mounted.current)return;
   if(command.status==="completed"){setMessage("Done");return;}
   for(let attempt=0;attempt<5;attempt++){
    await delay(250);
    if(!mounted.current)return;
    const status=await client.connectCommandStatus(selected.id,id);
    if(status.status==="completed"){setMessage("Done");return;}
    if(status.status==="failed"){setError("The device could not complete that command"+(status.error?" ("+status.error.replace(/_/g," ")+")":"")+".");setMessage("");return;}
    if(status.status==="expired"||status.status==="cancelled"){setError("The command expired or was cancelled.");setMessage("");return;}
   }
   setMessage("Sent to "+selected.device+".");
  }catch(e){if(mounted.current){setError(remoteError(e));setMessage("");}}
  finally{if(mounted.current)setBusy(false);}
 }

 const playback:ConnectPlayback|undefined=selected?.playback;
 const active=attached&&!!selected;
 const online=active&&selected.online;
 const caps=selected?.capabilities;
 const state=playback?.state??"idle";
 const can=(key:keyof NonNullable<typeof caps>)=>Boolean(online&&caps?.[key]&&!busy);
 const progress=playback&&playback.duration>0?Math.max(0,Math.min(1,playback.position/playback.duration)):0;
 const artwork=playback?.backdrop||playback?.poster;
 const volume=Math.round(Math.max(0,Math.min(1,playback?.volume??0))*100);
 const otherDevices=devices.filter(device=>!device.isCurrent);

 return <View style={s.scene}><CinemaBackground/><ScrollView contentContainerStyle={s.body} showsVerticalScrollIndicator={false}>
  <BackControl back={back}/>
  <Text style={s.eyebrow}>MOVIRUNE CONNECT</Text>
  <Text style={s.title}>{active?"Remote control":"Your devices"}</Text>
  <Text style={s.muted}>{active?"Control authorized playback on "+selected?.device+".":"Choose an online device with remote control enabled."}</Text>
  {kids?<View style={s.card}><Text style={s.sectionTitle}>Unavailable in Kids mode</Text><Text style={s.muted}>Kids and restricted profiles cannot control other devices. Switch to an adult profile to use remote control.</Text></View>:null}
  {error?<Text accessibilityRole="alert" style={s.error}>{error}</Text>:null}
  {message?<Text accessibilityLiveRegion="polite" style={s.message}>{message}</Text>:null}
  {!kids&&active&&selected?<>
   <View style={s.deviceBanner}>
    <View style={s.flex}><Text style={s.eyebrow}>CONNECTED TO</Text><Text style={s.sectionTitle}>{selected.device}</Text></View>
    <View style={s.statusPill}><View style={[s.dot,{backgroundColor:selected.online?c.green:c.error}]}/><Text style={s.small}>{selected.online?"Online":"Offline"}</Text></View>
   </View>
   {!selected.online?<Text style={s.error}>That device is offline. Controls are paused until it reconnects.</Text>:null}
   <View style={s.nowPlaying}>
    {artwork&&/^https:\/\/image\.tmdb\.org\/t\/p\/[A-Za-z0-9/_.-]+$/.test(artwork)?<Image source={{uri:artwork}} style={s.artwork} resizeMode="cover" fadeDuration={0} accessibilityLabel="Current artwork"/>:<View style={[s.artwork,s.artworkFallback]}><Text style={s.artworkMark}>{state==="idle"?"IDLE":"MOVIRUNE"}</Text></View>}
    <Text style={s.eyebrow}>{state.toUpperCase()}</Text>
    <Text style={s.nowTitle} numberOfLines={2}>{playback?.title||"Nothing playing"}</Text>
    {playback?.subtitle?<Text style={s.muted}>{playback.subtitle}</Text>:null}
    {playback&&playback.season!=null&&playback.episode!=null?<Text style={s.small}>S{playback.season} E{playback.episode}{playback.episodeTitle?" · "+playback.episodeTitle:""}</Text>:null}
    {playback&&playback.duration>0?<><View style={s.progressTrack}><View style={[s.progressFill,{width:Math.round(progress*100)+"%"}]}/></View><View style={s.rowBetween}><Text style={s.small}>{clock(playback.position)}</Text><Text style={s.small}>-{clock(Math.max(0,playback.duration-playback.position))}</Text></View></>:null}
   </View>
   <View style={s.card}>
    <View style={s.transportRow}>
     <Pressable accessibilityRole="button" accessibilityLabel="Previous episode" disabled={!can("previousEpisode")} onPress={()=>void send("previous_episode")} style={[s.roundButton,!can("previousEpisode")&&s.disabled]}><Text style={s.roundLabel}>⏮</Text></Pressable>
     <Pressable accessibilityRole="button" accessibilityLabel="Seek back 10 seconds" disabled={!can("seek")} onPress={()=>void send("seek",{position:Math.max(0,(playback?.position??0)-10)})} style={[s.roundButton,!can("seek")&&s.disabled]}><Text style={s.roundLabel}>−10s</Text></Pressable>
     <Pressable accessibilityRole="button" accessibilityLabel={state==="playing"?"Pause":"Play"} disabled={!can(state==="playing"?"pause":"resume")} onPress={()=>void send(state==="playing"?"pause":"resume")} style={[s.playButton,!can(state==="playing"?"pause":"resume")&&s.disabled]}><Text style={s.playLabel}>{state==="playing"?"Pause":"Play"}</Text></Pressable>
     <Pressable accessibilityRole="button" accessibilityLabel="Seek forward 10 seconds" disabled={!can("seek")} onPress={()=>void send("seek",{position:Math.min(playback?.duration&&playback.duration>0?playback.duration:31536000,(playback?.position??0)+10)})} style={[s.roundButton,!can("seek")&&s.disabled]}><Text style={s.roundLabel}>+10s</Text></Pressable>
     <Pressable accessibilityRole="button" accessibilityLabel="Next episode" disabled={!can("nextEpisode")} onPress={()=>void send("next_episode")} style={[s.roundButton,!can("nextEpisode")&&s.disabled]}><Text style={s.roundLabel}>⏭</Text></Pressable>
    </View>
    <View style={s.controlRow}>
     <Pressable accessibilityRole="button" accessibilityLabel="Stop playback" disabled={!can("stop")} onPress={()=>void send("stop")} style={[s.button,!can("stop")&&s.disabled]}><Text style={s.buttonText}>Stop</Text></Pressable>
     <Pressable accessibilityRole="button" accessibilityLabel={playback?.muted?"Unmute":"Mute"} disabled={!can("mute")} onPress={()=>void send("mute",{muted:!playback?.muted})} style={[s.button,!can("mute")&&s.disabled]}><Text style={s.buttonText}>{playback?.muted?"Unmute":"Mute"}</Text></Pressable>
    </View>
   </View>
   <View style={s.card}>
    <View style={s.rowBetween}><Text style={s.sectionTitle}>Volume</Text><Text style={s.small}>{volume}%{playback?.muted?" · muted":""}</Text></View>
    <View style={s.controlRow}>
     <Pressable accessibilityRole="button" accessibilityLabel="Volume down" disabled={!can("volume")} onPress={()=>void send("volume",{volume:Math.max(0,Math.round(((playback?.volume??0)-0.1)*10)/10)})} style={[s.button,!can("volume")&&s.disabled]}><Text style={s.buttonText}>−</Text></Pressable>
     <View style={s.volumeTrack}><View style={[s.volumeFill,{width:volume+"%"}]}/></View>
     <Pressable accessibilityRole="button" accessibilityLabel="Volume up" disabled={!can("volume")} onPress={()=>void send("volume",{volume:Math.min(1,Math.round(((playback?.volume??0)+0.1)*10)/10)})} style={[s.button,!can("volume")&&s.disabled]}><Text style={s.buttonText}>+</Text></Pressable>
    </View>
   </View>
   {caps?.audioTracks&&(playback?.audioTracks?.length??0)>0?<View style={s.card}><Text style={s.sectionTitle}>Audio track</Text><View style={s.chips}>{playback!.audioTracks!.map(track=><Pressable key={track.id} accessibilityRole="button" accessibilityState={{selected:!!track.selected}} disabled={!can("audioTracks")} onPress={()=>void send("audio_track",{track:track.id})} style={[s.chip,track.selected&&s.chipActive,!can("audioTracks")&&s.disabled]}><Text style={[s.chipText,track.selected&&s.chipTextActive]}>{track.label}</Text></Pressable>)}</View></View>:null}
   {caps?.subtitleTracks&&(playback?.subtitleTracks?.length??0)>0?<View style={s.card}><Text style={s.sectionTitle}>Subtitles</Text><View style={s.chips}>{[{id:0,label:"Off",selected:!playback?.subtitleTracks?.some(track=>track.selected)},...playback!.subtitleTracks!].map(track=><Pressable key={track.id} accessibilityRole="button" accessibilityState={{selected:!!track.selected}} disabled={!can("subtitleTracks")} onPress={()=>void send("subtitle_track",{track:track.id})} style={[s.chip,track.selected&&s.chipActive,!can("subtitleTracks")&&s.disabled]}><Text style={[s.chipText,track.selected&&s.chipTextActive]}>{track.label}</Text></Pressable>)}</View></View>:null}
   <Pressable accessibilityRole="button" disabled={busy} onPress={()=>void disconnect()} style={[s.disconnect,busy&&s.disabled]}><Text style={s.disconnectText}>Disconnect remote</Text></Pressable>
  </>:null}
  {!kids&&!active?<>
   {loading?<ActivityIndicator color={c.soft} style={s.loader}/>:otherDevices.length===0?<View style={s.card}><Text style={s.sectionTitle}>No other devices found</Text><Text style={s.muted}>Open Movirune on a desktop or TV signed in to this account, then enable remote control in Settings → Devices. That device will appear here.</Text></View>:otherDevices.map(device=>{
    const target=device.playback?.title||(device.online?"Ready":"Last session offline");
    const ready=device.online&&device.remoteEnabled&&!device.isCurrent;
    return <View key={device.id} style={s.deviceCard}>
     <View style={s.flex}><Text style={s.sectionTitle}>{device.device}</Text><Text style={s.muted} numberOfLines={1}>{target}</Text><Text style={s.small}>{device.online?"Online":"Offline"}{device.remoteEnabled?" · Remote enabled":" · Remote disabled"}{device.activeControllers?" · "+device.activeControllers+" controller"+(device.activeControllers===1?"":"s"):""}</Text></View>
     {ready?<Pressable accessibilityRole="button" disabled={busy} onPress={()=>void connect(device)} style={[s.connectButton,busy&&s.disabled]}><Text style={s.connectText}>Connect</Text></Pressable>:<Text style={s.small}>{device.online?"Enable remote":"Unavailable"}</Text>}
    </View>;
   })}
   <Pressable accessibilityRole="button" disabled={busy} onPress={()=>void refresh()} style={[s.button,{alignSelf:"flex-start"},busy&&s.disabled]}><Text style={s.buttonText}>Refresh devices</Text></Pressable>
  </>:null}
 </ScrollView></View>;
}

const s=StyleSheet.create({
 scene:{flex:1,backgroundColor:c.bg},body:{padding:24,gap:16,paddingBottom:48},flex:{flex:1},rowBetween:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:12},
 eyebrow:{color:c.soft,fontWeight:"800",fontSize:11,letterSpacing:1.6},title:{color:c.ink,fontSize:32,fontWeight:"900",letterSpacing:-.6},muted:{color:c.muted,fontSize:14,lineHeight:21},small:{color:c.muted,fontSize:12,lineHeight:18},
 error:{color:c.error,fontSize:14,lineHeight:21},message:{color:c.green,fontSize:14,lineHeight:21},
 card:{backgroundColor:"#12131ae8",borderWidth:1,borderColor:c.line,borderRadius:20,padding:16,gap:12},sectionTitle:{color:c.ink,fontSize:19,fontWeight:"800"},
 deviceBanner:{flexDirection:"row",alignItems:"center",gap:12,backgroundColor:"#12131ae8",borderWidth:1,borderColor:c.line,borderRadius:18,padding:14},statusPill:{flexDirection:"row",alignItems:"center",gap:6},dot:{width:8,height:8,borderRadius:4},
 nowPlaying:{backgroundColor:"#12131ae8",borderWidth:1,borderColor:c.line,borderRadius:20,overflow:"hidden",padding:16,gap:8},artwork:{width:"100%",aspectRatio:16/9,borderRadius:14,backgroundColor:"#1a1c26"},artworkFallback:{alignItems:"center",justifyContent:"center"},artworkMark:{color:c.soft,fontWeight:"900",letterSpacing:4,fontSize:14},nowTitle:{color:c.ink,fontSize:24,fontWeight:"900"},progressTrack:{height:5,borderRadius:4,backgroundColor:c.line,overflow:"hidden",marginTop:4},progressFill:{height:"100%",backgroundColor:c.brand},
 transportRow:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:8},roundButton:{flex:1,minHeight:48,alignItems:"center",justifyContent:"center",borderRadius:14,backgroundColor:c.raised,borderWidth:1,borderColor:c.line,paddingHorizontal:4},roundLabel:{color:c.ink,fontWeight:"800",fontSize:13,textAlign:"center"},playButton:{flex:1.4,minHeight:56,alignItems:"center",justifyContent:"center",borderRadius:16,backgroundColor:c.brand},playLabel:{color:"#fff",fontWeight:"900",fontSize:16},controlRow:{flexDirection:"row",alignItems:"center",gap:10},button:{flex:1,minHeight:46,alignItems:"center",justifyContent:"center",borderRadius:13,backgroundColor:c.raised,borderWidth:1,borderColor:c.line,paddingHorizontal:10},buttonText:{color:c.ink,fontWeight:"700",fontSize:14},disabled:{opacity:.38},volumeTrack:{flex:1,height:6,borderRadius:4,backgroundColor:c.line,overflow:"hidden"},volumeFill:{height:"100%",backgroundColor:c.brand},
 chips:{flexDirection:"row",flexWrap:"wrap",gap:8},chip:{paddingHorizontal:12,paddingVertical:9,borderRadius:99,borderWidth:1,borderColor:c.line,backgroundColor:c.raised},chipActive:{backgroundColor:"#2b2150",borderColor:c.soft},chipText:{color:c.ink,fontSize:13,fontWeight:"700"},chipTextActive:{color:c.soft},
 disconnect:{minHeight:50,alignItems:"center",justifyContent:"center",borderRadius:15,borderWidth:1,borderColor:"#fda4af45",backgroundColor:"#fda4af12"},disconnectText:{color:c.error,fontWeight:"800",fontSize:15},
 deviceCard:{flexDirection:"row",alignItems:"center",gap:12,backgroundColor:"#12131ae8",borderWidth:1,borderColor:c.line,borderRadius:18,padding:14},connectButton:{minHeight:42,paddingHorizontal:16,alignItems:"center",justifyContent:"center",borderRadius:12,backgroundColor:c.brand},connectText:{color:"#fff",fontWeight:"800",fontSize:13},loader:{marginTop:20},
});
