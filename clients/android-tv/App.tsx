/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useEffect,useRef,useState} from "react";
import {Alert,BackHandler,Image,ScrollView,StyleSheet,Text,View,Platform} from "react-native";
import {SafeAreaProvider,SafeAreaView} from "react-native-safe-area-context";
import * as SecureStore from "expo-secure-store";
import {Client} from "./src/shared/api";
import {safeOrigin,isProgress,mediaIdentity,type Profile,type Media,type PlaybackTarget,type Progress,type HandoffView,type ConnectDevice} from "./src/shared/contracts";
import type {Category} from "./src/shared/browse";
import {adultPlayback,profileList,canPlayTVSource,targetQuery,tvMediaOrigin,tvFocus} from "./src/tv-policy";
import {FocusButton,Field,Logo,Avatar,Heading,Loading,Message,color,s,useTVLayout,usePx} from "./src/TVUI";
import {Catalog,Detail,Sources} from "./src/Screens";
import {TVLibrary} from "./src/TVLibrary";
import {TVHomeScreen,TVDiscoverScreen,TVSearchScreen} from "./src/HomeScreensTV";
import {TVPlayer} from "./src/TVPlayer";
import {PeerTVPlayer} from "./src/PeerTVPlayer";
import {playbackAvailable} from "./src/nativePeer";
import type {Transport} from "./src/shared/sources";
import {Pairing} from "./src/Pairing";
import {TVProfile,TVAbout,TVDevices} from "./src/TVAccount";
import {createTVConnectBridge,useTVConnectHost} from "./src/connectBridge";
import {TVHandoff} from "./src/TVHandoff";
const originValue=process.env.EXPO_PUBLIC_MOVIRUNE_API_ORIGIN??"https://movirune-server.sidalikharef.cc";
const mediaValue=process.env.EXPO_PUBLIC_MOVIRUNE_MEDIA_ORIGIN??"";
const allowDev=__DEV__&&process.env.EXPO_PUBLIC_MOVIRUNE_DEV_HTTP==="1";
const tokenKey="movirune.android-tv.session.v1";
type Page="login"|"profiles"|"browse"|"detail"|"sources"|"player"|"account"|"about"|"devices"|"handoff";
type Tab="home"|"discover"|"movies"|"series"|"anime"|"search"|"library";
const tabs:{id:Tab;label:string}[]=[{id:"home",label:"Home"},{id:"discover",label:"Discover"},{id:"movies",label:"Movies"},{id:"series",label:"Series"},{id:"anime",label:"Anime"},{id:"search",label:"Search"},{id:"library",label:"Library"}];
function connection(){
 try{const api=safeOrigin(originValue,allowDev),media=tvMediaOrigin(mediaValue);
  const key=tokenKey+"."+api.replace(/[^A-Za-z0-9._-]/g,"-");
  const client=new Client(api,{get:()=>SecureStore.getItemAsync(key),set:value=>SecureStore.setItemAsync(key,value,{keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY}),remove:()=>SecureStore.deleteItemAsync(key)},fetch,allowDev,"Android TV");
  return {client,media,error:""};
 }catch{return {client:null,media:"",error:"Invalid deployment API or authorized media origin. Verify the TV app’s build configuration."};}
}
export default function App(){return <SafeAreaProvider><SafeAreaView style={styles.root} edges={["top","right","left","bottom"]}><TVApp/></SafeAreaView></SafeAreaProvider>;}
function TVApp(){
 const l=useTVLayout(),px=usePx();
 const [config]=useState(connection),client=config.client;
 const [page,setPage]=useState<Page>("login"),[tab,setTab]=useState<Tab>("home"),[profile,setProfile]=useState<Profile|null>(null),[profiles,setProfiles]=useState<Profile[]>([]);
 const connectBridge=useRef(createTVConnectBridge());
 const tvConnect=useTVConnectHost({client,profile,restricted:!profile||!adultPlayback(profile),bridge:connectBridge});
 const handoffRef=useRef<{id:string;base?:number}|null>(null);
 const promptedHandoffs=useRef(new Set<string>());
 const watchRef=useRef<((t:PlaybackTarget,handoff?:{id:string;position:number;duration?:number})=>Promise<void>)|null>(null);
 const resolveHandoffRef=useRef<((handoff:HandoffView,fallbackTitle?:string)=>Promise<PlaybackTarget>)|null>(null);
 const [passwordMode,setPasswordMode]=useState(false);
 const [pairingMode,setPairingMode]=useState<"choose"|"signin"|"register">("choose");
 const [loading,setLoading]=useState(!!client),[busy,setBusy]=useState(false),[error,setError]=useState(""),[email,setEmail]=useState(""),[password,setPassword]=useState(""),[remember,setRemember]=useState(false),[pinFor,setPinFor]=useState<Profile|null>(null),[pin,setPin]=useState("");
 const [detail,setDetail]=useState<Media|null>(null),[target,setTarget]=useState<PlaybackTarget|null>(null),[source,setSource]=useState<string|number|Transport|null>(null),[demo,setDemo]=useState(false),[sourceBack,setSourceBack]=useState<Page>("detail");
 const relatedHistory=useRef<Media[]>([]);
 const active=useRef(true),scope=useRef(0),profileRef=useRef(profile),pageRef=useRef(page),lock=useRef(false),checkpoint=useRef<AbortController|null>(null),remembered=useRef<Record<Tab,string|undefined>>({home:undefined,discover:undefined,movies:undefined,series:undefined,anime:undefined,search:undefined,library:undefined});
 profileRef.current=profile;pageRef.current=page;
 function alive(gen:number){return active.current&&scope.current===gen;}
 function clearView(){relatedHistory.current=[];scope.current++;checkpoint.current?.abort();checkpoint.current=null;setDetail(null);setTarget(null);setSource(null);setDemo(false);setPinFor(null);setPin("");setError("");remembered.current={home:undefined,discover:undefined,movies:undefined,series:undefined,anime:undefined,search:undefined,library:undefined};}
 async function openProfiles(gen:number){if(!client)return;const rows=profileList(await client.profiles());if(alive(gen)){setProfiles(rows);setProfile(null);profileRef.current=null;setPage("profiles");setError(rows.length?"":"No selectable profiles. Manage account profiles on desktop.");}}
 useEffect(()=>{active.current=true;if(!client){setLoading(false);return;}const gen=scope.current;
  void client.restore().then(ok=>{if(ok&&alive(gen))return openProfiles(gen);}).catch(()=>{if(alive(gen))setError("Account session unavailable. Sign in again.");}).finally(()=>{if(alive(gen))setLoading(false);});
  return()=>{active.current=false;scope.current++;checkpoint.current?.abort();};
 },[client]);
 async function signIn(){if(!client||lock.current||!email.trim()||!password)return;lock.current=true;setBusy(true);setError("");const gen=++scope.current;const secret=password;setPassword("");
  try{await client.login(email.trim(),secret,remember);if(alive(gen))await openProfiles(gen);}catch{if(alive(gen)){await client.clear().catch(()=>{});setError("Sign-in could not be confirmed. Check credentials and your connection.");setPage("login");}}finally{lock.current=false;if(active.current)setBusy(false);}
 }
 async function signOut(){if(!client||lock.current)return;lock.current=true;setBusy(true);clearView();profileRef.current=null;setProfile(null);setProfiles([]);setRemember(false);try{await client.logout();}catch{await client.clear().catch(()=>{});}finally{if(active.current){setPage("login");setPasswordMode(false);setPairingMode("choose");setBusy(false);lock.current=false;}}}
 async function switchProfile(){if(profile?.system_kind==="kids"||!adultPlayback(profile)){void signOut();return;}if(!client||lock.current)return;clearView();setProfile(null);profileRef.current=null;setProfiles([]);setPage("profiles");setLoading(true);const gen=scope.current;try{await openProfiles(gen);}catch{if(alive(gen))setError("Could not refresh the account profiles.");}finally{if(alive(gen))setLoading(false);}}
 function chooseProfile(p:Profile){if(busy)return;if(p.locked){setPinFor(p);setPin("");setError("");return;}void activate(p);}
 async function activate(p:Profile){if(!client||lock.current||p.locked&&pinFor?.id!==p.id)return;lock.current=true;setBusy(true);setError("");const gen=scope.current;
  try{
   if(p.locked){if(!pin.trim())throw Error("PIN required");await client.unlock(p.id,pin.trim());}
   if(!adultPlayback(p))await client.disableRemember();
   if(!alive(gen))return;clearView();profileRef.current=p;setProfile(p);setTab("home");setPage("browse");
  }catch{if(alive(gen))setError("Profile could not be unlocked. Check the PIN and account.");}finally{lock.current=false;setPin("");if(active.current)setBusy(false);}
 }
 async function resolveHandoffTarget(handoff:HandoffView,fallbackTitle?:string):Promise<PlaybackTarget>{
  const intent=handoff.intent,identity=mediaIdentity(intent.item);let title=fallbackTitle||intent.item;
  if(client&&profileRef.current&&identity){
   try{const result=await client.discovery(profileRef.current.id,{kind:identity.kind,feed:"details",id:identity.id,page:1,language:"en"});const media=result.Items.find(item=>item.id===identity.parent)||result.Items[0];if(media?.Name)title=media.Name;}catch{/* Target resolves metadata best-effort; playback still resolves its own source. */}
  }
  const season=intent.season??identity?.season,episode=intent.episode??identity?.episode;
  return {item:intent.item,title:identity?.kind==="tv"&&season!=null&&episode!=null?title+" · S"+season+" E"+episode:title,series:identity?.kind==="tv"?identity.parent:undefined};
 }
 resolveHandoffRef.current=resolveHandoffTarget;
 async function watch(t:PlaybackTarget,handoff?:{id:string;position:number;duration?:number}){if(!client||!adultPlayback(profileRef.current)||busy||!targetQuery(t))return;const p=profileRef.current!;checkpoint.current?.abort();const c=new AbortController();checkpoint.current=c;const gen=scope.current;setBusy(true);setError("");
  const parent=pageRef.current==="detail"?"detail":pageRef.current==="account"||pageRef.current==="handoff"?"browse":"browse";const next:PlaybackTarget={...t,progress:undefined,base:undefined};
  try{const record=await client.checkpoint(p.id,t.item,c.signal);if(record){next.base=record.revision;if(isProgress(record.value))next.progress=record.value;}else next.base=0;}
  catch{if(!c.signal.aborted&&alive(gen))setError("Saved checkpoint unavailable. Watch history will not be overwritten.");}
  if(handoff&&!c.signal.aborted&&alive(gen)){
   const position=Math.max(0,Math.floor(handoff.position));
   const duration=Math.max(1,Math.floor(handoff.duration&&handoff.duration>0?handoff.duration:Math.max(1,handoff.position)));
   const incoming:Progress={position,duration,completed:false,...(t.series?{series:t.series}:{})};
   const existing=next.progress;
   let choice:"handoff"|"local"|"cancel"="handoff";
   if(existing&&(existing.completed||Math.abs(existing.position-incoming.position)>5)){
    choice=await new Promise<"handoff"|"local"|"cancel">(resolve=>Alert.alert("Resume from another device?","This TV has a saved position at "+Math.floor(existing.position/60)+" min. The other device is at "+Math.floor(position/60)+" min.",[{text:"Use device position",onPress:()=>resolve("handoff")},{text:"Resume on this TV",onPress:()=>resolve("local")},{text:"Cancel",style:"cancel",onPress:()=>resolve("cancel")}],{cancelable:false}));
   }
   if(choice==="cancel"){await client.connectRejectHandoff(handoff.id,"checkpoint_conflict").catch(()=>undefined);setBusy(false);return;}
   if(choice==="handoff"){next.progress=incoming;handoffRef.current={id:handoff.id,base:next.base};}
   else handoffRef.current={id:handoff.id,base:next.base};
  }
  if(!c.signal.aborted&&alive(gen)&&profileRef.current?.id===p.id){setTarget(next);setSourceBack(parent);setPage("sources");setBusy(false);}
 }
 watchRef.current=watch;
 useEffect(()=>{
  if(!client||!profile||!adultPlayback(profile))return;
  let cancelled=false;let timer:ReturnType<typeof setTimeout>|undefined;let inFlight=false;
  const poll=async()=>{
   if(cancelled)return;
   if(!inFlight){
    inFlight=true;
    try{
     const result=await client.connectHandoffPoll();
     if(cancelled)return;
     for(const handoff of Array.isArray(result.incoming)?result.incoming:[]){
      if(promptedHandoffs.current.has(handoff.id))continue;
      promptedHandoffs.current.add(handoff.id);
      Alert.alert("Continue on TV?",handoff.sourceDevice+" is playing "+handoff.intent.item+". Continue here from "+Math.floor(handoff.intent.position/60)+" min?",[
       {text:"Decline",style:"cancel",onPress:()=>{void client.connectRejectHandoff(handoff.id,"user_declined").catch(()=>undefined);}},
       {text:"Continue",onPress:()=>{void (async()=>{try{const accepted=await client.connectAcceptHandoff(handoff.id);const nextTarget=await (resolveHandoffRef.current?resolveHandoffRef.current(accepted):Promise.resolve({item:accepted.intent.item,title:accepted.intent.item} as PlaybackTarget));await watchRef.current?.(nextTarget,{id:accepted.id,position:accepted.intent.position,duration:accepted.intent.duration});}catch(error){Alert.alert("Movirune TV",error instanceof Error?error.message:"Handoff could not start.");}})();}},
      ],{cancelable:false});
     }
    }catch{/* transient; next poll retries */}
    finally{inFlight=false;}
   }
   if(!cancelled)timer=setTimeout(()=>void poll(),3000);
  };
  timer=setTimeout(()=>void poll(),1200);
  return()=>{cancelled=true;if(timer)clearTimeout(timer);};
 },[client,profile?.id]);
 function openMedia(m:Media){if(busy)return;remembered.current[tab]=m.id;relatedHistory.current=[];setDetail(m);setPage("detail");setError("");}
 function openRelated(m:Media){if(busy||!detail)return;relatedHistory.current=[...relatedHistory.current,detail].slice(-8);setDetail(m);setPage("detail");setError("");}
 function leaveDetail(){const prior=relatedHistory.current.pop();if(prior){setDetail(prior);}else{setDetail(null);setPage("browse");}setError("");}
 function chooseTab(next:Tab){relatedHistory.current=[];checkpoint.current?.abort();setBusy(false);setDetail(null);setTarget(null);setSource(null);setDemo(false);setTab(next);setError("");setPage("browse");}
 function startPlayback(url:string|Transport){const p=profileRef.current;if(!client||pageRef.current!=="sources"||!p||!adultPlayback(p)||!target)return;try{if(typeof url==="object"){if(!playbackAvailable)throw Error("Missing native player");setSource(url);}else setSource(canPlayTVSource(url,config.media,p,true));setDemo(false);setPage("player");}catch{setError("Source is not authorized on this TV.");}}
 function localTest(){if(!adultPlayback(profileRef.current))return;setTarget({item:"local-demo",title:"Movirune original player test"});setSource(require("./assets/demo/player-test.mp4"));setDemo(true);setPage("player");}
 function peerTest(){if(!adultPlayback(profileRef.current)||!playbackAvailable)return;setTarget({item:"local-peer-demo",title:"Movirune native transport test"});setSource(null);setDemo(true);setPage("player");}
 function finishPlayback(){setSource(null);if(demo){setTarget(null);setDemo(false);setPage("about");}else setPage("sources");}
 function back(){
  if(busy){checkpoint.current?.abort();setBusy(false);return true;}
  if(page==="profiles"&&pinFor){setPinFor(null);setPin("");return true;}
  if(page==="detail"){leaveDetail();return true;}
  if(page==="sources"){setTarget(null);setPage(sourceBack);return true;}
  if(page==="about"||page==="devices"||page==="handoff"){setPage("account");return true;}
  if(page==="account"){setPage("browse");return true;}
  if(page==="browse"&&tab!=="home"){chooseTab("home");return true;}
  if(page==="browse"){Alert.alert("Exit Movirune TV?","Your current profile will close.",[{text:"Stay",style:"cancel"},{text:"Exit",onPress:()=>BackHandler.exitApp()}]);return true;}
  return false;
 }
 useEffect(()=>{const sub=BackHandler.addEventListener("hardwareBackPress",()=>page==="player"?false:back());return()=>sub.remove();},[page,tab,busy,pinFor,sourceBack]);
 if(!client)return <View style={styles.center}><Logo/><Heading title="Movirune TV" sub={config.error}/></View>;
 if(loading)return <View style={styles.center}><Logo/><Loading label="Connecting your cinema…"/></View>;
 if(page==="login")return <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{flexGrow:1,paddingHorizontal:l.gutter,paddingVertical:px(20),justifyContent:"center"}}>
  <View style={{flexDirection:"row",alignItems:"center",gap:px(28)}}>
   <View style={{flex:1.15,gap:px(14)}}><Logo/><Text style={{fontSize:px(12),letterSpacing:3,color:color.soft,fontWeight:"800"}}>YOUR PERSONAL CINEMA</Text>
    <Text style={{fontSize:px(46),lineHeight:px(49),color:color.ink,fontWeight:"900"}}>Every story.\nOne screen.</Text>
    <Text style={{fontSize:px(17),lineHeight:px(24),color:color.muted}}>Movies, series, anime and your watch history, together on the big screen.</Text>
    <Text style={{fontSize:px(13),color:color.muted}}>Navigate with your remote · OK to select</Text>
   </View>
   <View style={{flex:1,gap:px(10),padding:px(18),borderRadius:px(16),backgroundColor:color.panel,borderWidth:1,borderColor:color.line}}>
    {passwordMode?<Heading title="Sign in with password" sub="Use your existing Movirune account."/>:pairingMode==="choose"?<Heading title="Welcome to Movirune TV" sub="Use your phone to sign in or create a free account."/>:<Heading title={pairingMode==="register"?"Create a free account":"Sign in with your phone"} sub={pairingMode==="register"?"Scan with your phone to create a free account and confirm this TV.":"Scan with your phone to sign in and confirm this TV."}/>}
    {passwordMode?<>
    <Field placeholder="Email address" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" maxLength={254} editable={!busy}/>
    <Field placeholder="Password" value={password} onChangeText={setPassword} secureTextEntry editable={!busy} onSubmitEditing={()=>void signIn()}/>
    <FocusButton label={remember?"✓ Remember this TV":"Remember this TV (optional)"} active={remember} onPress={()=>setRemember(v=>!v)} disabled={busy}/>
    <Message text={error}/>
    <FocusButton label={busy?"Signing in…":"Sign in"} onPress={()=>void signIn()} disabled={busy||!email.trim()||!password} preferred style={{backgroundColor:color.purple}}/>
    <Text style={{fontSize:px(12),lineHeight:px(17),color:color.muted}}>Forgot your password? Use password recovery in Movirune on your phone or desktop, then sign in with the new password.</Text>
    <FocusButton label="Use phone QR instead" onPress={()=>{setPassword("");setError("");setPasswordMode(false);setPairingMode("choose");}} disabled={busy}/></>:pairingMode==="choose"?<>
    <FocusButton label="Sign in with phone" preferred onPress={()=>{setError("");setPairingMode("signin");}} style={{backgroundColor:color.purple}}/>
    <FocusButton label="Create free account" onPress={()=>{setError("");setPairingMode("register");}}/>
    <FocusButton label="Sign in with password" onPress={()=>{setError("");setPasswordMode(true);}}/>
    <Message text={error}/>
    <Text style={{fontSize:px(13),lineHeight:px(18),color:color.muted}}>Movirune is free and open source. No subscription or payment is required.</Text>
    <Text style={{fontSize:px(12),lineHeight:px(17),color:color.muted}}>Both phone actions use the official first-party QR pairing page. No Movirune phone app is required.</Text>
    </>:<>
    <Pairing intent={pairingMode} client={client} remember={remember} onPassword={()=>{setError("");setPasswordMode(true);}} onApproved={async()=>{const gen=++scope.current;try{await openProfiles(gen);}catch{await client.clear().catch(()=>{});throw Error("Account profiles unavailable.");}}}/>
    <FocusButton label={remember?"✓ Remember this TV":"Remember this TV (optional)"} active={remember} onPress={()=>setRemember(v=>!v)}/>
    <FocusButton label="Back" onPress={()=>{setPassword("");setError("");setPairingMode("choose");}}/>
    </>}
    {!passwordMode&&pairingMode==="choose"&&<Text style={{fontSize:px(12),lineHeight:px(17),color:color.muted}}>Already have an account? Password sign-in remains available for registered users.</Text>}
   </View>
  </View>
 </ScrollView>;
 if(page==="profiles")return <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{flexGrow:1,justifyContent:"center",alignItems:"center",paddingHorizontal:l.gutter,paddingVertical:px(10),gap:px(10)}}><Logo/><Text style={{fontSize:px(30),fontWeight:"900",color:color.ink}}>{pinFor?"Unlock profile":"Who's watching?"}</Text>
 <Text style={{fontSize:px(15),color:color.muted}}>{pinFor?"Enter the profile PIN to continue.":"Choose your cinema experience."}</Text><Message text={error}/>
  {pinFor?<View style={{width:Math.min(l.inner,px(390)),gap:px(7),alignItems:"stretch",padding:px(10),backgroundColor:color.panel,borderRadius:px(14)}}><View style={{alignItems:"center",gap:px(7)}}><Avatar profile={pinFor} size={Math.min(l.avatar,px(65))}/><Text style={[s.action,{fontSize:px(19)}]}>{pinFor.name}</Text></View><Field value={pin} onChangeText={setPin} secureTextEntry keyboardType="number-pad" placeholder="Profile PIN" maxLength={12} editable={!busy} onSubmitEditing={()=>void activate(pinFor)}/><FocusButton label="Unlock" onPress={()=>void activate(pinFor)} disabled={busy||!pin.trim()} preferred style={{backgroundColor:color.purple}}/><FocusButton label="Choose another profile" onPress={()=>{setPinFor(null);setPin("");}} disabled={busy}/></View>:<View style={{flexDirection:"row",flexWrap:"wrap",justifyContent:"center",gap:l.gap,maxWidth:l.inner}}>{profiles.map((p,i)=><FocusButton key={p.id} label={p.name+(p.locked?" · PIN protected":"")} preferred={i===0} disabled={busy} onPress={()=>chooseProfile(p)} style={{width:l.avatar+px(24),alignItems:"center",gap:px(7),padding:px(9),backgroundColor:color.panel}}><Avatar profile={p} size={l.avatar}/><Text style={[s.action,{fontSize:px(17),maxWidth:"100%"}]} numberOfLines={1}>{p.name}</Text><Text style={{fontSize:px(12),color:color.muted}} numberOfLines={1}>{p.system_kind==="kids"?"Kids":p.locked?"PIN protected":!adultPlayback(p)?"Restricted":"Personal"}</Text></FocusButton>)}</View>}
  <FocusButton label="Sign out" onPress={()=>void signOut()} disabled={busy} style={{alignSelf:"center",paddingVertical:px(4),minHeight:px(30)}}/></ScrollView>;
 if(!profile)return <View style={styles.center}><Heading title="Profile required"/><FocusButton label="Sign in again" onPress={()=>void signOut()}/></View>;
 if(page==="player"&&target){
  const save=async(progress:Progress,key:string,base:number)=>{if(!adultPlayback(profileRef.current)||profileRef.current?.id!==profile.id)throw Error("Profile changed");const result=await client.sync(profile.id,target.item,base,progress,key);if(!Array.isArray(result.revisions)||result.revisions.length!==1||!Number.isSafeInteger(result.revisions[0])||result.revisions[0]!<=base)throw Error("Progress not verified.");return result;};
  const remoteLabel=tvConnect.controllers.length?"Remote · "+tvConnect.controllers.map(controller=>controller.device).join(", "):undefined;
  const onFirstFrame=()=>{const handoff=handoffRef.current;if(!handoff)return;handoffRef.current=null;void client?.connectHandoffStarted(handoff.id,handoff.base).catch(()=>undefined);};
  if(demo&&source===null)return <PeerTVPlayer play="diagnostic" target={target} close={finishPlayback} connectBridge={connectBridge} remoteLabel={remoteLabel}/>;
  if(source&&typeof source==="object")return <PeerTVPlayer play={source} target={target} save={save} close={finishPlayback} connectBridge={connectBridge} remoteLabel={remoteLabel} onFirstFrame={onFirstFrame}/>;
  if(source!==null)return <TVPlayer key={target.item+(demo?"-demo":"-play")} source={source} origin={config.media} target={target} demo={demo} close={finishPlayback} save={save} connectBridge={connectBridge} remoteLabel={remoteLabel} onFirstFrame={onFirstFrame}/>;
 }

 if(page==="handoff")return <View style={styles.root}><TVHandoff client={client} profile={profile} back={()=>setPage("account")} onStart={(handoff,device)=>{void (async()=>{const nextTarget=await (resolveHandoffRef.current?resolveHandoffRef.current(handoff,device.playback?.title):Promise.resolve({item:handoff.intent.item,title:handoff.intent.item} as PlaybackTarget));await watch(nextTarget,{id:handoff.id,position:handoff.intent.position,duration:handoff.intent.duration});})();}}/></View>;
 if(page==="detail"&&detail)return <View style={styles.root}><Message text={error}/>{busy?<Loading label="Checking playback checkpoint…"/>:null}<Detail key={detail.id} client={client} profile={profile} media={detail} onRelated={openRelated} onBack={leaveDetail} onWatch={t=>void watch(t)}/></View>;
 if(page==="sources"&&target)return <View style={styles.root}><Message text={error}/><Sources key={profile.id+":"+target.item} client={client} profile={profile} target={target} origin={config.media} onBack={()=>{setTarget(null);setPage(sourceBack);}} onPlay={startPlayback}/></View>;
 if(page==="account")return <TVProfile profile={profile} back={()=>setPage("browse")} change={()=>void switchProfile()} signOut={()=>Alert.alert("Disconnect from Movirune?","Your library stays with your account.",[{text:"Cancel",style:"cancel"},{text:"Sign out",style:"destructive",onPress:()=>void signOut()}])} devices={()=>setPage("devices")} about={()=>setPage("about")} handoff={()=>setPage("handoff")} remoteEnabled={tvConnect.enabled} remoteBusy={tvConnect.busy} remoteError={tvConnect.error} remoteAvailable={tvConnect.available} remoteControllers={tvConnect.controllers} toggleRemote={(enabled)=>void tvConnect.toggle(enabled)}/>;
 if(page==="about")return <TVAbout profile={profile} back={()=>setPage("account")} testPlayer={localTest} testPeer={peerTest} nativeAvailable={playbackAvailable}/>;
 if(page==="devices")return <TVDevices client={client} back={()=>setPage("account")} onToast={message=>Alert.alert("Movirune TV",message)}/>;

 const selectedCategory:Category=tab==="movies"?"movies":tab==="series"?"series":tab==="anime"?"anime":"all";
 return <View style={styles.root}><View style={[styles.header,{height:l.nav,paddingHorizontal:l.gutter,gap:px(10),paddingVertical:px(4)}]}><Logo compact/>
 <ScrollView horizontal style={{flex:1}} contentContainerStyle={{alignItems:"center",gap:px(3),paddingHorizontal:px(2)}} showsHorizontalScrollIndicator={false}>
 {tabs.map(item=><FocusButton key={item.id} label={item.label} active={tab===item.id} onPress={()=>chooseTab(item.id)} style={{paddingHorizontal:px(9),minHeight:px(36),paddingVertical:px(4),backgroundColor:tab===item.id?color.panel2:"transparent"}}><Text style={{color:tab===item.id?color.ink:color.muted,fontWeight:"700",fontSize:px(14)}}>{item.label}</Text></FocusButton>)}
 </ScrollView><FocusButton label={"Profile: "+profile.name} onPress={()=>setPage("account")} style={{padding:px(3),minHeight:0,backgroundColor:color.panel2,borderRadius:px(20)}}><Avatar profile={profile} size={px(30)}/></FocusButton></View>
 <Message text={error}/>{busy?<Loading label="Checking playback checkpoint…"/>:null}
 {tab==="library"?<TVLibrary key={profile.id+"-library"} client={client} profile={profile} onWatch={t=>void watch(t)} onOpen={openMedia}/>
 :tab==="home"?<TVHomeScreen key={profile.id+":home"} client={client} profile={profile} rememberedId={remembered.current.home} onRemember={id=>{remembered.current.home=id;}}
    onOpen={openMedia}
    onWatch={m=>{if(!adultPlayback(profileRef.current)){openMedia(m);return;}void watch({item:m.id,title:m.Name,imdb:m.IMDB});}}
    onResume={(progress,m)=>{if(!adultPlayback(profileRef.current)){openMedia(m);return;}void watch({item:progress.key,title:m.Name+(progress.season!=null&&progress.episode!=null?" · S"+progress.season+" E"+progress.episode:""),series:m.id,imdb:m.IMDB});}}/>
 :tab==="discover"?<TVDiscoverScreen key={profile.id+":discover"} client={client} profile={profile} rememberedId={remembered.current.discover} onRemember={id=>{remembered.current.discover=id;}} onOpen={openMedia} onWatch={m=>{if(!adultPlayback(profileRef.current)){openMedia(m);return;}void watch({item:m.id,title:m.Name,imdb:m.IMDB});}}/>
 :tab==="search"?<TVSearchScreen key={profile.id+":search"} client={client} profile={profile} rememberedId={remembered.current.search} onRemember={id=>{remembered.current.search=id;}} onOpen={openMedia}/>
 :<Catalog key={profile.id+":"+tab} client={client} profile={profile} category={selectedCategory} search={false} remembered={remembered.current[tab]} onRemember={id=>{remembered.current[tab]=id;}} onChoose={openMedia}/>}
 </View>;
}
const styles=StyleSheet.create({root:{flex:1,backgroundColor:color.bg},header:{flexDirection:"row",alignItems:"center",backgroundColor:color.bg,borderBottomWidth:1,borderBottomColor:color.line},nav:{flex:1,flexDirection:"row",flexWrap:"wrap",gap:7},center:{flex:1,alignItems:"center",justifyContent:"center",gap:20,padding:30},auth:{padding:35,gap:16,maxWidth:620,width:"100%",alignSelf:"center"},select:{padding:35,gap:18},pin:{maxWidth:450,gap:16},profileGrid:{flexDirection:"row",flexWrap:"wrap",gap:15}});
