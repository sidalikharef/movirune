/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useEffect,useState} from "react";
import {grantPeerConsent,hasPeerConsent,revokePeer} from "./peerConsent";
import {Image,Linking,Platform,ScrollView,Text,View} from "react-native";
import type {Client} from "./shared/api";
import type {DeviceSession,Profile} from "./shared/contracts";
import {adultPlayback} from "./tv-policy";
import {testProviderHTTPS} from "./nativePeer";
import {Avatar,FocusButton,Heading,Loading,Logo,Message,color,s,useTVLayout,usePx} from "./TVUI";
const info=require("../app.json").expo as {version:string;android:{versionCode:number}};
const links=[
 {label:"Official website",url:"https://movirune.sidalikharef.cc/"},
 {label:"GitHub project",url:"https://github.com/sidalikharef/movirune"},
 {label:"Developer portfolio",url:"https://sidalikharef.cc/"}
] as const;
export function TVProfile({profile,back,change,signOut,about,devices,handoff,remoteEnabled,remoteBusy,remoteError,remoteAvailable,remoteControllers,toggleRemote}:{profile:Profile;back:()=>void;change:()=>void;signOut:()=>void;about:()=>void;devices:()=>void;handoff:()=>void;remoteEnabled:boolean;remoteBusy:boolean;remoteError:string;remoteAvailable:boolean;remoteControllers:{id:string;device:string}[];toggleRemote:(enabled:boolean)=>void}){
 const l=useTVLayout(),px=usePx();
 return <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{flexGrow:1,paddingHorizontal:l.gutter,paddingVertical:px(16),gap:px(18),justifyContent:"center"}}>
  <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between"}}><Logo compact/><Text style={{fontSize:px(12),letterSpacing:2,color:color.soft,fontWeight:"800"}}>YOUR CINEMA</Text></View>
  <View style={{flexDirection:"row",alignItems:"stretch",gap:px(24)}}>
   <View style={{width:"36%",backgroundColor:color.panel,padding:px(20),borderRadius:px(18),justifyContent:"center",alignItems:"center",gap:px(11),borderWidth:1,borderColor:color.line}}>
    <Avatar profile={profile} size={Math.min(px(112),Math.floor(l.inner*.22))}/>
    <Text style={{fontSize:px(27),color:color.ink,fontWeight:"900"}} numberOfLines={2}>{profile.name}</Text>
    <View style={{paddingHorizontal:px(12),paddingVertical:px(6),backgroundColor:color.panel2,borderRadius:px(16)}}><Text style={{fontSize:px(12),fontWeight:"700",color:color.soft}}>{profile.system_kind==="kids"?"KIDS PROFILE":profile.locked?"PIN PROTECTED":"PERSONAL PROFILE"}</Text></View>
    <Text style={{textAlign:"center",fontSize:px(13),lineHeight:px(18),color:color.muted}}>Your own library and watch history.</Text>
   </View>
   <View style={{flex:1,gap:px(8)}}><Heading title="Your profile" sub="Your account, your way."/>
    <FocusButton label="Back to catalogue" preferred onPress={back} style={{backgroundColor:color.purple}}/>
    <FocusButton label="Switch profile" onPress={change}/>
    <FocusButton label="Devices & sessions" onPress={devices}/>
    <FocusButton label="Continue on TV · from another device" onPress={handoff}/>
    <FocusButton label="About Movirune" onPress={about}/>
    <FocusButton label="Disconnect / Sign out" onPress={signOut} style={{backgroundColor:"#211923"}}/>
    <Text style={{fontSize:px(12),color:color.muted}}>Manage profile settings and add-ons on desktop.</Text>
   </View>
  </View>
  <View style={{backgroundColor:color.panel,padding:px(14),borderRadius:px(14),gap:px(8),borderWidth:1,borderColor:color.line}}>
   <Text style={{fontSize:px(19),color:color.ink,fontWeight:"800"}}>Remote control</Text>
   <Text style={{fontSize:px(13),lineHeight:px(18),color:color.muted}}>Allow an authorized signed-in phone on this account to control playback on this TV. Only validated playback commands are accepted; Kids, restricted and PIN-locked profiles are never remotely controllable.</Text>
   {remoteAvailable?<><FocusButton label={remoteBusy?"Updating…":remoteEnabled?"Disable remote control":"Enable remote control"} disabled={remoteBusy} onPress={()=>toggleRemote(!remoteEnabled)} style={{alignSelf:"flex-start"}}/><Text accessibilityLiveRegion="polite" style={{fontSize:px(13),color:color.muted}}>{remoteControllers.length?"Remote connected: "+remoteControllers.map(controller=>controller.device).join(", "):remoteEnabled?"Remote control is enabled. No phone is connected.":"Remote control is disabled."}</Text></>:<Text style={{fontSize:px(13),color:color.muted}}>Select an adult profile to enable remote control.</Text>}
   {remoteError?<Text accessibilityRole="alert" style={{fontSize:px(13),color:"#ffc7ba"}}>{remoteError}</Text>:null}
  </View>
 </ScrollView>;
}
export function TVAbout({profile,back,testPlayer,testPeer,nativeAvailable}:{profile:Profile;back:()=>void;testPlayer:()=>void;testPeer:()=>void;nativeAvailable:boolean}){
 const l=useTVLayout(),px=usePx(),[error,setError]=useState("");
 const permitted=adultPlayback(profile);
 const [testing,setTesting]=useState(false),[networkStatus,setNetworkStatus]=useState(""),[consentStatus,setConsentStatus]=useState("");
 const [peerEnabled,setPeerEnabled]=useState<boolean|null>(null);
 useEffect(()=>{let live=true;hasPeerConsent(profile.id).then(value=>{if(live)setPeerEnabled(value);}).catch(()=>{if(live)setPeerEnabled(false);});return()=>{live=false;};},[profile.id]);
 async function enableP2p(){try{await grantPeerConsent(profile.id);setPeerEnabled(true);setConsentStatus("P2P playback enabled for this profile.");}catch{setConsentStatus("Could not save P2P preference. Check secure storage and retry.");}}
 async function testNetwork(){if(testing||!permitted)return;setTesting(true);setNetworkStatus("Checking verified HTTPS…");try{await testProviderHTTPS();setNetworkStatus("HTTPS passed (official account diagnostic).");}catch(error){setNetworkStatus(error instanceof Error?error.message:"HTTPS test failed.");}finally{setTesting(false);}}
 function open(url:string){if(!permitted)return;setError("");void Linking.openURL(url).catch(()=>setError("No browser is available. Visit this link from your phone."));}
 return <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{flexGrow:1,paddingHorizontal:l.gutter,paddingVertical:px(14),gap:px(17),justifyContent:"center"}}>
  <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between"}}><FocusButton label="‹ Profile" preferred onPress={back}/><Logo compact/></View>
  <View style={{flexDirection:"row",gap:px(24),alignItems:"stretch"}}>
   <View style={{width:"35%",justifyContent:"center",alignItems:"center",padding:px(14),gap:px(8),borderRadius:px(18),backgroundColor:color.panel,borderWidth:1,borderColor:color.line}}>
    <Image source={require("../assets/icon.png")} style={{width:px(92),height:px(92),borderRadius:px(18)}} resizeMode="contain" accessibilityLabel="Movirune icon"/>
    <Text style={{fontSize:px(28),color:color.ink,fontWeight:"900"}}>Movirune TV</Text>
    <Text style={{color:color.soft,fontSize:px(13),fontWeight:"800"}}>v{info.version} · Build {info.android.versionCode}</Text>
    <Text style={{color:color.muted,fontSize:px(12)}}>Android TV · API {String(Platform.Version)}</Text>
    <Text style={{color:color.muted,fontSize:px(12),textAlign:"center"}}>Free & open source · GPL-3.0-or-later</Text>
   </View>
   <View style={{flex:1,gap:px(8)}}>
    <Text style={{fontSize:px(12),letterSpacing:2,color:color.soft,fontWeight:"800"}}>ABOUT THE APP</Text>
    <Text style={{fontSize:px(22),fontWeight:"800",color:color.ink}}>Your media. Every screen.</Text>
    <Text style={{fontSize:px(14),lineHeight:px(20),color:color.muted}}>Created by Sid-Ali Kharef. An independent open-source media player with one account, your own profiles and a personal library across screens.</Text>
    {permitted?links.map(link=><FocusButton key={link.url} label={link.label+"  ↗"} onPress={()=>open(link.url)}/>):<Text style={s.muted}>movirune.sidalikharef.cc</Text>}
   </View>
  </View>
  <Message text={error}/>
  {permitted?<View style={{gap:px(7),backgroundColor:color.panel,padding:px(12),borderRadius:px(12)}}><Heading title="P2P streaming preference" sub="P2P connects directly to peers and trackers, can expose your IP address, may upload pieces during an active session and caches media locally. Use only authorized distributions."/>{peerEnabled===null?<Text style={s.muted}>Checking preference…</Text>:peerEnabled?<FocusButton label="Disable P2P playback" onPress={()=>void revokePeer(profile.id).then(()=>{setPeerEnabled(false);setConsentStatus("P2P playback disabled for this profile.");},()=>setConsentStatus("Could not save preference. Check secure storage and retry."))}/>:<FocusButton label="Enable P2P playback" onPress={()=>void enableP2p()}/>} {consentStatus?<Text accessibilityLiveRegion="polite" style={s.muted}>{consentStatus}</Text>:null}</View>:null}
  {permitted?<View style={{gap:px(7),backgroundColor:color.panel,padding:px(12),borderRadius:px(12)}}><Heading title="Playback diagnostics" sub="Original local sample · no account history is changed."/><View style={{flexDirection:"row",flexWrap:"wrap",gap:px(8)}}><FocusButton label="Test built-in player" onPress={testPlayer}/>{nativeAvailable?<><FocusButton label="Test native transport" onPress={testPeer}/><FocusButton label={testing?"Checking HTTPS…":"Test source HTTPS"} onPress={()=>void testNetwork()}/></>:null}</View>{networkStatus?<Text accessibilityLiveRegion="polite" style={s.muted}>{networkStatus}</Text>:null}</View>:null}
 </ScrollView>;
}

