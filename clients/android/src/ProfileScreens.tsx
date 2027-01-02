/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useEffect,useState} from "react";
import {Image,Linking,Platform,Pressable,ScrollView,StyleSheet,Text,View} from "react-native";
import type {Profile} from "./contracts";
import {CinemaBackground} from "./AuthScreens";
import {testProviderHTTPS} from "./nativePeer";
import {grantPeerConsent,hasPeerConsent,revokePeer} from "./peerConsent";
const info=require("../app.json").expo as {version:string};
const art:Record<string,number>={
  "abstract-geo":require("../assets/avatars/abstract-geo.jpg"),
  "abstract-mosaic":require("../assets/avatars/abstract-mosaic.jpg"),
  "abstract-waves":require("../assets/avatars/abstract-waves.jpg"),
  "animals-cat":require("../assets/avatars/animals-cat.jpg"),
  "animals-fox":require("../assets/avatars/animals-fox.jpg"),
  "animals-owl":require("../assets/avatars/animals-owl.jpg"),
  "animals-panda":require("../assets/avatars/animals-panda.jpg"),
  "cartoon-cloud":require("../assets/avatars/cartoon-cloud.jpg"),
  "cartoon-monster":require("../assets/avatars/cartoon-monster.jpg"),
  "cartoon-star":require("../assets/avatars/cartoon-star.jpg"),
  "fantasy-dragon":require("../assets/avatars/fantasy-dragon.jpg"),
  "fantasy-unicorn":require("../assets/avatars/fantasy-unicorn.jpg"),
  "fantasy-wizard":require("../assets/avatars/fantasy-wizard.jpg"),
  "kids-balloon":require("../assets/avatars/kids-balloon.jpg"),
  "kids-dino":require("../assets/avatars/kids-dino.jpg"),
  "kids-rainbow":require("../assets/avatars/kids-rainbow.jpg"),
  "nature-leaf":require("../assets/avatars/nature-leaf.jpg"),
  "nature-mountain":require("../assets/avatars/nature-mountain.jpg"),
  "nature-sunset":require("../assets/avatars/nature-sunset.jpg"),
  "robots-amber":require("../assets/avatars/robots-amber.jpg"),
  "robots-blue":require("../assets/avatars/robots-blue.jpg"),
  "robots-mint":require("../assets/avatars/robots-mint.jpg"),
  "space-astronaut":require("../assets/avatars/space-astronaut.jpg"),
  "space-planet":require("../assets/avatars/space-planet.jpg"),
  "space-rocket":require("../assets/avatars/space-rocket.jpg"),
};
const palette:Record<string,string>={orbit:"#6d4ac7",ember:"#914663",aurora:"#397a90",tide:"#286775",meadow:"#456c48",violet:"#653da9"};
const c={bg:"#07070c",surface:"#12131a",line:"#ffffff1a",ink:"#f5f3ff",muted:"#a8a6b8",brand:"#8b5cf6",soft:"#c4b5fd"};
export function Avatar({profile,size=64}:{profile:Pick<Profile,"name"|"avatar">;size?:number}){
 const picture=Object.hasOwn(art,profile.avatar)?art[profile.avatar]:undefined;
 const sizeStyle={width:size,height:size,borderRadius:Math.round(size*.29)};
 return <View style={[s.avatar,sizeStyle,{backgroundColor:Object.hasOwn(palette,profile.avatar)?palette[profile.avatar]:"#39316c"}]}>{picture?<Image source={picture} style={{width:size-2,height:size-2,borderRadius:Math.round(size*.29)-1}} resizeMode="contain" fadeDuration={0} accessibilityLabel={profile.name+" avatar"}/>:<Text style={[s.initial,{fontSize:size*.42}]}>{profile.name.slice(0,1).toUpperCase()}</Text>}</View>;
}
export function BackControl({back,label="Back"}:{back:()=>void;label?:string}){
 return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={back} style={s.back}><Image source={require("../assets/nav/back.png")} style={s.backIcon}/><Text style={s.action}>{label}</Text></Pressable>;
}
export function AccountPage({profile,busy,back,change,signOut,about,security,connect}:{profile:Profile;busy:boolean;back:()=>void;change:()=>void;signOut:()=>void;about:()=>void;security:()=>void;connect:()=>void}){
 return <View style={s.scene}><CinemaBackground/><ScrollView contentContainerStyle={s.body} showsVerticalScrollIndicator={false}>
 <BackControl back={back}/><Text style={s.eyebrow}>YOUR ACCOUNT</Text><Text style={s.title}>Your cinema.</Text>
 <View style={s.profileCard}><Avatar profile={profile} size={94}/><Text style={s.name}>{profile.name}</Text><View style={s.tag}><Text style={s.tagText}>{profile.system_kind==="kids"?"KIDS PROFILE":profile.locked?"PIN PROTECTED":"PERSONAL PROFILE"}</Text></View><Text style={s.muted}>Connected to your Movirune account</Text></View>
 <View style={s.group}><Pressable accessibilityRole="button" disabled={busy} onPress={change} style={s.actionRow}><View style={s.flex}><Text style={s.action}>Change profile</Text><Text style={s.muted}>{profile.system_kind==="kids"?"Requires account sign-in":"Choose another profile on this account"}</Text></View><Text style={s.chevron}>›</Text></Pressable>
 <Pressable accessibilityRole="button" onPress={security} style={s.actionRow}><View style={s.flex}><Text style={s.action}>Profile, password & devices</Text><Text style={s.muted}>Edit profile, secure your account and manage sessions</Text></View><Text style={s.chevron}>›</Text></Pressable>
 <Pressable accessibilityRole="button" onPress={connect} style={s.actionRow}><View style={s.flex}><Text style={s.action}>Remote control</Text><Text style={s.muted}>Control playback on your other Movirune devices</Text></View><Text style={s.chevron}>›</Text></Pressable>
 <Pressable accessibilityRole="button" onPress={about} style={s.actionRow}><View style={s.flex}><Text style={s.action}>About Movirune</Text><Text style={s.muted}>Project, creator and open-source information</Text></View><Text style={s.chevron}>›</Text></Pressable></View>
 <Pressable accessibilityRole="button" disabled={busy} onPress={signOut} style={[s.signout,busy&&s.disabled]}><Text style={s.signoutText}>{busy?"Signing out…":"Disconnect / Sign out"}</Text></Pressable>
 <Text style={s.footer}>Add-on and advanced provider configuration remain available on desktop.</Text>
 </ScrollView></View>;
}
const links=[{label:"Official website",url:"https://movirune.sidalikharef.cc/"},{label:"GitHub project",url:"https://github.com/sidalikharef/movirune"},{label:"Developer portfolio",url:"https://sidalikharef.cc/"}] as const;
export function AboutPage({profileId,back,testPlayer,testPeer,peerAvailable}:{profileId:string;back:()=>void;testPlayer:()=>void;testPeer:()=>void;peerAvailable:boolean}){
 const [testing,setTesting]=useState(false),[networkStatus,setNetworkStatus]=useState(""),[consentStatus,setConsentStatus]=useState("");
 const [peerEnabled,setPeerEnabled]=useState<boolean|null>(null);
 useEffect(()=>{let live=true;hasPeerConsent(profileId).then(value=>{if(live)setPeerEnabled(value);}).catch(()=>{if(live)setPeerEnabled(false);});return()=>{live=false;};},[profileId]);
 async function enableP2p(){try{await grantPeerConsent(profileId);setPeerEnabled(true);setConsentStatus("P2P playback enabled for this profile.");}catch{setConsentStatus("Could not save P2P preference. Check secure storage and retry.");}}
 async function testNetwork(){if(testing)return;setTesting(true);setNetworkStatus("Checking verified HTTPS…");try{await testProviderHTTPS();setNetworkStatus("HTTPS passed (official account diagnostic).");}catch(error){setNetworkStatus(error instanceof Error?error.message:"HTTPS test failed.");}finally{setTesting(false);}}
 return <View style={s.scene}><CinemaBackground/><ScrollView contentContainerStyle={s.body} showsVerticalScrollIndicator={false}><BackControl back={back}/><View style={s.aboutHero}><Image source={require("../assets/icon.png")} style={s.appMark}/><Text style={s.title}>Movirune</Text><Text style={s.eyebrow}>VERSION {info.version}</Text><Text style={s.muted}>Your media. Every screen.</Text></View>
 <View style={s.group}><Text style={s.name}>About the developer</Text><Text style={s.action}>Sid-Ali Kharef</Text><Text style={s.muted}>Creator of Movirune, an independent open-source media player. One account, your profiles and your personal library, across screens.</Text></View>
 <View style={s.group}>{links.map(link=><Pressable key={link.url} accessibilityRole="link" onPress={()=>void Linking.openURL(link.url).catch(()=>{})} style={s.actionRow}><Text style={s.action}>{link.label}</Text><Text style={s.chevron}>↗</Text></Pressable>)}</View>
 <View style={s.group}><Text style={s.action}>P2P streaming preference</Text><Text style={s.muted}>P2P connects directly to peers and trackers, can expose your IP address, may upload pieces during an active session and caches media locally. Use only authorized distributions.</Text>{peerEnabled===null?<Text style={s.muted}>Checking preference…</Text>:peerEnabled?<Pressable accessibilityRole="button" onPress={()=>void revokePeer(profileId).then(()=>{setPeerEnabled(false);setConsentStatus("P2P playback disabled for this profile.");},()=>setConsentStatus("Could not save preference. Check secure storage and retry."))} style={s.actionRow}><Text style={s.action}>Disable P2P playback</Text><Text style={s.chevron}>›</Text></Pressable>:<Pressable accessibilityRole="button" onPress={()=>void enableP2p()} style={s.actionRow}><Text style={s.action}>Enable P2P playback</Text><Text style={s.chevron}>›</Text></Pressable>}{consentStatus?<Text accessibilityLiveRegion="polite" style={s.muted}>{consentStatus}</Text>:null}</View>
 <Pressable accessibilityRole="button" onPress={testPlayer} style={s.actionRow}><Text style={s.action}>Test built-in player</Text><Text style={s.chevron}>›</Text></Pressable>
 <Pressable accessibilityRole="button" onPress={testPeer} style={s.actionRow}><Text style={s.action}>{peerAvailable?"Test native peer transport":"Native peer test · standalone build"}</Text><Text style={s.chevron}>›</Text></Pressable>
 {Platform.OS==="android"&&peerAvailable?<><Pressable accessibilityRole="button" disabled={testing} onPress={()=>void testNetwork()} style={s.actionRow}><Text style={s.action}>{testing?"Checking HTTPS…":"Test source HTTPS"}</Text><Text style={s.chevron}>›</Text></Pressable>{networkStatus?<Text accessibilityLiveRegion="polite" style={s.muted}>{networkStatus}</Text>:null}</>:null}
 <Text style={s.footer}>GPL-3.0-or-later • Original silent test clip included</Text></ScrollView></View>;
}
const s=StyleSheet.create({scene:{flex:1,backgroundColor:c.bg},body:{padding:24,gap:18,paddingBottom:40},flex:{flex:1},
 avatar:{overflow:"hidden",alignItems:"center",justifyContent:"center",borderWidth:1,borderColor:"#c4b5fd35"},initial:{fontWeight:"900",color:c.ink},
 back:{alignSelf:"flex-start",minHeight:44,flexDirection:"row",alignItems:"center",gap:7,paddingRight:12},backIcon:{width:23,height:23,tintColor:c.soft},action:{color:c.ink,fontWeight:"700",fontSize:16},title:{color:c.ink,fontSize:32,fontWeight:"900",letterSpacing:-.6},eyebrow:{color:c.soft,fontWeight:"800",fontSize:11,letterSpacing:1.6},
 profileCard:{backgroundColor:"#12131ae8",borderWidth:1,borderColor:c.line,borderRadius:24,alignItems:"center",padding:24,gap:12},name:{color:c.ink,fontSize:24,fontWeight:"800"},muted:{color:c.muted,fontSize:14,lineHeight:21},tag:{backgroundColor:"#8b5cf620",borderRadius:99,paddingHorizontal:14,paddingVertical:7},tagText:{color:c.soft,fontSize:11,fontWeight:"700",letterSpacing:.6},
 group:{backgroundColor:"#12131ae8",borderWidth:1,borderColor:c.line,borderRadius:20,padding:16,gap:12},actionRow:{minHeight:54,flexDirection:"row",alignItems:"center",gap:10,justifyContent:"space-between"},chevron:{color:c.soft,fontSize:24},signout:{backgroundColor:"#fda4af12",borderWidth:1,borderColor:"#fda4af35",borderRadius:16,minHeight:52,alignItems:"center",justifyContent:"center"},signoutText:{color:"#fda4af",fontWeight:"800",fontSize:16},disabled:{opacity:.45},
 footer:{fontSize:12,color:c.muted,textAlign:"center",lineHeight:20},aboutHero:{alignItems:"center",gap:10,paddingVertical:14},appMark:{width:104,height:104,borderRadius:30}
});
