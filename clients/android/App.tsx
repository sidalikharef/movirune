import React,{useCallback,useEffect,useMemo,useRef,useState} from "react";
import {ActivityIndicator,Alert,AppState,BackHandler,FlatList,Image,Platform,Pressable,ScrollView,StatusBar,StyleSheet,Switch,Text,TextInput,View,useWindowDimensions} from "react-native";
import {SafeAreaProvider,SafeAreaView} from "react-native-safe-area-context";
import * as SecureStore from "expo-secure-store";
import * as Crypto from "expo-crypto";
import {VideoView,useVideoPlayer} from "expo-video";
import {Client,ApiError} from "./src/api";
import {art,isProgress,mediaIdentity,safeOrigin,type Entry,type Media,type Profile,type PlaybackTarget,type Chapter} from "./src/contracts";
import {appendUnique,catalogueRequests,categories,combinePages,type Category} from "./src/browse";
import {CinemaBackground,LoginScreen,SplashScreen} from "./src/AuthScreens";
import {enabledStreamProviderNames,mobileSources,streamQuery,type MobileSource} from "./src/sources";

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
function Brand(){return <Image source={require("./assets/brand.png")} resizeMode="contain" style={styles.brand} accessibilityLabel="Movirune"/>;}
function Message({message}:{message:string}){return message?<Text accessibilityRole="alert" style={styles.error}>{message}</Text>:null;}
function Heading({title,caption}:{title:string;caption?:string}){return <View><Text style={styles.heading}>{title}</Text>{!!caption&&<Text style={styles.muted}>{caption}</Text>}</View>;}
function Poster({media,onPress,width=132}:{media:Media;onPress:()=>void;width?:number}){const uri=art(media.Poster);return <Pressable accessibilityRole="button" accessibilityLabel={"Details for "+media.Name} onPress={onPress} style={{width,gap:7,marginBottom:16}}><View style={[styles.poster,{height:width*1.5}]}>{uri?<Image source={{uri}} resizeMode="cover" fadeDuration={0} style={StyleSheet.absoluteFill}/>:<Text style={styles.muted}>No artwork</Text>}</View><Text numberOfLines={2} style={styles.cardTitle}>{media.Name}</Text><Text style={styles.small}>{media.Date?.slice(0,4)||"—"}{media.Rating!=null?" · ★ "+media.Rating.toFixed(1):""}{media.Anime?" · Anime":""}</Text></Pressable>;}
function profileAccent(id:string){const palette=["#6d4ac7","#4f46b5","#9b467a","#286775","#8b5a2b"];let n=0;for(const c of id)n=(n*31+c.charCodeAt(0))>>>0;return palette[n%palette.length];}
type NativeChildren=React.ReactElement|boolean|null|undefined|NativeChildren[];
function Shell({children}:{children:NativeChildren}){return <SafeAreaView style={styles.safe}><StatusBar barStyle="light-content"/>{children}</SafeAreaView>;}
type Stage="startup"|"login"|"profiles"|"catalog";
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
 const [source,setSource]=useState<PlaybackTarget|null>(null),[playing,setPlaying]=useState<{target:PlaybackTarget;url:string}|null>(null);
 const detailGeneration=useRef(0),actionLock=useRef(false);
 const resetView=()=>{detailGeneration.current++;setDetail(null);setSeason(null);setEpisodes([]);setSource(null);setPlaying(null);setDetailError("");setTab("Home");};
 const loadProfiles=async()=>{const data=await client.profiles();if(!Array.isArray(data))throw new Error("Invalid profile response.");setProfiles(data);setStage("profiles");};
 useEffect(()=>{let live=true;(async()=>{try{const restored=await client.restore();if(!live)return;if(restored)await loadProfiles();else setStage("login");}catch{if(live){setError("Saved session could not be restored.");setStage("login");}}})();return()=>{live=false;};},[client]);
 const act=async(fn:()=>Promise<void>)=>{if(actionLock.current)return;actionLock.current=true;setBusy(true);setError("");try{await fn();}catch(e){setError(labelError(e));}finally{actionLock.current=false;setBusy(false);}};
 const signIn=()=>void act(async()=>{const secret=password;setPassword("");await client.login(email.trim(),secret,remember);await loadProfiles();});
 async function enter(p:Profile,code?:string){if(p.locked&&!code){setPendingProfile(p);setPin("");return;}if(p.locked)await client.unlock(p.id,code||"");if(p.system_kind==="kids")await client.disableRemember();resetView();setPendingProfile(null);setPin("");setProfile(p);setStage("catalog");}
 async function signOut(){try{await client.logout();}catch{setError("Signed out locally; remote revocation could not be confirmed.");}finally{setProfiles([]);setProfile(null);resetView();setStage("login");setPassword("");}}
 function backToProfiles(){if(profile?.system_kind==="kids"){Alert.alert("Leave Kids mode?","To leave Kids mode, sign out and sign in again with your account credentials.",[{text:"Stay",style:"cancel"},{text:"Sign out",onPress:()=>void act(signOut)}]);return;}resetView();setProfile(null);setStage("profiles");}
 async function openDetails(media:Media){if(!profile)return;const identity=mediaIdentity(media.id);if(!identity)return;const gen=++detailGeneration.current;setDetail(media);setSeason(null);setEpisodes([]);setDetailError("");setDetailLoading(true);try{const result=await client.discovery(profile.id,{kind:identity.kind,feed:"details",id:identity.id,page:1,language:"en"});if(gen!==detailGeneration.current)return;const actual=result.Items.find(x=>x.id===identity.parent)||result.Items[0];if(!actual||actual.id!==identity.parent)throw new Error("Title details are unavailable.");setDetail(actual);}catch(e){if(gen===detailGeneration.current)setDetailError(labelError(e));}finally{if(gen===detailGeneration.current)setDetailLoading(false);}}
 async function openSeason(number:number){if(!profile||!detail)return;const id=mediaIdentity(detail.id);if(!id)return;const gen=++detailGeneration.current;setSeason(number);setEpisodes([]);setDetailLoading(true);setDetailError("");try{const res=await client.discovery(profile.id,{kind:"tv",feed:"details",id:id.id,season:number,page:1,language:"en"});if(gen===detailGeneration.current)setEpisodes(res.Items[0]?.Episodes??[]);}catch(e){if(gen===detailGeneration.current)setDetailError(labelError(e));}finally{if(gen===detailGeneration.current)setDetailLoading(false);}}
 async function preparePlayback(item:string,title:string,series?:string,imdb?:string){if(!profile||profile.system_kind==="kids"||detailLoading)return;setDetailError("");setBusy(true);const generation=detailGeneration.current;try{const history=await client.entries(profile.id,"history");if(generation!==detailGeneration.current)return;const entry=history.find(x=>x.item===item&&x.kind==="progress");setSource({item,title,series,imdb,base:entry?.revision??0,progress:entry&&isProgress(entry.value)?entry.value:undefined});}catch(e){setDetailError(labelError(e));}finally{setBusy(false);}}
 async function resumeEntry(entry:Entry,title?:string){const id=mediaIdentity(entry.item);if(!id||!profile||profile.system_kind==="kids")return;const label=id.kind==="movie"?"Movie":"Series";await preparePlayback(entry.item,(title||label+" "+id.id)+(id.episode?" · S"+id.season+" E"+id.episode:""),id.kind==="tv"?id.parent:undefined);}
 useEffect(()=>{const sub=BackHandler.addEventListener("hardwareBackPress",()=>{
   if(playing){Alert.alert("Playback","Use the player’s Save & Close or Close without saving controls.");return true;}
   if(source){setSource(null);return true;}
   if(detail){detailGeneration.current++;setDetail(null);setDetailLoading(false);return true;}
   if(stage==="catalog"&&tab!=="Home"){setTab("Home");return true;}
   if(stage==="profiles"&&pendingProfile){setPendingProfile(null);setPin("");return true;}
   return false;
 });return()=>sub.remove();},[playing,source,detail,stage,tab,pendingProfile]);
 if(stage==="startup")return <Shell><SplashScreen/></Shell>;
 if(stage==="login")return <Shell><LoginScreen email={email} password={password} remember={remember} busy={busy} error={error} setEmail={setEmail} setPassword={setPassword} setRemember={setRemember} signIn={signIn}/></Shell>;
 if(stage==="profiles")return <Shell><View style={styles.catalogArea}><CinemaBackground/><ScrollView contentContainerStyle={styles.form}><Brand/><Text style={styles.eyebrow}>WELCOME BACK</Text><Heading title="Who’s watching?" caption="Choose your profile to enter your cinema."/><Message message={error}/>{!pendingProfile&&<View style={styles.profileGrid}>{profiles.map(p=><Pressable key={p.id} accessibilityRole="button" onPress={()=>void act(()=>enter(p))} disabled={busy} style={styles.profileTile}><View style={[styles.avatar,{backgroundColor:profileAccent(p.avatar||p.id)}]}><Text style={styles.avatarText}>{p.name.slice(0,1).toUpperCase()}</Text></View><Text numberOfLines={1} style={styles.cardTitle}>{p.name}</Text><Text style={styles.small}>{p.system_kind==="kids"?"Kids · protected":p.locked?"PIN required":"Personal profile"}</Text></Pressable>)}</View>}{pendingProfile&&<View style={styles.panel}><Heading title={"Unlock "+pendingProfile.name} caption="This profile is protected by its desktop PIN."/><TextInput accessibilityLabel="Profile PIN" placeholder="PIN" placeholderTextColor={colors.muted} keyboardType="number-pad" secureTextEntry autoFocus maxLength={10} value={pin} onChangeText={setPin} style={styles.input}/><Button title="Unlock" disabled={busy||!/^\d{4,10}$/.test(pin)} onPress={()=>void act(()=>enter(pendingProfile,pin))}/><Button title="Cancel" secondary onPress={()=>{setPendingProfile(null);setPin("");}}/></View>}<Button title="Sign out" secondary disabled={busy} onPress={()=>void act(signOut)}/></ScrollView></View></Shell>;
 if(!profile)return <Shell><View style={styles.center}><Text style={styles.muted}>Profile not selected</Text><Button title="Choose profile" onPress={()=>setStage("profiles")}/></View></Shell>;
 if(playing)return <Shell><Playback key={playing.target.item} url={playing.url} target={playing.target} save={(progress,key,base)=>client.sync(profile.id,playing.target.item,base,progress,key)} close={()=>{setPlaying(null);setSource(null);setDetail(null);setTab("Library");}}/></Shell>;
 if(source)return <Shell><SourceScreen client={client} profile={profile} target={source} back={()=>setSource(null)} start={url=>setPlaying({url,target:source})}/></Shell>;
 return <Shell><View style={styles.top}><Brand/><Pressable accessibilityRole="button" accessibilityLabel="Profile menu" onPress={backToProfiles} style={styles.avatarSmall}><Text style={styles.cardTitle}>{profile.name.slice(0,1).toUpperCase()}</Text></Pressable></View><Message message={error}/>
 <View style={styles.catalogArea}><View style={styles.catalogArea} pointerEvents={detail?"none":"auto"} accessibilityElementsHidden={!!detail} importantForAccessibility={detail?"no-hide-descendants":"auto"}>{tab==="Library"?<Library key={profile.id} client={client} profile={profile} resume={(e,title)=>void resumeEntry(e,title)} />:tab==="TV"?<LiveTV/>:<Catalog key={profile.id+tab} client={client} profile={profile} search={tab==="Search"} fixedCategory={tab==="Movies"?"movies":tab==="Series"?"series":tab==="Anime"?"anime":undefined} open={m=>void openDetails(m)}/>}</View>{detail&&<ScrollView key={detail.id} style={styles.detailOverlay} contentContainerStyle={styles.body}><Button title="‹ Back" secondary onPress={()=>{detailGeneration.current++;setDetail(null);setDetailLoading(false);}}/><View style={styles.detailHero}>{!!art(detail.Backdrop,"w780")&&<Image source={{uri:art(detail.Backdrop,"w780")!}} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={0}/>}<View style={styles.detailShade}><Text style={styles.eyebrow}>{detail.Anime?"ANIME":mediaIdentity(detail.id)?.kind==="tv"?"SERIES":"MOVIE"}</Text><Text style={styles.heroTitle}>{detail.Name}</Text><Text style={styles.muted}>{[detail.Date?.slice(0,4),detail.Rating!=null?"★ "+detail.Rating.toFixed(1):null,detail.Runtime?detail.Runtime+" min":null].filter(Boolean).join(" · ")}</Text></View></View><Text style={styles.text}>{detail.Overview||"No synopsis available."}</Text><Text style={styles.muted}>{detail.Genres?.join(" · ")}</Text>{detailLoading&&<ActivityIndicator color={colors.brand}/>}<Message message={detailError}/><Text style={styles.small}>Discover metadata. A title does not imply a playable source.</Text>{profile.system_kind==="kids"?<Text style={styles.muted}>External media playback is disabled in Kids mode.</Text>:mediaIdentity(detail.id)?.kind==="movie"?<Button title="Watch now" disabled={busy||detailLoading||!!detailError} onPress={()=>void preparePlayback(detail.id,detail.Name,undefined,detail.IMDB)}/>:<View style={styles.panel}><Heading title="Episodes" caption="Choose a released episode to see your configured sources."/><ScrollView horizontal contentContainerStyle={styles.row}>{detail.Seasons?.map(s=><Button key={s.Season} title={"Season "+s.Season} secondary={season!==s.Season} onPress={()=>void openSeason(s.Season)}/>)}</ScrollView>{episodes.filter(ep=>!!ep.Date&&ep.Date<=new Date().toISOString().slice(0,10)).map(ep=><Pressable accessibilityRole="button" key={ep.ID} style={styles.profile} disabled={busy} onPress={()=>void preparePlayback(detail.id+":s"+ep.Season+":e"+ep.Number,detail.Name+" · S"+ep.Season+" E"+ep.Number,detail.id,detail.IMDB)}><Text style={styles.cardTitle}>{ep.Number}. {ep.Name}</Text><Text style={styles.muted}>›</Text></Pressable>)}</View>}<Heading title="Cast"/><Text style={styles.muted}>{detail.Cast?.slice(0,8).map(c=>c.Name).join(" · ")||"No cast data"}</Text></ScrollView>}</View>
 {!detail&&<BottomNav selected={tab} choose={setTab} kids={profile.system_kind==="kids"}/>}
 </Shell>;
}
function Catalog({client,profile,search,fixedCategory,open}:{client:Client;profile:Profile;search:boolean;fixedCategory?:Category;open:(media:Media)=>void}){
  const [category,setCategory]=useState<Category>(fixedCategory||"all");
  const [query,setQuery]=useState(""),[items,setItems]=useState<Media[]>([]);
  const [page,setPage]=useState(1),[more,setMore]=useState(false);
  const [loading,setLoading]=useState(true),[error,setError]=useState(""),[retry,setRetry]=useState(0);
  const {width}=useWindowDimensions();
  const columns=width>=720?4:width>=520?3:2;
  const gap=12;
  const cardWidth=Math.floor((width-40-gap*(columns-1))/columns);
  const seq=useRef(0);
  useEffect(()=>{
    const gen=++seq.current,controller=new AbortController();
    setLoading(true);setError("");
    if(page===1){setItems([]);setMore(false);}
    const requests=catalogueRequests(category,search,query,page);
    if(!requests.length){setLoading(false);setMore(false);return ()=>controller.abort();}
    const timer=setTimeout(()=>{
      Promise.all(requests.map(request=>client.discovery(profile.id,request,controller.signal)))
        .then(pages=>{if(gen!==seq.current||controller.signal.aborted)return;
          const result=combinePages(category,pages);
          setItems(old=>page===1?result.Items:appendUnique(old,result.Items));
          setMore(result.More&&page<500);
        }).catch(e=>{
          if(gen===seq.current&&!controller.signal.aborted){setError(labelError(e));setMore(false);}
        }).finally(()=>{if(gen===seq.current&&!controller.signal.aborted)setLoading(false);});
    },search?260:0);
    return()=>{clearTimeout(timer);controller.abort();seq.current++;};
  },[client,profile.id,category,query,page,search,retry]);
  function changeCategory(value:Category){
    if(value===category)return;
    setItems([]);setMore(false);setError("");setLoading(true);setPage(1);setCategory(value);
  }
  const hero=search?undefined:items.find(m=>!!art(m.Backdrop,"w780"))??items[0];
  const posters=useMemo(()=>hero?items.filter(m=>m.id!==hero.id):items,[items,hero]);
  const renderItem=useCallback(({item}:{item:Media})=><Poster media={item} onPress={()=>open(item)} width={cardWidth}/>,[open,cardWidth]);
  const section=categories.find(c=>c.id===category)?.label||"Titles";
  const header=<View style={styles.catalogHeader}>
    <Text style={styles.eyebrow}>{search?"EXPLORE THE CATALOGUE":"MOVIRUNE · DISCOVER"}</Text>
    <Heading title={search?"Find your next watch":fixedCategory?section:"Cinema, on your terms."} caption={search?"Search movies, series and anime.":"Trending picks, selected for your screen."}/>
    {search&&<View style={styles.searchBox}><Image source={require("./assets/nav/search.png")} style={[styles.navIcon,{tintColor:"#c4b5fd"}]}/><TextInput accessibilityLabel="Search titles" placeholder="Search titles…" placeholderTextColor={colors.muted} autoCorrect={false} value={query} onChangeText={t=>{setQuery(t.slice(0,100));setPage(1);setItems([]);setMore(false);}} style={styles.searchInput}/>{!!query&&<Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={()=>{setQuery("");setItems([]);setPage(1);}} hitSlop={10}><Text style={styles.clearText}>×</Text></Pressable>}</View>}
    {!fixedCategory&&<View style={styles.categoryRow}>{categories.map(c=><Pressable key={c.id} accessibilityRole="tab" accessibilityState={{selected:category===c.id}} onPress={()=>changeCategory(c.id)} style={[styles.chip,category===c.id&&styles.chipActive]}><Text style={[styles.chipText,category===c.id&&styles.chipTextActive]}>{c.label}</Text></Pressable>)}</View>}
    <Message message={error}/>
    {!!error&&<Button title="Retry" secondary onPress={()=>setRetry(x=>x+1)}/>}
    {hero&&<Pressable accessibilityRole="button" accessibilityLabel={"Open "+hero.Name} onPress={()=>open(hero)} style={styles.heroCard}>
      {!!art(hero.Backdrop,"w780")&&<Image source={{uri:art(hero.Backdrop,"w780")!}} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={0}/>}
      <View style={styles.heroShade}><View style={styles.heroMeta}><Text style={styles.heroBadge}>FEATURED</Text><Text style={styles.small}>{hero.Date?.slice(0,4)||""}{hero.Rating!=null?" · ★ "+hero.Rating.toFixed(1):""}</Text></View><Text numberOfLines={2} style={styles.heroTitle}>{hero.Name}</Text><Text numberOfLines={2} style={styles.text}>{hero.Overview}</Text><View style={styles.heroAction}><Text style={styles.buttonText}>View details ›</Text></View></View>
    </Pressable>}
    <View style={styles.sectionRow}><Text style={styles.sectionTitle}>{search?(query.trim()?"Search results":"Search"):category==="all"?"Trending now":"Trending "+section.toLowerCase()}</Text><Text style={styles.small}>{items.length?items.length+" titles":""}</Text></View>
  </View>;
  const footer=<View style={styles.catalogFooter}>
    {loading&&<ActivityIndicator color={colors.brand}/>}
    {!loading&&!items.length&&!error&&<Text style={styles.muted}>{search&&!query.trim()?"Enter a title to search.":more?"No matching titles on this page. Load more results.":"No titles found."}</Text>}
    {more&&<Button title="Load more" secondary disabled={loading} onPress={()=>setPage(p=>p+1)}/>}
  </View>;
  return <FlatList key={columns} data={posters} keyExtractor={m=>m.id} renderItem={renderItem} numColumns={columns}
    ListHeaderComponent={header} ListFooterComponent={footer} contentContainerStyle={styles.catalogList}
    columnWrapperStyle={{gap}} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
    initialNumToRender={8} maxToRenderPerBatch={8} updateCellsBatchingPeriod={50} windowSize={5}
    removeClippedSubviews={Platform.OS==="android"} showsVerticalScrollIndicator={false}/>;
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
 ListFooterComponent={<View style={styles.catalogFooter}>{loading&&<ActivityIndicator color={colors.brand}/>}{!loading&&!entries.length&&profile.system_kind!=="kids"&&!error&&<View style={styles.panel}><Text style={styles.cardTitle}>Your next story starts here.</Text><Text style={styles.muted}>Start watching a title to see its progress on this device.</Text></View>}{more&&<Button title="Load more" secondary disabled={loading} onPress={()=>setCursor(next)}/>}<Button title="Refresh library" secondary disabled={loading} onPress={()=>{setCursor(0);setRetry(x=>x+1);}}/></View>}/>;
}
function SourceScreen({client,profile,target,back,start}:{client:Client;profile:Profile;target:PlaybackTarget;back:()=>void;start:(url:string)=>void}){
  const [providers,setProviders]=useState<string[]>([]),[sources,setSources]=useState<MobileSource[]>([]),[loading,setLoading]=useState(true),[error,setError]=useState(""),[retry,setRetry]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();let live=true;
    setProviders([]);setSources([]);setError("");setLoading(true);
    if(profile.system_kind==="kids"){setLoading(false);return()=>controller.abort();}
    const run=async()=>{
      const names=enabledStreamProviderNames(await client.addons(profile.id,controller.signal));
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
      if(!query)throw new Error("This title is not a playable movie or episode.");
      let result:MobileSource[]=[];
      for(const id of query.ids){
        const response=await client.streams(profile.id,query.type,id,controller.signal);
        if(!Array.isArray(response))throw new Error("Invalid source response.");
        const parsed=mobileSources(response,mediaOrigin,false);
        if(parsed.length){result=parsed;break;}
      }
      if(live&&!controller.signal.aborted)setSources(result);
    };
    void run().catch(e=>{if(live&&!controller.signal.aborted)setError(labelError(e));}).finally(()=>{if(live&&!controller.signal.aborted)setLoading(false);});
    return()=>{live=false;controller.abort();};
  },[client,profile.id,profile.system_kind,target.item,target.imdb,retry]);
  return <ScrollView contentContainerStyle={styles.body}><Button title="‹ Back" secondary onPress={back}/><Text style={styles.eyebrow}>WATCH NOW · YOUR PROFILE</Text><Heading title={target.title} caption="Sources enabled on your Movirune account"/><Text style={styles.muted}>Manage add-ons on desktop. Only authorized mobile-compatible sources can be played.</Text>{providers.length>0&&<View style={styles.panel}><Text style={styles.eyebrow}>{providers.length} ENABLED PROVIDERS</Text><Text style={styles.muted}>{providers.join(" · ")}</Text></View>}<Message message={error}/>{loading&&<View style={styles.panel}><ActivityIndicator color={colors.brand}/><Text style={styles.muted}>Checking your configured providers…</Text></View>}{sources.map(source=><View key={source.key} style={styles.panel}><Text style={styles.eyebrow}>{source.provider}</Text><Text style={styles.cardTitle}>{source.name}</Text>{!!source.detail&&<Text style={styles.muted}>{source.detail}</Text>}{source.url?<Button title="Play" onPress={()=>start(source.url!)}/>:<Text style={styles.small}>{source.reason}</Text>}</View>)}{!loading&&!sources.length&&!error&&<View style={styles.panel}><Text style={styles.cardTitle}>{providers.length?"No compatible mobile source found":"No streaming provider enabled"}</Text><Text style={styles.muted}>{providers.length?"Your profile’s enabled providers were checked. Some desktop sources require local credentials or a transport unavailable on mobile.":"Enable your authorized streaming provider for this profile on desktop, then refresh."}</Text></View>}{!loading&&<Button title="Refresh sources" secondary onPress={()=>setRetry(x=>x+1)}/>}</ScrollView>;
}
function Playback({url,target,save,close}:{url:string;target:PlaybackTarget;save:(p:{position:number;duration:number;completed:boolean;series?:string},key:string,base:number)=>Promise<{revisions:number[]}>;close:()=>void}){
 const player=useVideoPlayer({uri:url,contentType:"progressive"},p=>{p.loop=false;p.play();});
 const [error,setError]=useState(""),[saving,setSaving]=useState(false),[ready,setReady]=useState(false);
 const restored=useRef(false),pending=useRef<{key:string;progress:{position:number;duration:number;completed:boolean;series?:string}}|null>(null);
 const lock=useRef(false);
 useEffect(()=>{const sub=AppState.addEventListener("change",state=>{if(state!=="active")player.pause();});return()=>sub.remove();},[player]);
 useEffect(()=>{const update=(status:string)=>{if(status==="error"){setError("The file could not be played. Check supported format and authorized source.");setReady(false);}else if(status==="readyToPlay"){setReady(true);if(!restored.current){restored.current=true;if(target.progress&&!target.progress.completed&&target.progress.position<player.duration)player.currentTime=target.progress.position;}}};const sub=player.addListener("statusChange",event=>update(event.status));update(player.status);return()=>sub.remove();},[player,target.progress]);
 async function saveClose(){if(lock.current)return;lock.current=true;setSaving(true);setError("");player.pause();try{const duration=Math.floor(player.duration),position=Math.min(duration,Math.max(0,Math.floor(player.currentTime)));if(!pending.current){if(!Number.isFinite(duration)||duration<=0)throw new Error("No valid playback checkpoint.");pending.current={key:Crypto.randomUUID(),progress:{position,duration,completed:position>=duration-2,...(target.series?{series:target.series}:{})}};}const p=pending.current;await save(p.progress,p.key,target.base);close();}catch(e){setError(labelError(e));}finally{lock.current=false;setSaving(false);}}
 return <View style={styles.body}><Heading title={target.title}/><VideoView player={player} style={styles.video} nativeControls contentFit="contain" fullscreenOptions={{enable:true}}/><Message message={error}/><Button title={saving?"Saving…":"Save checkpoint & close"} disabled={saving||(!ready&&!pending.current)} onPress={()=>void saveClose()}/><Button title="Close without saving" secondary disabled={saving} onPress={()=>{player.pause();close();}}/><Text style={styles.small}>Playback uses native progressive MP4. No media URL is stored. If a checkpoint conflicts, close and reload the library before trying again.</Text></View>;
}
export default function App(){try{safeOrigin(apiOrigin,__DEV__&&process.env.EXPO_PUBLIC_MOVIRUNE_DEV_HTTP==="1");}catch{return <SafeAreaProvider><Shell><View style={styles.center}><Brand/><Text style={styles.error}>Invalid trusted API origin configuration.</Text></View></Shell></SafeAreaProvider>;}return <SafeAreaProvider><Main/></SafeAreaProvider>;}
const styles=StyleSheet.create({safe:{flex:1,backgroundColor:colors.bg},center:{flex:1,alignItems:"center",justifyContent:"center",gap:16,padding:24},form:{padding:24,gap:18,flexGrow:1},login:{justifyContent:"center"},brand:{width:180,height:48,alignSelf:"center"},top:{paddingHorizontal:18,paddingVertical:8,flexDirection:"row",alignItems:"center",justifyContent:"space-between",borderBottomWidth:1,borderBottomColor:colors.line},avatarSmall:{width:44,height:44,borderRadius:22,alignItems:"center",justifyContent:"center",backgroundColor:colors.raised},body:{padding:20,gap:16,paddingBottom:28},heading:{fontSize:28,fontWeight:"800",color:colors.ink,letterSpacing:-0.7},text:{fontSize:15,lineHeight:23,color:colors.ink},muted:{fontSize:14,lineHeight:21,color:colors.muted},small:{fontSize:12,color:colors.muted},error:{fontSize:14,lineHeight:20,color:colors.error,padding:8},input:{minHeight:48,borderWidth:1,borderColor:colors.line,backgroundColor:colors.surface,borderRadius:12,padding:14,color:colors.ink,fontSize:15},button:{backgroundColor:colors.brand,borderRadius:14,minHeight:44,paddingHorizontal:18,paddingVertical:13,alignItems:"center",justifyContent:"center"},secondary:{backgroundColor:colors.raised,borderColor:colors.line,borderWidth:1},disabled:{opacity:.42},buttonText:{color:colors.ink,fontWeight:"700",fontSize:14},row:{flexDirection:"row",alignItems:"center",gap:12,flexWrap:"wrap"},panel:{borderWidth:1,borderColor:colors.line,backgroundColor:colors.surface,borderRadius:16,padding:16,gap:12},profile:{backgroundColor:colors.surface,borderRadius:18,borderWidth:1,borderColor:colors.line,padding:14,flexDirection:"row",alignItems:"center",gap:14,justifyContent:"space-between"},avatar:{width:52,height:52,borderRadius:18,backgroundColor:colors.accent,justifyContent:"center",alignItems:"center"},avatarText:{fontWeight:"800",fontSize:24,color:colors.ink},cardTitle:{color:colors.ink,fontSize:15,fontWeight:"700"},poster:{backgroundColor:colors.raised,borderRadius:14,overflow:"hidden",alignItems:"center",justifyContent:"center"},grid:{flexDirection:"row",flexWrap:"wrap",gap:12,justifyContent:"center"},hero:{width:"100%",height:220,borderRadius:18,backgroundColor:colors.surface},heroCard:{height:338,borderRadius:24,overflow:"hidden",backgroundColor:colors.surface,justifyContent:"flex-end"},heroShade:{padding:18,gap:8,backgroundColor:"#07070cd8"},nav:{borderTopWidth:1,borderTopColor:colors.line,backgroundColor:colors.surface,paddingHorizontal:6,paddingVertical:5},navRow:{flexDirection:"row",alignItems:"center"},navItem:{minHeight:56,borderRadius:12,alignItems:"center",justifyContent:"center",gap:5},navIcon:{width:24,height:24},navLabel:{fontSize:10,fontWeight:"600",color:colors.muted},navLabelActive:{color:"#c4b5fd",fontWeight:"800"},navActive:{backgroundColor:"#8b5cf61f",borderWidth:1,borderColor:"#8b5cf64d"},progress:{height:5,borderRadius:5,backgroundColor:colors.raised,overflow:"hidden"},progressFill:{height:5,backgroundColor:colors.brand},video:{width:"100%",height:240,backgroundColor:"#000",borderRadius:14},
eyebrow:{color:"#c4b5fd",fontSize:11,fontWeight:"800",letterSpacing:1.7},
profileGrid:{flexDirection:"row",flexWrap:"wrap",justifyContent:"center",gap:12},
profileTile:{width:"47%",minHeight:148,backgroundColor:colors.surface,borderWidth:1,borderColor:colors.line,borderRadius:20,padding:14,alignItems:"center",justifyContent:"center",gap:8},
detailHero:{height:290,borderRadius:24,overflow:"hidden",backgroundColor:colors.surface,justifyContent:"flex-end"},detailShade:{padding:20,gap:7,backgroundColor:"#07070cdb"},
libraryCard:{flexDirection:"row",gap:12,alignItems:"center",padding:12,marginBottom:12,borderRadius:18,borderWidth:1,borderColor:colors.line,backgroundColor:colors.surface},libraryArtwork:{width:74,height:108,borderRadius:12,backgroundColor:colors.raised,overflow:"hidden",alignItems:"center",justifyContent:"center"},libraryBody:{flex:1,gap:7},
catalogArea:{flex:1},detailOverlay:{position:"absolute",top:0,bottom:0,left:0,right:0,backgroundColor:colors.bg},
catalogList:{paddingHorizontal:20,paddingTop:18,paddingBottom:28},
catalogHeader:{gap:15,marginBottom:12},catalogFooter:{gap:14,paddingVertical:12},
categoryRow:{flexDirection:"row",gap:8},chip:{flex:1,minHeight:44,borderRadius:999,borderWidth:1,borderColor:colors.line,backgroundColor:colors.surface,alignItems:"center",justifyContent:"center"},
chipActive:{backgroundColor:"#8b5cf626",borderColor:colors.brand},chipText:{fontSize:14,fontWeight:"600",color:colors.muted},chipTextActive:{color:colors.ink,fontWeight:"800"},
sectionRow:{flexDirection:"row",justifyContent:"space-between",alignItems:"center"},sectionTitle:{fontSize:19,fontWeight:"800",color:colors.ink},
heroMeta:{flexDirection:"row",alignItems:"center",gap:8},heroBadge:{color:"#c4b5fd",fontSize:11,fontWeight:"800",letterSpacing:1.5},heroTitle:{fontSize:28,fontWeight:"900",color:colors.ink,letterSpacing:-.6},heroAction:{alignSelf:"flex-start",paddingHorizontal:16,minHeight:44,borderRadius:12,justifyContent:"center",backgroundColor:colors.brand},
searchBox:{flexDirection:"row",alignItems:"center",borderWidth:1,borderColor:colors.line,backgroundColor:colors.surface,minHeight:50,paddingHorizontal:14,borderRadius:14,gap:10},searchIcon:{fontSize:24,color:"#c4b5fd"},searchInput:{flex:1,color:colors.ink,fontSize:16,minHeight:48},clearText:{fontSize:24,color:colors.muted}
});
