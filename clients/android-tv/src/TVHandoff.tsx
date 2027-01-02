/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useEffect,useState} from "react";
import {ScrollView,Text,View} from "react-native";
import * as Crypto from "expo-crypto";
import type {Client} from "./shared/api";
import type {ConnectDevice,HandoffIntent,HandoffView,Profile} from "./shared/contracts";
import {FocusButton,Heading,Loading,Message,color,s,usePx} from "./TVUI";

function friendly(error:unknown){
 const code=error&&typeof error==="object"&&"code" in error?String((error as {code?:unknown}).code):"";
 const map:Record<string,string>={source_offline:"That device is offline.",source_not_playing:"That device is not playing anything right now.",device_offline:"This TV is offline for handoff.",stale_handoff:"The source position changed. Refresh and try again.",profile_mismatch:"Use the same profile that is playing on the source device.",profile_restricted:"Kids and restricted profiles cannot hand off playback.",no_active_profile:"Choose an active profile on the source device.",pin_required:"Unlock this PIN-protected profile first.",device_incompatible:"This TV cannot accept that handoff right now.",rate_limited:"Too many handoff attempts. Wait a moment."};
 return map[code]||(error instanceof Error&&error.message?error.message:"Playback handoff failed. Check both devices and try again.");
}

export function TVHandoff({client,profile,back,onStart}:{client:Client;profile:Profile;back:()=>void;onStart:(handoff:HandoffView,device:ConnectDevice)=>void}){
 const px=usePx();
 const [devices,setDevices]=useState<ConnectDevice[]>([]),[session,setSession]=useState(""),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function load(){
  setLoading(true);setError("");
  try{
   const [me,result]=await Promise.all([client.me(),client.connectDevices()]);
   const rows=Array.isArray(result.devices)?result.devices:[];
   setSession(me.session);
   setDevices(rows.filter(device=>device.id!==me.session&&device.online&&device.playback&&device.playback.item&&device.playback.mediaType&&["playing","paused","buffering","loading"].includes(device.playback.state)));
  }catch(e){setError(friendly(e));}
  finally{setLoading(false);}
 }
 useEffect(()=>{void load();},[client]);
 async function start(device:ConnectDevice){
  if(busy||!device.playback?.item||!device.playback.mediaType)return;
  setBusy(true);setError("");
  try{
   const playback=device.playback;
   const intent:HandoffIntent={item:playback.item!,mediaType:playback.mediaType as HandoffIntent["mediaType"],...(playback.season!=null?{season:playback.season}:{}),...(playback.episode!=null?{episode:playback.episode}:{}),position:Math.max(0,playback.position),...(playback.duration>0?{duration:playback.duration}:{}),confirmed:true};
   if(intent.mediaType==="episode"&&(intent.season==null||intent.episode==null))throw Error("This device did not report an episode position for handoff.");
   const created=await client.connectCreateHandoff({id:Crypto.randomUUID(),targetSessionId:session,sourceSessionId:device.id,profileId:profile.id,intent});
   const accepted=await client.connectAcceptHandoff(created.id);
   onStart(accepted,device);
  }catch(e){setError(friendly(e));}
  finally{setBusy(false);}
 }
 return <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{paddingHorizontal:px(28),paddingVertical:px(20),gap:px(14)}}>
  <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between"}}><FocusButton label="‹ Back" preferred onPress={back}/><Text style={{fontSize:px(13),color:color.soft,fontWeight:"800"}}>MOVIRUNE CONNECT</Text></View>
  <Heading title="Continue on TV" sub="Choose an authorized device playing on this account. Only the title, episode, position and bounded preferences are sent; this TV resolves its own authorized source."/>
  <Message text={error}/>
  {loading?<Loading label="Finding devices playing on your account…"/>:null}
  {!loading&&!error&&devices.length===0?<Text style={s.muted}>No other device is currently playing on your account. Open Movirune on your Linux or Windows desktop, enable remote control in Settings → Devices, start playback, then return here.</Text>:null}
  {devices.map((device,index)=>{
   const playback=device.playback!;
   const progress=playback.duration>0?Math.max(0,Math.min(1,playback.position/playback.duration)):0;
   const title=playback.title||playback.item||"Playing title";
   const episode=playback.season!=null&&playback.episode!=null?"S"+playback.season+" E"+playback.episode+(playback.episodeTitle?" · "+playback.episodeTitle:""):playback.subtitle||"";
   return <FocusButton key={device.id} preferred={index===0} disabled={busy} label={"Continue "+(playback.title||device.device)} onPress={()=>void start(device)} style={{alignItems:"stretch",padding:px(14),backgroundColor:color.panel,gap:px(7)}}>
    <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:px(12)}}>
     <View style={{flex:1,gap:px(4)}}><Text style={{color:color.soft,fontSize:px(12),fontWeight:"800",letterSpacing:1.5}}>{device.device.toUpperCase()} · {playback.state.toUpperCase()}</Text><Text numberOfLines={2} style={{color:color.ink,fontSize:px(24),fontWeight:"900"}}>{title}</Text>{episode?<Text numberOfLines={1} style={{color:color.muted,fontSize:px(15)}}>{episode}</Text>:null}<View style={{height:px(5),backgroundColor:color.line,borderRadius:px(4),overflow:"hidden",marginTop:px(4)}}><View style={{height:"100%",width:Math.round(progress*100)+"%",backgroundColor:color.purple}}/></View><Text style={{color:color.muted,fontSize:px(13)}}>{Math.floor(playback.position/60)} min watched · {Math.max(0,Math.ceil((playback.duration-playback.position)/60))} min left</Text></View>
     <Text style={{color:color.soft,fontSize:px(18),fontWeight:"900"}}>{busy?"Starting…":"Continue ›"}</Text>
    </View>
   </FocusButton>;
  })}
  <FocusButton label="Refresh devices" disabled={busy||loading} onPress={()=>void load()} style={{alignSelf:"flex-start"}}/>
 </ScrollView>;
}
