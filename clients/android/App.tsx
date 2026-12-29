import React,{useCallback,useEffect,useMemo,useRef,useState} from "react";
import {ActivityIndicator,Alert,AppState,BackHandler,FlatList,Image,Platform,Pressable,ScrollView,StatusBar,StyleSheet,Switch,Text,TextInput,View,useWindowDimensions} from "react-native";
import {SafeAreaProvider,SafeAreaView} from "react-native-safe-area-context";
import * as SecureStore from "expo-secure-store";
import * as Crypto from "expo-crypto";
import {VideoView,useVideoPlayer} from "expo-video";
import {Client,ApiError} from "./src/api";
import {art,isProgress,mediaIdentity,safeOrigin,type Entry,type Media,type Profile,type PlaybackTarget,type Chapter} from "./src/contracts";
import {appendUnique,catalogueRequests,categories,combinePages,CatalogueCache,type Category} from "./src/browse";
import {CinemaBackground,IntroScreens,LoadingState,LoginScreen,SplashScreen} from "./src/AuthScreens";
import {enabledProviderInfo,mobileSources,streamQuery,type MobileSource,type ProviderInfo} from "./src/sources";
import {AccountPage,AboutPage,Avatar,BackControl} from "./src/ProfileScreens";
import {DetailScreen} from "./src/DetailScreen";
import {initialSeason} from "./src/episodes";
import {NativePlayback} from "./src/NativePlayback";
import {configure,resolveProfile,type ProviderSettings} from "./src/resolve";
import {transportLabel,type Transport} from "./src/sources";
import {openPeerDiagnostic,peerAvailable,playbackAvailable} from "./src/nativePeer";
import {describeSourceCapabilities,emptySourceState} from "./src/sourceDiagnosis";