export function TVDevices({client,back,onToast}:{client:Client;back:()=>void;onToast:(message:string)=>void}){
 const l=useTVLayout(),px=usePx();
 const [sessions,setSessions]=useState<DeviceSession[]>([]),[current,setCurrent]=useState(""),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function load(){setLoading(true);setError("");try{const [rows,me]=await Promise.all([client.sessions(),client.me()]);setSessions(Array.isArray(rows)?rows:[]);setCurrent(me.session);}catch{setError("Authorized devices could not be loaded.");}finally{setLoading(false);}}
 useEffect(()=>{void load();},[client]);
 async function revoke(id:string){if(busy)return;setBusy(true);setError("");try{await client.revokeSession(id);setSessions(rows=>rows.filter(row=>row.id!==id));onToast("Device disconnected.");}catch{setError("That device could not be disconnected.");}finally{setBusy(false);}}
 return <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{flexGrow:1,paddingHorizontal:l.gutter,paddingVertical:px(14),gap:px(12)}}>
  <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between"}}><FocusButton label="‹ Profile" preferred onPress={back}/><Logo compact/></View>
  <Heading title="Devices & sessions" sub="Active sessions on your Movirune account. Last-active and platform labels are reported by the session; online presence is never guessed."/>
  <Message text={error}/>{loading?<Loading label="Loading authorized devices…"/>:null}
  {!loading&&!sessions.length&&!error?<Text style={s.muted}>No active sessions were returned.</Text>:null}
  {sessions.slice(0,20).map((session,index)=><View key={session.id} style={{flexDirection:"row",alignItems:"center",gap:px(12),padding:px(12),borderRadius:px(12),backgroundColor:color.panel,borderWidth:1,borderColor:color.line}}>
   <View style={{flex:1,gap:px(4)}}><Text style={{color:color.ink,fontSize:px(19),fontWeight:"800"}}>{session.device}</Text><Text style={{color:color.muted,fontSize:px(13)}}>{session.id===current?"This TV session":session.id}</Text><Text style={{color:color.muted,fontSize:px(12)}}>{session.last_active_at?"Last active "+new Date(session.last_active_at).toLocaleString():"Last active unavailable"} · expires {new Date(session.expires_at).toLocaleString()}</Text></View>
   {session.id===current?<Text style={{color:"#86efac",fontSize:px(13),fontWeight:"800"}}>Current</Text>:<FocusButton label={"Disconnect "+session.device} preferred={index===0} disabled={busy} onPress={()=>void revoke(session.id)} style={{minHeight:px(36),paddingVertical:px(4)}}/>}
  </View>)}
  <FocusButton label="Refresh devices" onPress={()=>void load()} style={{alignSelf:"flex-start"}}/>
 </ScrollView>;
}