const colors={bg:"#07070c",surface:"#12131a",raised:"#1a1c26",ink:"#f5f3ff",muted:"#a8a6b8",brand:"#8b5cf6",accent:"#6366f1",line:"#ffffff1a",error:"#fda4af"};
const apiOrigin=process.env.EXPO_PUBLIC_MOVIRUNE_API_ORIGIN||"https://movirune-server.sidalikharef.cc";
const mediaOrigin=process.env.EXPO_PUBLIC_MOVIRUNE_MEDIA_ORIGIN||apiOrigin;
const storageKey=Platform.OS==="ios"?"movirune.ios.refresh.v1":"movirune.android.refresh.v1";
const store={
 async get(){const saved=await SecureStore.getItemAsync(storageKey);if(!saved)return null;try{const v=JSON.parse(saved) as {origin?:string;refresh?:string};if(v.origin===apiOrigin&&typeof v.refresh==="string"&&v.refresh)return v.refresh;}catch{}await SecureStore.deleteItemAsync(storageKey);return null;},
 async set(refresh:string){await SecureStore.setItemAsync(storageKey,JSON.stringify({origin:apiOrigin,refresh}),{keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY});},
 async remove(){await SecureStore.deleteItemAsync(storageKey);},
};
const labelError=(e:unknown)=>e instanceof ApiError?e.status===401?"Your session expired. Sign in again.":e.status===403?"This action is not allowed for this profile.":e.status===409?"This checkpoint changed on another device. Reload before saving.":e.status===503?"Metadata is unavailable on the server.":e.status===429?"Too many requests. Try again in a moment.":"The server could not complete this request.":e instanceof Error?e.message:"Something went wrong.";
function Button({title,onPress,disabled=false,secondary=false}:{title:string;onPress:()=>void;disabled?:boolean;secondary?:boolean}){return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={[styles.button,secondary&&styles.secondary,disabled&&styles.disabled]}><Text style={styles.buttonText}>{title}</Text></Pressable>;}
function Brand(){return <View style={styles.brandLockup}><Image source={require("./assets/icon.png")} style={styles.brandMark} accessibilityLabel="Movirune"/><Text style={styles.brandText}>movirune</Text></View>;}
function Message({message}:{message:string}){return message?<Text accessibilityRole="alert" style={styles.error}>{message}</Text>:null;}
function Heading({title,caption}:{title:string;caption?:string}){return <View><Text style={styles.heading}>{title}</Text>{!!caption&&<Text style={styles.muted}>{caption}</Text>}</View>;}
const Poster=React.memo(function Poster({media,open,width=132}:{media:Media;open:(media:Media)=>void;width?:number}){const uri=art(media.Poster);return <Pressable accessibilityRole="button" accessibilityLabel={"Details for "+media.Name} onPress={()=>open(media)} style={({pressed})=>[{width,gap:7,marginBottom:16},pressed&&styles.posterPressed]}><View style={[styles.poster,{height:width*1.5}]}>{uri?<Image source={{uri}} resizeMode="cover" fadeDuration={0} style={StyleSheet.absoluteFill}/>:<Text style={styles.muted}>No artwork</Text>}</View><Text numberOfLines={2} style={styles.cardTitle}>{media.Name}</Text><Text style={styles.small}>{media.Date?.slice(0,4)||"—"}{media.Rating!=null?" · ★ "+media.Rating.toFixed(1):""}{media.Anime?" · Anime":""}</Text></Pressable>;});
function profileAccent(id:string){const palette=["#6d4ac7","#4f46b5","#9b467a","#286775","#8b5a2b"];let n=0;for(const c of id)n=(n*31+c.charCodeAt(0))>>>0;return palette[n%palette.length];}
type NativeChildren=React.ReactElement|boolean|null|undefined|NativeChildren[];
function Shell({children}:{children:NativeChildren}){return <SafeAreaView style={styles.safe}><StatusBar barStyle="light-content"/>{children}</SafeAreaView>;}
type Stage="startup"|"intro"|"login"|"profiles"|"catalog";
type Tab="Home"|"Movies"|"Series"|"Anime"|"TV"|"Search"|"Library";
const nav:readonly {id:Tab;label:string;icon:number}[]=[
 {id:"Home",label:"Discover",icon:require("./assets/nav/discover.png")},
 {id:"Movies",label:"Movies",icon:require("./assets/nav/movies.png")},
 {id:"Series",label:"Series",icon:require("./assets/nav/series.png")},
 {id:"Anime",label:"Anime",icon:require("./assets/nav/anime.png")},
 {id:"TV",label:"TV",icon:require("./assets/nav/tv.png")},
 {id:"Search",label:"Search",icon:require("./assets/nav/search.png")},
 {id:"Library",label:"Library",icon:require("./assets/nav/library.png")},
];
function BottomNav({selected,choose,kids}:{selected:Tab;choose:(tab:Tab)=>void;kids:boolean}){
 const {width}=useWindowDimensions();
 const tabs=kids?nav.filter(t=>t.id!=="TV"&&t.id!=="Library"):nav;
 const itemWidth=Math.max(44,Math.floor((width-12)/tabs.length));
 return <View style={styles.nav}><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.navRow}>{tabs.map(t=><Pressable key={t.id} accessibilityRole="tab" accessibilityLabel={t.label} accessibilityState={{selected:selected===t.id}} onPress={()=>choose(t.id)} style={[styles.navItem,{width:itemWidth},selected===t.id&&styles.navActive]}><Image source={t.icon} style={[styles.navIcon,{tintColor:selected===t.id?"#c4b5fd":colors.muted}]}/><Text numberOfLines={1} style={[styles.navLabel,selected===t.id&&styles.navLabelActive]}>{t.label}</Text></Pressable>)}</ScrollView></View>;
}
function Main(){
 const [client]=useState(()=>new Client(apiOrigin,store,fetch,__DEV__&&process.env.EXPO_PUBLIC_MOVIRUNE_DEV_HTTP==="1",Platform.OS==="ios"?"iOS":"Android"));
 const [stage,setStage]=useState<Stage>("startup");
 const [email,setEmail]=useState(""),[password,setPassword]=useState(""),[remember,setRemember]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 const [profiles,setProfiles]=useState<Profile[]>([]),[profile,setProfile]=useState<Profile|null>(null),[pendingProfile,setPendingProfile]=useState<Profile|null>(null),[pin,setPin]=useState("");
 const [tab,setTab]=useState<Tab>("Home"),[detail,setDetail]=useState<Media|null>(null),[detailLoading,setDetailLoading]=useState(false),[detailError,setDetailError]=useState("");
 const [season,setSeason]=useState<number|null>(null),[episodes,setEpisodes]=useState<Chapter[]>([]);
 const [episodeLoading,setEpisodeLoading]=useState(false),[episodeError,setEpisodeError]=useState("");
 const [accountView,setAccountView]=useState<"profile"|"about"|null>(null);
 const [source,setSource]=useState<PlaybackTarget|null>(null),[playing,setPlaying]=useState<{target:PlaybackTarget;url:string|Transport}|null>(null);
 const [demo,setDemo]=useState(false),[peerTest,setPeerTest]=useState(false),[checkpointPending,setCheckpointPending]=useState(false);
 const checkpointAbort=useRef<AbortController|null>(null);
 const [catalogueCache]=useState(()=>new CatalogueCache());
 const closeSources=()=>{checkpointAbort.current?.abort();checkpointAbort.current=null;setCheckpointPending(false);setSource(null);};
 const detailGeneration=useRef(0),actionLock=useRef(false),detailAbort=useRef<AbortController|null>(null);
 const closeDetail=()=>{detailAbort.current?.abort();detailGeneration.current++;setDetail(null);setDetailLoading(false);setEpisodeLoading(false);};
 const resetView=()=>{catalogueCache.clear();closeDetail();setAccountView(null);setSeason(null);setEpisodes([]);closeSources();setPlaying(null);setDemo(false);setPeerTest(false);setDetailError("");setEpisodeError("");setTab("Home");};
 const loadProfiles=async()=>{const data=await client.profiles();if(!Array.isArray(data))throw new Error("Invalid profile response.");setProfiles(data);setStage("profiles");};
 useEffect(()=>{let live=true;(async()=>{try{const restored=await client.restore();if(!live)return;if(restored)await loadProfiles();else {let seen:string|null=null;try{seen=await SecureStore.getItemAsync("movirune.intro.seen.v1");}catch{}if(live)setStage(seen?"login":"intro");}}catch{if(live){setError("Saved session could not be restored.");setStage("login");}}})();return()=>{live=false;};},[client]);
 const finishIntro=()=>{setStage("login");void SecureStore.setItemAsync("movirune.intro.seen.v1","1").catch(()=>{});};
 const act=async(fn:()=>Promise<void>)=>{if(actionLock.current)return;actionLock.current=true;setBusy(true);setError("");try{await fn();}catch(e){setError(labelError(e));}finally{actionLock.current=false;setBusy(false);}};
 const signIn=()=>void act(async()=>{const secret=password;setPassword("");await client.login(email.trim(),secret,remember);await loadProfiles();});
 async function enter(p:Profile,code?:string){if(p.locked&&!code){setPendingProfile(p);setPin("");return;}if(p.locked)await client.unlock(p.id,code||"");if(p.system_kind==="kids")await client.disableRemember();resetView();setPendingProfile(null);setPin("");setProfile(p);setStage("catalog");}
 async function signOut(){try{await client.logout();}catch{setError("Signed out locally; remote revocation could not be confirmed.");}finally{setProfiles([]);setProfile(null);resetView();setStage("login");setPassword("");}}
 function backToProfiles(){if(profile?.system_kind==="kids"){Alert.alert("Leave Kids mode?","To leave Kids mode, sign out and sign in again with your account credentials.",[{text:"Stay",style:"cancel"},{text:"Sign out",onPress:()=>void act(signOut)}]);return;}resetView();setProfile(null);setStage("profiles");}
 async function fetchEpisodes(profileId:string,id:number,number:number,gen:number,signal:AbortSignal){
  setSeason(number);setEpisodes([]);setEpisodeError("");setEpisodeLoading(true);
  try{const res=await client.discovery(profileId,{kind:"tv",feed:"details",id,season:number,page:1,language:"en"},signal);if(gen===detailGeneration.current&&!signal.aborted)setEpisodes(res.Items[0]?.Episodes??[]);}
  catch(e){if(gen===detailGeneration.current&&!signal.aborted)setEpisodeError(labelError(e));}
  finally{if(gen===detailGeneration.current&&!signal.aborted)setEpisodeLoading(false);}
 }
 async function openDetails(media:Media){
  if(!profile)return;const identity=mediaIdentity(media.id);if(!identity)return;
  detailAbort.current?.abort();const controller=new AbortController();detailAbort.current=controller;const gen=++detailGeneration.current;
  setDetail(media);setSeason(null);setEpisodes([]);setDetailError("");setEpisodeError("");setEpisodeLoading(false);setDetailLoading(true);
  try{
   const result=await client.discovery(profile.id,{kind:identity.kind,feed:"details",id:identity.id,page:1,language:"en"},controller.signal);
   if(gen!==detailGeneration.current||controller.signal.aborted)return;
   const actual=result.Items.find(x=>x.id===identity.parent)||result.Items[0];if(!actual||actual.id!==identity.parent)throw new Error("Title details are unavailable.");
   setDetail(actual);setDetailLoading(false);
   if(identity.kind==="tv"){const first=initialSeason(actual.Seasons,new Date().toISOString().slice(0,10));if(first!==null)await fetchEpisodes(profile.id,identity.id,first,gen,controller.signal);}
  }catch(e){if(gen===detailGeneration.current&&!controller.signal.aborted)setDetailError(labelError(e));}
  finally{if(gen===detailGeneration.current&&!controller.signal.aborted)setDetailLoading(false);}
 }
 async function openSeason(number:number){
  if(!profile||!detail)return;const id=mediaIdentity(detail.id);if(!id||id.kind!=="tv")return;
  detailAbort.current?.abort();const controller=new AbortController();detailAbort.current=controller;const gen=++detailGeneration.current;
  await fetchEpisodes(profile.id,id.id,number,gen,controller.signal);
 }
 function preparePlayback(item:string,title:string,series?:string,imdb?:string,known?:Entry){
  if(!profile||profile.system_kind==="kids"||detailLoading)return;
  closeSources();setDetailError("");
  // Source discovery is independent of watch history. A valid revision is
  // required to save, but an unavailable checkpoint must not block playback.
  const target:PlaybackTarget={item,title,series,imdb};
  if(known&&known.item===item&&known.kind==="progress"&&Number.isSafeInteger(known.revision)&&known.revision>0&&isProgress(known.value)){
    setSource({...target,base:known.revision,progress:known.value});return;
  }
  setSource(target);setCheckpointPending(true);
  const controller=new AbortController();checkpointAbort.current=controller;
  const deadline=setTimeout(()=>controller.abort(),4500);
  void client.checkpoint(profile.id,item,controller.signal).then(entry=>{
    if(controller.signal.aborted||checkpointAbort.current!==controller)return;
    setSource(old=>old===target?{...target,base:entry?.revision??0,progress:entry&&isProgress(entry.value)?entry.value:undefined}:old);
  }).catch(()=>{/* Unknown revision: playback remains available, saving disabled. */}).finally(()=>{
    clearTimeout(deadline);if(checkpointAbort.current===controller){checkpointAbort.current=null;setCheckpointPending(false);}
  });
 }
 function resumeEntry(entry:Entry,title?:string){const id=mediaIdentity(entry.item);if(!id||!profile||profile.system_kind==="kids")return;const label=id.kind==="movie"?"Movie":"Series";preparePlayback(entry.item,(title||label+" "+id.id)+(id.episode?" · S"+id.season+" E"+id.episode:""),id.kind==="tv"?id.parent:undefined,undefined,entry);}
 useEffect(()=>{const sub=BackHandler.addEventListener("hardwareBackPress",()=>{
   if(peerTest){setPeerTest(false);return true;}
   if(demo){setDemo(false);return true;}
   if(accountView){setAccountView(accountView==="about"?"profile":null);return true;}
   if(stage==="intro"){finishIntro();return true;}
   if(playing){Alert.alert("Playback","Use the player’s Save & Close or Close without saving controls.");return true;}
   if(source){closeSources();return true;}
   if(detail){closeDetail();return true;}
   if(stage==="catalog"&&tab!=="Home"){setTab("Home");return true;}
   if(stage==="profiles"&&pendingProfile){setPendingProfile(null);setPin("");return true;}
   return false;
 });return()=>sub.remove();},[playing,source,detail,stage,tab,pendingProfile,accountView,demo,peerTest]);
 if(stage==="startup")return <Shell><SplashScreen/></Shell>;
 if(stage==="intro")return <Shell><IntroScreens done={finishIntro}/></Shell>;
 if(stage==="login")return <Shell><LoginScreen email={email} password={password} remember={remember} busy={busy} error={error} setEmail={setEmail} setPassword={setPassword} setRemember={setRemember} signIn={signIn} showIntro={()=>setStage("intro")}/></Shell>;
 if(stage==="profiles")return <Shell><View style={styles.catalogArea}><CinemaBackground/><ScrollView contentContainerStyle={styles.form}><Brand/><Text style={styles.eyebrow}>WELCOME BACK</Text><Heading title="Who’s watching?" caption="Choose your profile to enter your cinema."/><Message message={error}/>{!pendingProfile&&<View style={styles.profileGrid}>{profiles.map(p=><Pressable key={p.id} accessibilityRole="button" onPress={()=>void act(()=>enter(p))} disabled={busy} style={styles.profileTile}><Avatar profile={p} size={68}/><Text numberOfLines={1} style={styles.cardTitle}>{p.name}</Text><Text style={styles.small}>{p.system_kind==="kids"?"Kids · protected":p.locked?"PIN required":"Personal profile"}</Text></Pressable>)}</View>}{pendingProfile&&<View style={styles.panel}><Avatar profile={pendingProfile} size={64}/><Heading title={"Unlock "+pendingProfile.name} caption="This profile is protected by its desktop PIN."/><TextInput accessibilityLabel="Profile PIN" placeholder="PIN" placeholderTextColor={colors.muted} keyboardType="number-pad" secureTextEntry autoFocus maxLength={10} value={pin} onChangeText={setPin} style={styles.input}/><Button title="Unlock" disabled={busy||!/^\d{4,10}$/.test(pin)} onPress={()=>void act(()=>enter(pendingProfile,pin))}/><Button title="Cancel" secondary onPress={()=>{setPendingProfile(null);setPin("");}}/></View>}<Button title="Sign out" secondary disabled={busy} onPress={()=>void act(signOut)}/></ScrollView></View></Shell>;
 if(!profile)return <Shell><View style={styles.center}><Text style={styles.muted}>Profile not selected</Text><Button title="Choose profile" onPress={()=>setStage("profiles")}/></View></Shell>;
 if(peerTest)return <Shell><PeerDiagnostic close={()=>setPeerTest(false)}/></Shell>;
 if(demo)return <Shell><Playback key="builtin-test" url={require("./assets/demo/player-test.mp4")} target={{item:"local-player-test",title:"Built-in playback test"}} demo close={()=>setDemo(false)} changeSource={()=>setDemo(false)}/></Shell>;
 if(playing&&typeof playing.url!=="string")return <Shell><NativePlayback target={playing.target} play={playing.url}
   save={(progress,key,base)=>client.sync(profile.id,playing.target.item,base,progress,key)}
   changeSource={progress=>{if(progress)setSource({...playing.target,progress});setPlaying(null);}}
   close={()=>{setPlaying(null);closeSources();closeDetail();setTab("Library");}}/></Shell>;
 if(playing&&typeof playing.url==="string")return <Shell><Playback key={playing.target.item} url={playing.url} target={playing.target} save={(progress,key,base)=>client.sync(profile.id,playing.target.item,base,progress,key)} changeSource={()=>setPlaying(null)} close={()=>{setPlaying(null);closeSources();closeDetail();setTab("Library");}}/></Shell>;
 if(source)return <Shell><SourceScreen key={profile.id+":"+source.item} client={client} profile={profile} target={source} back={closeSources} checkpointPending={checkpointPending} testPlayer={()=>setDemo(true)} testPeer={()=>setPeerTest(true)} start={url=>{if(profile.system_kind!=="kids"&&!checkpointPending)setPlaying({url,target:source});}}/></Shell>;
 return <Shell><View style={styles.top}><Pressable accessibilityRole="button" accessibilityLabel="Open account page" onPress={()=>setAccountView("profile")}><Brand/></Pressable><Pressable accessibilityRole="button" accessibilityLabel="Open profile and account" onPress={()=>setAccountView("profile")}><Avatar profile={profile} size={44}/></Pressable></View><Message message={error}/>
 <View style={styles.catalogArea}>
  <View style={styles.catalogArea} pointerEvents={detail||accountView?"none":"auto"} accessibilityElementsHidden={!!detail||!!accountView} importantForAccessibility={detail||accountView?"no-hide-descendants":"auto"}>
   {tab==="Library"?<Library key={profile.id} client={client} profile={profile} resume={(e,title)=>void resumeEntry(e,title)}/>:tab==="TV"?<LiveTV/>:<Catalog key={profile.id+tab} client={client} profile={profile} search={tab==="Search"} fixedCategory={tab==="Movies"?"movies":tab==="Series"?"series":tab==="Anime"?"anime":undefined} cache={catalogueCache} cacheKey={profile.id+":"+tab} visible={!detail&&!accountView} open={m=>void openDetails(m)}/>}
  </View>
  {detail&&<View style={styles.detailOverlay} pointerEvents={accountView?"none":"auto"} accessibilityElementsHidden={!!accountView} importantForAccessibility={accountView?"no-hide-descendants":"auto"}><DetailScreen key={detail.id} media={detail} kids={profile.system_kind==="kids"} loading={detailLoading} busy={busy} episodeLoading={episodeLoading} error={detailError} episodeError={episodeError} season={season} episodes={episodes} back={closeDetail} chooseSeason={n=>void openSeason(n)} watch={ep=>void (ep?preparePlayback(detail.id+":s"+ep.Season+":e"+ep.Number,detail.Name+" · S"+ep.Season+" E"+ep.Number,detail.id,detail.IMDB):preparePlayback(detail.id,detail.Name,undefined,detail.IMDB))}/></View>}
  {accountView&&<View style={styles.detailOverlay}>{accountView==="about"?<AboutPage back={()=>setAccountView("profile")} testPlayer={()=>setDemo(true)} testPeer={()=>setPeerTest(true)} peerAvailable={peerAvailable}/>:<AccountPage profile={profile} busy={busy} back={()=>setAccountView(null)} change={backToProfiles} signOut={()=>Alert.alert("Disconnect from Movirune?","Sign out of this device. Your library stays with your account.",[{text:"Cancel",style:"cancel"},{text:"Sign out",style:"destructive",onPress:()=>void act(signOut)}])} about={()=>setAccountView("about")}/>}</View>}
 </View>
 {!detail&&!accountView&&<BottomNav selected={tab} choose={setTab} kids={profile.system_kind==="kids"}/>}

 </Shell>;
}
function Catalog({client,profile,search,fixedCategory,cache,cacheKey,visible,open}:{client:Client;profile:Profile;search:boolean;fixedCategory?:Category;cache:CatalogueCache;cacheKey:string;visible:boolean;open:(media:Media)=>void}){
  const [restored]=useState(()=>cache.read(cacheKey));
  const [cacheScope]=useState(()=>cache.scope);
  const [category,setCategory]=useState<Category>(restored?.category??fixedCategory??"all");
  const [query,setQuery]=useState(restored?.query??""),[items,setItems]=useState<Media[]>(restored?.items??[]);
  const [page,setPage]=useState(restored?.page??1),[more,setMore]=useState(restored?.more??false);
  const [loading,setLoading]=useState(!restored),[error,setError]=useState(""),[retry,setRetry]=useState(0);
  const [focused,setFocused]=useState(false);
  const {width}=useWindowDimensions();
  const columns=width>=720?4:width>=520?3:2;
  const gap=12;
  const cardWidth=Math.max(80,Math.floor((width-40-gap*(columns-1))/columns));
  const seq=useRef(0),skipRestore=useRef(!!restored);
  const list=useRef<FlatList<Media>>(null),offset=useRef(restored?.offset??0);
  const restoreOffset=useRef(restored?.offset??0);
  const currentItems=useRef(items);
  const openRef=useRef(open);openRef.current=open;
  const stableOpen=useCallback((media:Media)=>openRef.current(media),[]);
  const normalizedQuery=query.trim();
  useEffect(()=>{
    // A freshly restored snapshot needs no duplicate network round-trip.
    // Later changes always use the account API with its profile isolation.
    if(skipRestore.current){skipRestore.current=false;return;}
    const gen=++seq.current,controller=new AbortController();
    setLoading(true);setError("");
    const requests=catalogueRequests(category,search,normalizedQuery,page);
    if(!requests.length){setLoading(false);setMore(false);return ()=>controller.abort();}
    const timer=setTimeout(()=>{
      Promise.all(requests.map(request=>client.discovery(profile.id,request,controller.signal)))
        .then(pages=>{if(gen!==seq.current||controller.signal.aborted)return;
          const result=combinePages(category,pages);
          const next=page===1?result.Items:appendUnique(currentItems.current,result.Items);
          const hasMore=result.More&&page<500;
          currentItems.current=next;setItems(next);setMore(hasMore);
          cache.save(cacheKey,{category,query:normalizedQuery,page,items:next,more:hasMore,offset:offset.current,savedAt:Date.now()},cacheScope);
        }).catch(e=>{
          if(gen===seq.current&&!controller.signal.aborted){setError(labelError(e));setMore(false);}
        }).finally(()=>{if(gen===seq.current&&!controller.signal.aborted)setLoading(false);});
    },search&&page===1?260:0);
    return()=>{clearTimeout(timer);controller.abort();seq.current++;};
  },[client,profile.id,category,normalizedQuery,page,search,retry,cache,cacheKey,cacheScope]);
  function resetResults(){
    // Preserve old results only while a subsequent page is loading; changing
    // query or category invalidates the previous cache immediately.
    seq.current++;cache.discard(cacheKey,cacheScope);currentItems.current=[];setItems([]);setMore(false);setError("");setLoading(true);setPage(1);
    restoreOffset.current=0;offset.current=0;list.current?.scrollToOffset({offset:0,animated:false});
  }
  function changeCategory(value:Category){
    if(value===category)return;resetResults();setCategory(value);
  }
  function changeQuery(value:string){
    const next=value.slice(0,100);
    if(next.trim()!==normalizedQuery)resetResults();
    setQuery(next);
  }
  function refresh(){
    resetResults();setRetry(x=>x+1);
  }
  const hero=useMemo(()=>search?undefined:items.find(m=>!!art(m.Backdrop,"w780"))??items[0],[search,items]);
  const posters=useMemo(()=>hero?items.filter(m=>m.id!==hero.id):items,[items,hero]);
  const renderItem=useCallback(({item}:{item:Media})=><Poster media={item} open={stableOpen} width={cardWidth}/>,[stableOpen,cardWidth]);
  const section=categories.find(c=>c.id===category)?.label||"Titles";
  const categoryControls=!fixedCategory&&<View style={styles.categoryRow}>{categories.map(c=><Pressable key={c.id} accessibilityRole="tab" accessibilityState={{selected:category===c.id}} onPress={()=>changeCategory(c.id)} style={[styles.chip,category===c.id&&styles.chipActive]}><Text style={[styles.chipText,category===c.id&&styles.chipTextActive]}>{c.label}</Text></Pressable>)}</View>;
  const header=<View style={styles.catalogHeader}>
    {!search&&<><Text style={styles.eyebrow}>MOVIRUNE · DISCOVER</Text><Heading title={fixedCategory?section:"Cinema, on your terms."} caption="Trending picks, selected for your screen."/>{categoryControls}</>}
    <Message message={error}/>
    {!!error&&<Button title="Retry" secondary onPress={()=>setRetry(x=>x+1)}/>}
    {hero&&<Pressable accessibilityRole="button" accessibilityLabel={"Open "+hero.Name} onPress={()=>stableOpen(hero)} style={styles.heroCard}>
      {!!art(hero.Backdrop,"w780")&&<Image source={{uri:art(hero.Backdrop,"w780")!}} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={0}/>}
      <View style={styles.heroShade}><View style={styles.heroMeta}><Text style={styles.heroBadge}>FEATURED</Text><Text style={styles.small}>{hero.Date?.slice(0,4)||""}{hero.Rating!=null?" · ★ "+hero.Rating.toFixed(1):""}</Text></View><Text numberOfLines={2} style={styles.heroTitle}>{hero.Name}</Text><Text numberOfLines={2} style={styles.text}>{hero.Overview}</Text><View style={styles.heroAction}><Text style={styles.buttonText}>View details ›</Text></View></View>
    </Pressable>}
    {(!search||!!normalizedQuery)&&<View style={styles.sectionRow}><Text style={styles.sectionTitle}>{search?"Search results":category==="all"?"Trending now":"Trending "+section.toLowerCase()}</Text><Text style={styles.small}>{items.length?items.length+" titles":""}</Text></View>}
  </View>;
  const footer=<View style={styles.catalogFooter}>
    {loading&&<LoadingState message={search?"Finding titles…":"Loading your cinema…"}/>}
    {!loading&&!items.length&&!error&&<View style={styles.emptyCatalogue}><Image source={require("./assets/nav/search.png")} style={styles.emptyIcon}/><Text style={styles.sectionTitle}>{search&&!normalizedQuery?"What's your next watch?":more?"More titles available":"No titles found"}</Text><Text style={[styles.muted,styles.emptyCopy]}>{search&&!normalizedQuery?"Search movies, series and anime from your catalogue.":more?"Load more results to continue exploring.":"Try another search or category."}</Text></View>}
    {more&&<Button title="Load more" secondary disabled={loading} onPress={()=>setPage(page+1)}/>}
    {!search&&!loading&&!!items.length&&<Button title="Refresh catalogue" secondary onPress={refresh}/>}
  </View>;
  return <View style={styles.catalogArea}>
    {search&&!normalizedQuery&&<CinemaBackground enabled={visible&&!focused}/>}
    {search&&<View style={styles.searchHeader}>
      <Text style={styles.eyebrow}>EXPLORE THE CATALOGUE</Text><Text style={styles.heading}>Search</Text>
      <View style={[styles.searchBox,focused&&styles.searchFocused]}><Image source={require("./assets/nav/search.png")} style={[styles.navIcon,{tintColor:"#c4b5fd"}]}/><TextInput accessibilityLabel="Search titles" placeholder="Search titles…" placeholderTextColor={colors.muted} autoCorrect={false} autoCapitalize="none" returnKeyType="search" maxLength={100} value={query} onFocus={()=>setFocused(true)} onBlur={()=>setFocused(false)} onChangeText={changeQuery} style={styles.searchInput}/>{!!query&&<Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={()=>changeQuery("")} style={styles.searchClear}><Text style={styles.clearText}>×</Text></Pressable>}</View>
      {categoryControls}
    </View>}
    <FlatList ref={list} key={columns} data={posters} keyExtractor={m=>m.id} renderItem={renderItem} numColumns={columns}
      ListHeaderComponent={header} ListFooterComponent={footer} contentContainerStyle={styles.catalogList}
      columnWrapperStyle={{gap}} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      initialNumToRender={8} maxToRenderPerBatch={8} updateCellsBatchingPeriod={50} windowSize={5}
      onContentSizeChange={(_,height)=>{if(restoreOffset.current>0&&height>restoreOffset.current){const target=restoreOffset.current;restoreOffset.current=0;list.current?.scrollToOffset({offset:target,animated:false});}}}
      onScroll={e=>{if(restoreOffset.current>0)return;const y=e.nativeEvent.contentOffset.y;offset.current=Math.max(0,y);cache.scroll(cacheKey,y,cacheScope);}} scrollEventThrottle={200}
      removeClippedSubviews={Platform.OS==="android"} showsVerticalScrollIndicator={false}/>
  </View>;
}
function LiveTV(){return <View style={[styles.body,styles.center]}><Image source={require("./assets/nav/tv.png")} style={{width:52,height:52,tintColor:"#c4b5fd"}}/><Heading title="Live TV" caption="Your live channel experience"/><View style={styles.panel}><Text style={styles.cardTitle}>Channels aren't synced to mobile yet.</Text><Text style={styles.muted}>Live TV source settings currently belong to the desktop player. This view will show channels when secure mobile sync is available.</Text></View></View>;}
function Library({client,profile,resume}:{client:Client;profile:Profile;resume:(entry:Entry,title?:string)=>void}){
 const [entries,setEntries]=useState<Entry[]>([]);
 const [metadata,setMetadata]=useState<Record<string,Media>>({});
 const [loading,setLoading]=useState(true),[error,setError]=useState("");
 const [cursor,setCursor]=useState(0),[next,setNext]=useState(0),[more,setMore]=useState(false),[retry,setRetry]=useState(0);
 const hydrated=useRef(new Set<string>());
 useEffect(()=>{
   let live=true;const controller=new AbortController();
   if(profile.system_kind==="kids"){setLoading(false);return()=>controller.abort();}
   setLoading(true);setError("");
   if(cursor===0){setEntries([]);setMetadata({});hydrated.current.clear();setMore(false);}
   const run=async()=>{
     const data=await client.collection(profile.id,"continue",cursor,controller.signal);
     if(!live||controller.signal.aborted)return;
     if(!Array.isArray(data.entries)||data.entries.length>50||!Number.isSafeInteger(data.cursor)||data.cursor<cursor||(data.more&&data.cursor===cursor))throw new Error("Invalid library response.");
     const values=data.entries.filter(e=>e.kind==="progress"&&isProgress(e.value)&&!e.value.completed&&mediaIdentity(e.item));
     setEntries(old=>{
       const all=cursor===0?values:old.concat(values.filter(e=>!old.some(p=>p.item===e.item)));
       return all.sort((a,b)=>b.updated.localeCompare(a.updated));
     });setNext(data.cursor);setMore(!!data.more);setLoading(false);
     const ids=[...new Set(values.map(e=>mediaIdentity(e.item)!.parent))].filter(id=>!hydrated.current.has(id)).slice(0,12);
     ids.forEach(id=>hydrated.current.add(id));
     // Only two concurrent metadata requests, and no waiting for them before
     // the checkpoint rows appear. Never fetch artwork for the entire history.
     const worker=async()=>{while(live&&!controller.signal.aborted){const parent=ids.shift();if(!parent)return;const id=mediaIdentity(parent)!;try{
       const result=await client.discovery(profile.id,{kind:id.kind,feed:"details",id:id.id,page:1,language:"en"},controller.signal);
       const media=result.Items.find(m=>m.id===parent);if(live&&media)setMetadata(old=>({...old,[parent]:media}));
     }catch{/* Keep ID fallback; refresh can try again. */}}};
     await Promise.all([worker(),worker()]);
   };
   void run().catch(e=>{if(live&&!controller.signal.aborted){setError(labelError(e));setLoading(false);}});return()=>{live=false;controller.abort();};
 },[client,profile.id,profile.system_kind,cursor,retry]);
 const render=useCallback(({item:e}:{item:Entry})=>{
   const id=mediaIdentity(e.item)!,v=e.value as {position:number;duration:number},media=metadata[id.parent],poster=art(media?.Poster);
   return <Pressable accessibilityRole="button" accessibilityLabel={"Resume "+(media?.Name||"title")} onPress={()=>resume(e,media?.Name)} style={styles.libraryCard}><View style={styles.libraryArtwork}>{poster?<Image source={{uri:poster}} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={0}/>:<Image source={require("./assets/nav/play.png")} style={{width:26,height:26,tintColor:colors.muted}}/>}</View><View style={styles.libraryBody}><Text style={styles.eyebrow}>{id.kind==="movie"?"MOVIE":"SERIES"}{id.episode?" · S"+id.season+" E"+id.episode:""}</Text><Text numberOfLines={2} style={styles.cardTitle}>{media?.Name||(id.kind==="movie"?"Movie ":"Series ")+id.id}</Text><View style={styles.progress}><View style={[styles.progressFill,{width:Math.min(100,v.position/v.duration*100)+"%"}]}/></View><Text style={styles.small}>{Math.floor(v.position/60)} min watched · {Math.max(0,Math.ceil((v.duration-v.position)/60))} min left</Text></View><Image source={require("./assets/nav/play.png")} style={{width:23,height:23,tintColor:"#c4b5fd"}}/></Pressable>
 },[metadata,resume]);
 return <FlatList data={entries} keyExtractor={e=>e.item} renderItem={render} contentContainerStyle={styles.catalogList} initialNumToRender={8} maxToRenderPerBatch={8} windowSize={5} showsVerticalScrollIndicator={false}
 ListHeaderComponent={<View style={styles.catalogHeader}><Text style={styles.eyebrow}>YOUR LIBRARY</Text><Heading title="Continue watching" caption="Pick up exactly where your last session left off."/><Message message={error}/>{profile.system_kind==="kids"&&<Text style={styles.muted}>Playback history is protected in Kids mode.</Text>}</View>}
 ListFooterComponent={<View style={styles.catalogFooter}>{loading&&<LoadingState message="Loading your cinema…"/>}{!loading&&!entries.length&&profile.system_kind!=="kids"&&!error&&<View style={styles.panel}><Text style={styles.cardTitle}>Your next story starts here.</Text><Text style={styles.muted}>Start watching a title to see its progress on this device.</Text></View>}{more&&<Button title="Load more" secondary disabled={loading} onPress={()=>setCursor(next)}/>}<Button title="Refresh library" secondary disabled={loading} onPress={()=>{setCursor(0);setRetry(x=>x+1);}}/></View>}/>;
}
function SourceScreen({client,profile,target,back,start,checkpointPending,testPlayer,testPeer}:{client:Client;profile:Profile;target:PlaybackTarget;back:()=>void;start:(url:string|Transport)=>void;checkpointPending:boolean;testPlayer:()=>void;testPeer:()=>void}){
  const [settings,setSettings]=useState<ProviderSettings[]>([]),[editing,setEditing]=useState<ProviderSettings|null>(null),[config,setConfig]=useState("");
  const kids=profile.system_kind==="kids";
  const capability=describeSourceCapabilities({platform:Platform.OS,nativePlayback:playbackAvailable,peerDiagnostic:peerAvailable,mediaOrigin,explicitMediaOrigin:!!process.env.EXPO_PUBLIC_MOVIRUNE_MEDIA_ORIGIN});
  const native=capability.native;
  const select=(source:MobileSource)=>{
    if(kids||loading||checkpointPending)return;
    if(native&&Platform.OS==="android"&&source.play?.kind==="torrent"){
      const play=source.play;
      Alert.alert("Use BitTorrent for this session?", "Peers can see your IP address. Playback may upload pieces and use up to 8 GiB of private cache. Continue only if you have permission to receive and share this distribution.",[{text:"Cancel",style:"cancel"},{text:"I have permission",onPress:()=>start(play)}]);
    }else if(native&&source.play?.kind==="https")start(source.play);
    else if(!native&&source.url)start(source.url);
  };
  const updateConfig=async(value:string)=>{
    if(!editing)return;
    try{await configure(editing,value);setEditing(null);setConfig("");setRetry(n=>n+1);}
    catch{setError("Use a configured HTTPS manifest on the installed provider’s host. Check secure storage is available.");}
  };
  const [providers,setProviders]=useState<ProviderInfo[]>([]),[sources,setSources]=useState<MobileSource[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(""),[retry,setRetry]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();let live=true;
    setProviders([]);setSources([]);setSettings([]);setEditing(null);setConfig("");setError("");setLoading(true);
    if(profile.system_kind==="kids"){setLoading(false);return()=>controller.abort();}
    const run=async()=>{
      const raw=await client.addons(profile.id,controller.signal);
      const names=enabledProviderInfo(raw,Platform.OS==="ios"?"ios":"android");
      if(!live||controller.signal.aborted)return;
      setProviders(names);if(!names.length)return;
      let imdb=target.imdb;
      // Resume entries can be missing IMDb metadata. Resolve parent details
      // through the same account API instead of guessing an episode ID.
      if(!imdb){const id=mediaIdentity(target.item);if(id)try{
        const details=await client.discovery(profile.id,{kind:id.kind,feed:"details",id:id.id,page:1,language:"en"},controller.signal);
        imdb=details.Items.find(m=>m.id===id.parent)?.IMDB;
      }catch(e){if(controller.signal.aborted)throw e;}}
      const query=streamQuery(target.item,imdb);
      if(!query){if(live&&!controller.signal.aborted)setError("This title is not a playable movie or episode.");return;}
      if(native){
        const rows=await resolveProfile(raw,client.origin+"/"+profile.id,query,controller.signal,Platform.OS==="ios"?"ios":"android");
        if(live&&!controller.signal.aborted){setSettings(rows.settings);setSources(rows.sources);}
        return;
      }
      let result:MobileSource[]=[];
      for(const id of query.ids){
        const response=await client.streams(profile.id,query.type,id,controller.signal);
        if(!Array.isArray(response))throw new Error("Invalid source response.");
        const parsed=mobileSources(response,mediaOrigin,false);
        if(parsed.some(source=>source.url)){result=parsed;break;}
        if(parsed.length&&!result.length)result=parsed;
      }
      if(live&&!controller.signal.aborted)setSources(result);
    };
    void run().catch(e=>{if(live&&!controller.signal.aborted)setError(e instanceof ApiError?labelError(e):"Could not retrieve a valid source list. Check the account connection and refresh sources.");}).finally(()=>{if(live&&!controller.signal.aborted)setLoading(false);});
    return()=>{live=false;controller.abort();};
  },[client,profile.id,profile.system_kind,target.item,target.imdb,retry,native]);
  const compatible=kids?[]:sources.filter(source=>native?!!source.play:!!source.url);
  const unavailable=kids?[]:sources.filter(source=>!source.url&&!source.play);
  const empty=emptySourceState(capability,{enabled:providers.length,unavailable:unavailable.length});
  if(kids)return <ScrollView contentContainerStyle={styles.sourceBody}><BackControl back={back} label="Title"/><Text style={styles.sectionTitle}>Streaming sources are unavailable for Kids profiles.</Text><Text style={styles.muted}>Provider settings and external playback are not available in this protected profile.</Text></ScrollView>;
  return <ScrollView contentContainerStyle={styles.sourceBody} showsVerticalScrollIndicator={false}>
    <BackControl back={back} label="Title"/>
    <Text style={styles.eyebrow}>WATCH NOW</Text><Text style={styles.sourceTitle}>{target.title}</Text>
    <Text style={styles.muted}>Your profile’s enabled providers</Text>
    <Text style={styles.small}>Enabled means selected in your profile, not verified playback on this device.</Text>
    {providers.length>0&&<View style={styles.providerChips}>{providers.map(provider=><View key={provider.name} style={styles.providerChip}><View style={styles.providerDot}/><Text style={styles.providerLabel}>{provider.name}</Text></View>)}</View>}
    <Message message={error}/>
    {loading&&<LoadingState message="Finding compatible sources…"/>}
    <View style={styles.panel}><Text style={styles.eyebrow}>DEVICE COMPATIBILITY</Text><Text style={styles.cardTitle}>{capability.title}</Text><Text style={styles.muted}>{capability.description}</Text><Text style={styles.small}>{capability.configuration}</Text></View>
    {!loading&&compatible.length>0&&<Text style={styles.sectionTitle}>Compatible candidates · {compatible.length}</Text>}
    {checkpointPending&&compatible.length>0&&<Text style={styles.small}>Checking saved playback position…</Text>}
    {!checkpointPending&&target.base===undefined&&compatible.length>0&&<Text style={styles.small}>Saved progress is unavailable. You can watch, but this session cannot update your history.</Text>}
    {compatible.map(source=><Pressable key={source.key} accessibilityRole="button" disabled={loading||checkpointPending} onPress={()=>select(source)} style={[styles.sourceCard,(loading||checkpointPending)&&styles.disabled]}><View style={styles.sourcePlay}><Image source={require("./assets/nav/play.png")} style={styles.navIcon}/></View><View style={styles.catalogArea}><Text style={styles.eyebrow}>{source.provider}</Text><Text style={styles.cardTitle}>{source.name}</Text>{!!source.detail&&<Text numberOfLines={2} style={styles.muted}>{source.detail}</Text>}<Text style={styles.sourceReady}>{source.play?transportLabel(source.play):"Trusted HTTPS MP4 candidate"}</Text></View></Pressable>)}
    {!loading&&!compatible.length&&!error&&<View style={styles.sourceEmpty}><Image source={require("./assets/nav/play.png")} style={styles.sourceEmptyIcon}/><Text style={styles.sectionTitle}>{empty.title}</Text><Text style={styles.muted}>{empty.description}</Text>{providers.length>0&&<Text style={styles.small}>{capability.nextStep}</Text>}</View>}
    {settings.map(setting=><Button key={setting.key} title={(setting.configured?"Edit ":"Configure ")+setting.name+" on this device"} secondary onPress={()=>{setEditing(setting);setConfig("");}}/>)}
    {editing&&<View style={styles.panel}>
      <Text style={styles.cardTitle}>{editing.name}</Text>
      <Text style={styles.muted}>Paste the configured HTTPS manifest from this add-on. Its credentials stay in this profile’s secure device storage.</Text>
      <TextInput secureTextEntry autoCapitalize="none" autoCorrect={false} autoComplete="off" placeholder="Configured manifest URL" placeholderTextColor={colors.muted} style={{color:"white",padding:12}} value={config} onChangeText={setConfig} maxLength={4096}/>
      <Button title="Save on device" disabled={!config.trim()} onPress={()=>void updateConfig(config)}/>
      {editing.configured&&<Button title="Remove device configuration" secondary onPress={()=>void updateConfig("")}/>}
      <Button title="Cancel" secondary onPress={()=>{setEditing(null);setConfig("");}}/>
    </View>}
    {!native&&providers.filter(p=>p.desktopConfigRequired||p.desktopOnlyPlatform).map(provider=><View key={provider.name} style={styles.panel}><Text style={styles.cardTitle}>{provider.name}</Text>{provider.desktopConfigRequired&&<Text style={styles.muted}>This provider declares that local configuration is required; local configuration is not resolved by this preview.</Text>}{provider.desktopOnlyPlatform&&<Text style={styles.muted}>This provider does not declare support for this platform.</Text>}</View>)}
    {unavailable.length>0&&<View style={styles.catalogHeader}><Text style={styles.sectionTitle}>Unavailable results · {unavailable.length}</Text>{unavailable.map(source=><View key={source.key} style={styles.panel}><Text style={styles.cardTitle}>{source.name}</Text><Text style={styles.small}>{source.provider}</Text>{!!source.detail&&<Text numberOfLines={2} style={styles.muted}>{source.detail}</Text>}<Text style={styles.small}>{source.reason}</Text></View>)}</View>}
    {!loading&&<Button title="Refresh sources" secondary onPress={()=>setRetry(x=>x+1)}/>}
    <View style={styles.panel}><Text style={styles.cardTitle}>Test this device’s player</Text><Text style={styles.muted}>An original 12-second silent sample is included in Movirune. It works offline and does not play this title or modify your library. A successful player test does not confirm provider compatibility.</Text><Button title="Play built-in sample" secondary onPress={testPlayer}/><Text style={styles.small}>{capability.peerDescription}</Text>{capability.peerDiagnostic&&<Button title="Test local peer diagnostic · sample only" secondary onPress={testPeer}/>}</View>
  </ScrollView>;

}
function PeerDiagnostic({close}:{close:()=>void}){
 const [url,setURL]=useState<string|null>(null),[error,setError]=useState("");
 const closeRef=useRef(close);closeRef.current=close;
 useEffect(()=>{
   if(!peerAvailable){setError(Platform.OS==="ios"?"Use the built-in player sample on iOS. The native peer diagnostic is Android-only.":"Install the standalone Movirune development build to test the embedded peer engine. Expo Go does not contain it.");return;}
   let live=true;
   const lease=openPeerDiagnostic();
   const sub=AppState.addEventListener("change",state=>{if(state!=="active")closeRef.current();});
   void lease.ready.then(value=>{if(live)setURL(value);}).catch(()=>{if(live)setError("The native peer test could not start. Try again in the standalone build.");});
   return()=>{live=false;sub.remove();lease.close();};
 },[]);
 if(url)return <Playback url={url} target={{item:"native-peer-test",title:"Native peer transport test"}} demo peerDemo close={close} changeSource={close}/>;
 return <View style={[styles.body,styles.center]}><BackControl back={close}/><Heading title="Native peer transport" caption="The embedded Rust engine transfers our original sample over a private, on-device BitTorrent connection. No external provider or other installation."/>
 {error?<Message message={error}/>:<LoadingState message="Starting native peer transport…"/>}
 <Button title="Close" secondary onPress={close}/></View>;
}
function Playback({url,target,save,changeSource,close,demo=false,peerDemo=false}:{url:string|number;target:PlaybackTarget;save?:(p:{position:number;duration:number;completed:boolean;series?:string},key:string,base:number)=>Promise<{revisions:number[]}>;changeSource:()=>void;close:()=>void;demo?:boolean;peerDemo?:boolean}){
 const player=useVideoPlayer(typeof url==="number"?url:{uri:url,contentType:"progressive"},p=>{p.loop=false;p.play();});
 const [error,setError]=useState(""),[saving,setSaving]=useState(false),[ready,setReady]=useState(false),[status,setStatus]=useState("loading");
 const restored=useRef(false),pending=useRef<{key:string;progress:{position:number;duration:number;completed:boolean;series?:string}}|null>(null);
 const lock=useRef(false);
 useEffect(()=>{const sub=AppState.addEventListener("change",state=>{if(state!=="active")player.pause();});return()=>sub.remove();},[player]);
 useEffect(()=>{const update=(status:string)=>{setStatus(status);if(status==="error"){setError("The file could not be played. Check supported format and authorized source.");setReady(false);}else if(status==="readyToPlay"){setReady(true);if(!restored.current){restored.current=true;if(target.progress&&!target.progress.completed&&target.progress.position<player.duration)player.currentTime=target.progress.position;}}};const sub=player.addListener("statusChange",event=>update(event.status));update(player.status);return()=>sub.remove();},[player,target.progress]);
 async function saveClose(){if(lock.current||!save||target.base===undefined||demo)return;lock.current=true;setSaving(true);setError("");player.pause();try{const duration=Math.floor(player.duration),position=Math.min(duration,Math.max(0,Math.floor(player.currentTime)));if(!pending.current){if(!Number.isFinite(duration)||!Number.isFinite(position)||duration<=0)throw new Error("No valid playback checkpoint.");pending.current={key:Crypto.randomUUID(),progress:{position,duration,completed:position>=duration-2,...(target.series?{series:target.series}:{})}};}const p=pending.current;await save(p.progress,p.key,target.base);close();}catch(e){setError(labelError(e));}finally{lock.current=false;setSaving(false);}}
 const goSources=()=>{if(saving)return;player.pause();if(ready&&player.currentTime>(target.progress?.position||0)+5){Alert.alert("Change source?","This will discard this session’s unsaved progress.",[{text:"Stay",style:"cancel"},{text:"Change source",onPress:changeSource}]);}else changeSource();};
 return <ScrollView contentContainerStyle={styles.playerBody}>
  <BackControl back={demo?close:goSources} label={demo?"Back":"Sources"}/>
  <Text style={styles.eyebrow}>{demo?(peerDemo?"NATIVE PEER DIAGNOSTIC · DEVICE ONLY":"LOCAL DIAGNOSTIC · NO NETWORK"):"NOW PLAYING"}</Text><Text style={styles.sourceTitle}>{target.title}</Text>
  <View style={styles.playerFrame}><VideoView player={player} style={styles.playerVideo} nativeControls contentFit="contain" fullscreenOptions={{enable:true}}/>
   {status==="loading"&&<View pointerEvents="none" style={styles.playerLoading}><ActivityIndicator color="#c4b5fd" size="large"/><Text style={styles.muted}>Preparing playback…</Text></View>}
  </View>
  <Message message={error}/>
  {status==="error"&&<View style={styles.sourceEmpty}><Text style={styles.cardTitle}>This source could not be opened.</Text><Text style={styles.muted}>Choose another compatible authorized source. Your watch history has not been overwritten.</Text></View>}
  {!demo&&target.base!==undefined&&<Button title={saving?"Saving…":"Save progress & close"} disabled={saving||(!ready&&!pending.current)} onPress={()=>void saveClose()}/>}
  {!demo&&target.base===undefined&&<Text style={styles.muted}>Your checkpoint could not be verified. Watch history will not be changed.</Text>}
  {!demo&&<Button title="Change source" secondary disabled={saving} onPress={goSources}/>}
  {demo&&<Button title="Replay sample" secondary disabled={!ready} onPress={()=>{player.currentTime=0;player.play();}}/>}
  <Button title={demo?"Close test":"Close without saving"} secondary disabled={saving} onPress={()=>{player.pause();close();}}/>
  <Text style={styles.small}>{demo?(peerDemo?"Verified torrent pieces · Local HTTP range stream · No history writes":"Original silent H.264 sample · 640 × 360 · 12 seconds"):"Native player controls · Fullscreen · Resume checkpoint"}</Text>
 </ScrollView>;
}
export default function App(){try{safeOrigin(apiOrigin,__DEV__&&process.env.EXPO_PUBLIC_MOVIRUNE_DEV_HTTP==="1");}catch{return <SafeAreaProvider><Shell><View style={styles.center}><Brand/><Text style={styles.error}>Invalid trusted API origin configuration.</Text></View></Shell></SafeAreaProvider>;}return <SafeAreaProvider><Main/></SafeAreaProvider>;}
const styles=StyleSheet.create({safe:{flex:1,backgroundColor:colors.bg},center:{flex:1,alignItems:"center",justifyContent:"center",gap:16,padding:24},form:{padding:24,gap:18,flexGrow:1},login:{justifyContent:"center"},brandLockup:{flexDirection:"row",alignItems:"center",alignSelf:"center",gap:8,minHeight:44},brandMark:{width:38,height:38,borderRadius:10},brandText:{color:colors.ink,fontSize:22,fontWeight:"800",letterSpacing:-.6},top:{paddingHorizontal:18,paddingVertical:8,flexDirection:"row",alignItems:"center",justifyContent:"space-between",borderBottomWidth:1,borderBottomColor:colors.line},avatarSmall:{width:44,height:44,borderRadius:22,alignItems:"center",justifyContent:"center",backgroundColor:colors.raised},body:{padding:20,gap:16,paddingBottom:28},heading:{fontSize:28,fontWeight:"800",color:colors.ink,letterSpacing:-0.7},text:{fontSize:15,lineHeight:23,color:colors.ink},muted:{fontSize:14,lineHeight:21,color:colors.muted},small:{fontSize:12,color:colors.muted},error:{fontSize:14,lineHeight:20,color:colors.error,padding:8},input:{minHeight:48,borderWidth:1,borderColor:colors.line,backgroundColor:colors.surface,borderRadius:12,padding:14,color:colors.ink,fontSize:15},button:{backgroundColor:colors.brand,borderRadius:14,minHeight:44,paddingHorizontal:18,paddingVertical:13,alignItems:"center",justifyContent:"center"},secondary:{backgroundColor:colors.raised,borderColor:colors.line,borderWidth:1},disabled:{opacity:.42},buttonText:{color:colors.ink,fontWeight:"700",fontSize:14},row:{flexDirection:"row",alignItems:"center",gap:12,flexWrap:"wrap"},panel:{borderWidth:1,borderColor:colors.line,backgroundColor:colors.surface,borderRadius:16,padding:16,gap:12},profile:{backgroundColor:colors.surface,borderRadius:18,borderWidth:1,borderColor:colors.line,padding:14,flexDirection:"row",alignItems:"center",gap:14,justifyContent:"space-between"},avatar:{width:52,height:52,borderRadius:18,backgroundColor:colors.accent,justifyContent:"center",alignItems:"center"},avatarText:{fontWeight:"800",fontSize:24,color:colors.ink},cardTitle:{color:colors.ink,fontSize:15,fontWeight:"700"},posterPressed:{opacity:.78},poster:{backgroundColor:colors.raised,borderRadius:14,overflow:"hidden",alignItems:"center",justifyContent:"center"},grid:{flexDirection:"row",flexWrap:"wrap",gap:12,justifyContent:"center"},hero:{width:"100%",height:220,borderRadius:18,backgroundColor:colors.surface},heroCard:{height:338,borderRadius:24,overflow:"hidden",backgroundColor:colors.surface,justifyContent:"flex-end"},heroShade:{padding:18,gap:8,backgroundColor:"#07070cd8"},nav:{borderTopWidth:1,borderTopColor:colors.line,backgroundColor:colors.surface,paddingHorizontal:6,paddingVertical:5},navRow:{flexDirection:"row",alignItems:"center"},navItem:{minHeight:56,borderRadius:12,alignItems:"center",justifyContent:"center",gap:5},navIcon:{width:24,height:24},navLabel:{fontSize:10,fontWeight:"600",color:colors.muted},navLabelActive:{color:"#c4b5fd",fontWeight:"800"},navActive:{backgroundColor:"#8b5cf61f",borderWidth:1,borderColor:"#8b5cf64d"},progress:{height:5,borderRadius:5,backgroundColor:colors.raised,overflow:"hidden"},progressFill:{height:5,backgroundColor:colors.brand},video:{width:"100%",height:240,backgroundColor:"#000",borderRadius:14},
eyebrow:{color:"#c4b5fd",fontSize:11,fontWeight:"800",letterSpacing:1.7},
profileGrid:{flexDirection:"row",flexWrap:"wrap",justifyContent:"center",gap:12},
profileTile:{width:"47%",minHeight:148,backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:20,padding:14,alignItems:"center",justifyContent:"center",gap:8},
detailHero:{height:290,borderRadius:24,overflow:"hidden",backgroundColor:colors.surface,justifyContent:"flex-end"},detailShade:{padding:20,gap:7,backgroundColor:"#07070cdb"},
libraryCard:{flexDirection:"row",gap:12,alignItems:"center",padding:12,marginBottom:12,borderRadius:18,borderWidth:1,borderColor:colors.line,backgroundColor:colors.surface},libraryArtwork:{width:74,height:108,borderRadius:12,backgroundColor:colors.raised,overflow:"hidden",alignItems:"center",justifyContent:"center"},libraryBody:{flex:1,gap:7},
sourceBody:{padding:20,gap:13,paddingBottom:32},sourceTitle:{fontSize:28,fontWeight:"900",letterSpacing:-.6,color:colors.ink},providerChips:{flexDirection:"row",flexWrap:"wrap",gap:7},providerChip:{flexDirection:"row",alignItems:"center",gap:7,paddingHorizontal:11,paddingVertical:8,borderRadius:99,backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line},providerDot:{width:7,height:7,borderRadius:4,backgroundColor:"#86efac"},providerLabel:{fontSize:13,fontWeight:"700",color:colors.ink},sourceEmpty:{borderRadius:20,backgroundColor:colors.surface,padding:20,borderWidth:1,borderColor:colors.line,gap:9},sourceEmptyIcon:{width:38,height:38,tintColor:"#c4b5fd"},sourceCard:{flexDirection:"row",alignItems:"center",padding:14,gap:12,borderRadius:16,backgroundColor:colors.surface,borderWidth:1,borderColor:"#8b5cf655"},sourcePlay:{width:44,height:44,borderRadius:13,backgroundColor:colors.brand,alignItems:"center",justifyContent:"center"},sourceReady:{color:"#86efac",fontSize:12,fontWeight:"700",paddingTop:4},
playerBody:{padding:18,gap:13,paddingBottom:28},playerFrame:{width:"100%",aspectRatio:16/9,borderRadius:16,overflow:"hidden",backgroundColor:"#000"},playerVideo:{width:"100%",height:"100%"},playerLoading:{position:"absolute",top:0,bottom:0,left:0,right:0,backgroundColor:"#07070cc4",alignItems:"center",justifyContent:"center",gap:8},
catalogArea:{flex:1},detailOverlay:{position:"absolute",top:0,bottom:0,left:0,right:0,backgroundColor:colors.bg},
catalogList:{paddingHorizontal:20,paddingTop:18,paddingBottom:28},
catalogHeader:{gap:15,marginBottom:12},catalogFooter:{gap:14,paddingVertical:12},
categoryRow:{flexDirection:"row",gap:8},chip:{flex:1,minHeight:44,borderRadius:999,borderWidth:1,borderColor:colors.line,backgroundColor:colors.surface,alignItems:"center",justifyContent:"center"},
chipActive:{backgroundColor:"#8b5cf626",borderColor:colors.brand},chipText:{fontSize:14,fontWeight:"600",color:colors.muted},chipTextActive:{color:colors.ink,fontWeight:"800"},
sectionRow:{flexDirection:"row",justifyContent:"space-between",alignItems:"center"},sectionTitle:{fontSize:19,fontWeight:"800",color:colors.ink},
heroMeta:{flexDirection:"row",alignItems:"center",gap:8},heroBadge:{color:"#c4b5fd",fontSize:11,fontWeight:"800",letterSpacing:1.5},heroTitle:{fontSize:28,fontWeight:"900",color:colors.ink,letterSpacing:-.6},heroAction:{alignSelf:"flex-start",paddingHorizontal:16,minHeight:44,borderRadius:12,justifyContent:"center",backgroundColor:colors.brand},
searchHeader:{paddingHorizontal:20,paddingTop:12,paddingBottom:8,gap:10},searchFocused:{borderColor:colors.brand},searchClear:{width:44,minHeight:44,alignItems:"center",justifyContent:"center"},emptyCatalogue:{paddingVertical:32,gap:12,alignItems:"center",paddingHorizontal:12},emptyIcon:{width:44,height:44,tintColor:"#c4b5fd"},emptyCopy:{textAlign:"center"},searchBox:{flexDirection:"row",alignItems:"center",borderWidth:1,borderColor:colors.line,backgroundColor:colors.surface,minHeight:50,paddingHorizontal:14,borderRadius:14,gap:10},searchIcon:{fontSize:24,color:"#c4b5fd"},searchInput:{flex:1,color:colors.ink,fontSize:16,minHeight:48},clearText:{fontSize:24,color:colors.muted}
});
