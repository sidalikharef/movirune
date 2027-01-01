/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useCallback,useEffect,useMemo,useRef,useState} from "react";
import {AccessibilityInfo,ActivityIndicator,Alert,FlatList,Image,Modal,Platform,Pressable,RefreshControl,ScrollView,StyleSheet,Text,TextInput,View,useWindowDimensions} from "react-native";
import type {Client} from "./api.ts";
import {art,mediaIdentity,type Browse,type CollectionsResponse,type DiscoveryDefinition,type HomeResponse,type Media,type PersonSearchResult,type Profile,type Shelf,type ShelfDescriptor,type ShelfProgress} from "./contracts.ts";
import {buildDiscoverQueries,countActiveFilters,countryOptions,decadeOptions,defaultDiscoverFilters,definitionQueries,definitionTitle,dayDifference,fallbackCollections,fallbackMoods,genreOptions,groupSearchPeople,groupSearchResults,languageOptions,localDefinitions,reasonLabel,searchRelevance,shelfTitle,statusOptions,visibleSearchSections,type DiscoverFilters,type GroupedSection} from "./discovery.ts";

const c={bg:"#07070c",surface:"#12131a",raised:"#1a1c26",ink:"#f5f3ff",muted:"#a8a6b8",brand:"#8b5cf6",accent:"#6366f1",soft:"#c4b5fd",line:"#ffffff1a",error:"#fda4af",green:"#86efac"};
const labelError=(e:unknown)=>e instanceof Error?e.message:"Something went wrong.";
const tone=["#4c1d95","#1e3a8a","#0f766e","#7f1d1d","#831843","#9d174d","#3f3f46"];

type OpenMedia=(media:Media)=>void;
type PlayMedia=(media:Media)=>void;

export function PosterCard({media,onPress,onLongPress,width,rationale}:{media:Media;onPress:()=>void;onLongPress?:()=>void;width:number;rationale?:string}){
 const uri=art(media.Poster);
 const kind=media.id.startsWith("tmdb:tv:")?(media.Anime?"Anime Series":"Series"):(media.Anime?"Anime Film":"Film");
 return <Pressable accessibilityRole="button" accessibilityLabel={"Open "+media.Name} onPress={onPress} onLongPress={onLongPress} delayLongPress={450} style={({pressed})=>[{width,gap:5,marginBottom:14},pressed&&styles.pressed]}>
  <View style={[styles.posterArt,{height:width*1.5}]}>{uri?<Image source={{uri}} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={0}/>:<Text style={styles.muted}>No artwork</Text>}</View>
  <Text numberOfLines={2} style={styles.cardTitle}>{media.Name}</Text>
  <Text numberOfLines={1} style={styles.small}>{[media.Date?.slice(0,4),kind,media.Rating!=null?"★ "+media.Rating.toFixed(1):null].filter(Boolean).join(" · ")}</Text>
  {!!rationale&&<Text numberOfLines={1} style={styles.reasonText}>{rationale}</Text>}
 </Pressable>;
}

function HeroCard({media,onOpen,onPlay,savedLabel}:{media:Media;onOpen:()=>void;onPlay:()=>void;savedLabel?:string}){
 const {width}=useWindowDimensions();
 const backdrop=art(media.Backdrop,"w780")??art(media.Poster,"w780");
 const logo=art(media.Logo,"w780");
 return <View style={[styles.heroCard,{height:Math.min(480,Math.max(360,width*1.12))}]}>
  {backdrop?<Image source={{uri:backdrop}} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={200}/>:null}
  <View style={styles.heroVeil}/>
  <View style={styles.heroContent}>
   <Text style={styles.eyebrow}>{media.id.startsWith("tmdb:tv:")?"SERIES":"FILM"}{media.Date?" · "+media.Date.slice(0,4):""}{savedLabel? " · "+savedLabel:""}</Text>
   {logo?<Image source={{uri:logo}} accessibilityLabel={media.Name} resizeMode="contain" style={styles.heroLogo}/>:<Text numberOfLines={2} style={styles.heroTitle}>{media.Name}</Text>}
   <Text numberOfLines={1} style={styles.heroMeta}>{[media.Rating!=null?"★ "+media.Rating.toFixed(1):null,media.Runtime?media.Runtime+" min":null,media.Language?.toUpperCase(),...(media.Genres??[]).slice(0,2)].filter(Boolean).join(" · ")}</Text>
   {!!media.Overview&&<Text numberOfLines={3} style={styles.heroOverview}>{media.Overview}</Text>}
   <View style={styles.heroActions}>
    <Pressable accessibilityRole="button" accessibilityLabel="Watch now" onPress={onPlay} style={styles.primaryButton}><Image source={require("../assets/nav/play.png")} style={styles.buttonIcon}/><Text style={styles.buttonText}>Watch now</Text></Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel="View details" onPress={onOpen} style={styles.ghostButton}><Text style={styles.buttonText}>More details</Text></Pressable>
   </View>
  </View>
 </View>;
}

export function HomeScreen({client,profile,onOpen,onPlay,onResume}:{client:Client;profile:Profile;onOpen:OpenMedia;onPlay:PlayMedia;onResume:(progress:ShelfProgress,media:Media)=>void}){
 const [home,setHome]=useState<HomeResponse|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(""),[retry,setRetry]=useState(0),[refreshing,setRefreshing]=useState(false);
 const [featuredIndex,setFeaturedIndex]=useState(0),[heroHeld,setHeroHeld]=useState(false),[reduceMotion,setReduceMotion]=useState(false);
 useEffect(()=>{let mounted=true;AccessibilityInfo.isReduceMotionEnabled?.().then(value=>{if(mounted)setReduceMotion(Boolean(value));}).catch(()=>{});return()=>{mounted=false;};},[]);
 useEffect(()=>{
  const controller=new AbortController();let live=true;
  if(!home||!refreshing){if(!refreshing){setLoading(!home);}}
  setError("");
  client.home(profile.id,{language:"en",locale:"en"},controller.signal).then(data=>{
   if(!live||controller.signal.aborted)return;
   if(!data||!Array.isArray(data.shelves)||!Array.isArray(data.featured))throw new Error("Invalid home response.");
   setHome(data);setFeaturedIndex(0);setLoading(false);setRefreshing(false);
  }).catch(e=>{if(live&&!controller.signal.aborted){setError(labelError(e));setLoading(false);setRefreshing(false);}});
  return()=>{live=false;controller.abort();};
 },[client,profile.id,retry,refreshing]);
 const featured=home?.featured?.length?home.featured:home?.hero?[home.hero]:[];
 useEffect(()=>{
  if(featured.length<2||heroHeld||reduceMotion)return;
  const timer=setTimeout(()=>setFeaturedIndex(index=>(index+1)%featured.length),12000);
  return()=>clearTimeout(timer);
 },[featured.length,featuredIndex,heroHeld,reduceMotion]);
 const setRef = useCallback(()=>{setRetry(value=>value+1);},[]);
 const renderShelf=useCallback(({item}:{item:ShelfDescriptor})=><HomeShelf client={client} profile={profile} descriptor={item} onOpen={onOpen} onResume={onResume}/>,[client,profile,onOpen,onResume]);
 if(loading&&!home)return <View style={styles.center}><ActivityIndicator size="large" color={c.soft}/><Text style={styles.muted}>Preparing your cinema…</Text></View>;
 if(error&&!home)return <ScrollView contentContainerStyle={styles.body}><Text style={styles.sectionTitle}>Home</Text><Text accessibilityRole="alert" style={styles.error}>{error}</Text><Pressable accessibilityRole="button" onPress={setRef} style={styles.primaryButton}><Text style={styles.buttonText}>Retry</Text></Pressable></ScrollView>;
 if(!home)return null;
 const hero=featured.length?featured[featuredIndex%featured.length]:null;
 return <FlatList
  data={home.shelves}
  keyExtractor={item=>item.id}
  renderItem={renderShelf}
  initialNumToRender={2}
  maxToRenderPerBatch={2}
  windowSize={4}
  updateCellsBatchingPeriod={60}
  removeClippedSubviews={Platform.OS==="android"}
  refreshControl={<RefreshControl refreshing={refreshing} onRefresh={()=>setRefreshing(true)} tintColor={c.soft}/>}
  contentContainerStyle={styles.homeList}
  ListHeaderComponent={<View style={styles.homeHeader}>
   {hero?<View onTouchStart={()=>setHeroHeld(true)} onTouchEnd={()=>setHeroHeld(false)}><HeroCard media={hero} onOpen={()=>onOpen(hero)} onPlay={()=>{if(hero.id.startsWith("tmdb:movie:"))onPlay(hero);else onOpen(hero);}}/>{featured.length>1?<View style={styles.heroDots}>{featured.map((item,index)=><View key={item.id} style={[styles.heroDot,index===featuredIndex%featured.length&&styles.heroDotActive]}/>)}</View>:null}</View>:<Text style={styles.sectionTitle}>Home</Text>}
  </View>}
  ListFooterComponent={<View style={styles.footerSpace}/>}
 />;
}

const HomeShelf=React.memo(function HomeShelf({client,profile,descriptor,onOpen,onResume}:{client:Client;profile:Profile;descriptor:ShelfDescriptor;onOpen:OpenMedia;onResume:(progress:ShelfProgress,media:Media)=>void}){
 const [shelf,setShelf]=useState<Shelf|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(""),[retry,setRetry]=useState(0);
 const {width}=useWindowDimensions();
 useEffect(()=>{
  const controller=new AbortController();let live=true;setLoading(true);setError("");
  client.homeShelf(profile.id,descriptor.id,{language:"en",locale:"en"},controller.signal).then(response=>{
   if(!live||controller.signal.aborted)return;
   if(!response?.shelf||!Array.isArray(response.shelf.items))throw new Error("Invalid shelf response.");
   setShelf(response.shelf);setLoading(false);
  }).catch(e=>{if(live&&!controller.signal.aborted){setError(labelError(e));setLoading(false);}});
  return()=>{live=false;controller.abort();};
 },[client,profile.id,descriptor.id,retry]);
 const sendFeedback=useCallback((media:Media)=>{
  Alert.alert(media.Name,"Tune your recommendations for this profile",[
   {text:"Cancel",style:"cancel"},
   {text:"Like",onPress:()=>{void client.feedback(profile.id,{item:media.id,signal:"like"}).catch(()=>{});}},
   {text:"Dislike",onPress:()=>{void client.feedback(profile.id,{item:media.id,signal:"dislike"}).catch(()=>{});setShelf(current=>current?{...current,items:current.items.filter(x=>x.id!==media.id)}:current);}},
   {text:"Not interested",onPress:()=>{void client.feedback(profile.id,{item:media.id,signal:"not_interested"}).catch(()=>{});setShelf(current=>current?{...current,items:current.items.filter(x=>x.id!==media.id)}:current);}},
   {text:"Hide",style:"destructive",onPress:()=>{void client.feedback(profile.id,{item:media.id,signal:"hide"}).catch(()=>{});setShelf(current=>current?{...current,items:current.items.filter(x=>x.id!==media.id)}:current);}},
  ]);
 },[client,profile.id]);
 if(loading&&!shelf)return <View style={styles.shelf}><Text style={styles.shelfTitle}>{shelfTitle(descriptor)}</Text><View style={styles.skeletonRow}>{[0,1,2].map(index=><View key={index} style={styles.skeletonCard}/>)}</View></View>;
 if(error&&!shelf)return <View style={styles.shelf}><Text style={styles.shelfTitle}>{shelfTitle(descriptor)}</Text><Text accessibilityRole="alert" style={styles.error}>{error}</Text><Pressable accessibilityRole="button" onPress={()=>setRetry(n=>n+1)} style={styles.smallButton}><Text style={styles.buttonText}>Retry</Text></Pressable></View>;
 if(!shelf||!shelf.items.length)return null;
 const title=shelfTitle(shelf);
 const reason=reasonLabel(shelf.reason);
 if(shelf.type==="continue_watching")return <View style={styles.shelf}><Text style={styles.shelfTitle}>{title}</Text><FlatList horizontal data={shelf.items} keyExtractor={item=>item.id} showsHorizontalScrollIndicator={false} initialNumToRender={4} maxToRenderPerBatch={4} windowSize={3} removeClippedSubviews={Platform.OS==="android"} contentContainerStyle={styles.railContent} renderItem={({item})=>{const progress=shelf.progress?.[item.id];if(!progress)return null;const fraction=progress.duration>0?Math.min(1,progress.position/progress.duration):0;const remaining=Math.max(0,Math.ceil((progress.duration-progress.position)/60));const artUrl=art(item.Backdrop,"w780")??art(item.Poster,"w780");return <Pressable accessibilityRole="button" accessibilityLabel={"Resume "+item.Name} onPress={()=>onResume(progress,item)} style={styles.continueCard}><View style={styles.continueArt}>{artUrl?<Image source={{uri:artUrl}} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={0}/>:<Text style={styles.muted}>No artwork</Text>}<View style={styles.progressTrack}><View style={[styles.progressFill,{width:Math.round(fraction*100)+"%"}]}/></View></View><Text numberOfLines={2} style={styles.cardTitle}>{item.Name}</Text><Text numberOfLines={1} style={styles.small}>{progress.season!=null&&progress.episode!=null?"S"+progress.season+" E"+progress.episode+" · ":""}{remaining} min left</Text></Pressable>;}}/></View>;
 if(shelf.type==="upcoming_episodes"||shelf.type==="recent_episodes")return <View style={styles.shelf}><Text style={styles.shelfTitle}>{title}</Text><FlatList horizontal data={shelf.items} keyExtractor={item=>item.id} showsHorizontalScrollIndicator={false} initialNumToRender={4} maxToRenderPerBatch={4} windowSize={3} removeClippedSubviews={Platform.OS==="android"} contentContainerStyle={styles.railContent} renderItem={({item})=>{const episode=item.NextEpisode??item.LastEpisode;const days=dayDifference(episode?.Date);const artUrl=art(item.Backdrop,"w780")??art(item.Poster,"w780");const upcoming=shelf.type==="upcoming_episodes";return <Pressable accessibilityRole="button" accessibilityLabel={"Open series "+item.Name} onPress={()=>onOpen(item)} style={styles.continueCard}><View style={styles.continueArt}>{artUrl?<Image source={{uri:artUrl}} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={0}/>:null}{upcoming&&days!=null&&days>0?<View style={styles.upcomingBadge}><Text style={styles.upcomingBadgeText}>Not released yet</Text></View>:null}</View><Text numberOfLines={2} style={styles.cardTitle}>{item.Name}</Text>{episode?<Text numberOfLines={1} style={styles.small}>S{episode.Season} E{episode.Number}{episode.Name?" · "+episode.Name:""}</Text>:null}<Text numberOfLines={1} style={styles.reasonText}>{days==null?"Release date unavailable":days>0?"Releases in "+days+" day(s)":"Released "+(episode?.Date??"")}</Text></Pressable>;}}/></View>;
 const posterWidth=width>=700?150:132;
 return <View style={styles.shelf}><Text style={styles.shelfTitle}>{title}</Text>{!!reason&&<Text numberOfLines={1} style={styles.shelfReason}>{reason}</Text>}<FlatList horizontal data={shelf.items} keyExtractor={item=>item.id} showsHorizontalScrollIndicator={false} initialNumToRender={5} maxToRenderPerBatch={5} windowSize={3} removeClippedSubviews={Platform.OS==="android"} contentContainerStyle={styles.railContent} renderItem={({item})=><PosterCard media={item} width={posterWidth} rationale={reasonLabel(shelf.itemReasons?.[item.id])} onPress={()=>onOpen(item)} onLongPress={()=>sendFeedback(item)}/>}/></View>;
});

function FilterSheet({visible,initial,onApply,onClose}:{visible:boolean;initial:DiscoverFilters;onApply:(filters:DiscoverFilters)=>void;onClose:()=>void}){
 const [draft,setDraft]=useState(initial);
 useEffect(()=>{if(visible)setDraft(initial);},[visible,initial]);
 const patch=(value:Partial<DiscoverFilters>)=>setDraft(current=>({...current,...value}));
 const toggleGenre=(id:number)=>patch({genres:draft.genres.includes(id)?draft.genres.filter(value=>value!==id):[...draft.genres,id].slice(0,6)});
 return <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
  <View style={styles.modalBackdrop}><Pressable accessibilityRole="button" accessibilityLabel="Close filters" style={StyleSheet.absoluteFill} onPress={onClose}/><View style={styles.sheet}>
   <View style={styles.sheetHead}><Text style={styles.sectionTitle}>Smart filters</Text><Pressable accessibilityRole="button" onPress={onClose} style={styles.smallButton}><Text style={styles.buttonText}>Close</Text></Pressable></View>
   <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.sheetBody}>
    <Text style={styles.filterLabel}>Type</Text><View style={styles.chipWrap}>{([["all","All"],["movie","Movies"],["tv","Series"],["anime","Anime"]] as const).map(([id,label])=><Pressable key={id} accessibilityRole="button" accessibilityState={{selected:draft.type===id}} onPress={()=>patch({type:id})} style={[styles.chip,draft.type===id&&styles.chipActive]}><Text style={[styles.chipText,draft.type===id&&styles.chipTextActive]}>{label}</Text></Pressable>)}</View>
    <Text style={styles.filterLabel}>Genres</Text><View style={styles.chipWrap}>{genreOptions.map(genre=><Pressable key={genre.id} accessibilityRole="button" accessibilityState={{selected:draft.genres.includes(genre.id)}} onPress={()=>toggleGenre(genre.id)} style={[styles.chip,draft.genres.includes(genre.id)&&styles.chipActive]}><Text style={[styles.chipText,draft.genres.includes(genre.id)&&styles.chipTextActive]}>{genre.label}</Text></Pressable>)}</View>
    <Text style={styles.filterLabel}>Original language</Text><View style={styles.chipWrap}>{languageOptions.map(language=><Pressable key={language.code} accessibilityRole="button" accessibilityState={{selected:draft.originalLanguage===language.code}} onPress={()=>patch({originalLanguage:language.code})} style={[styles.chip,draft.originalLanguage===language.code&&styles.chipActive]}><Text style={[styles.chipText,draft.originalLanguage===language.code&&styles.chipTextActive]}>{language.label}</Text></Pressable>)}</View>
    <Text style={styles.filterLabel}>Decade</Text><View style={styles.chipWrap}>{decadeOptions.map(decade=><Pressable key={decade} accessibilityRole="button" accessibilityState={{selected:draft.decade===decade}} onPress={()=>patch({decade})} style={[styles.chip,draft.decade===decade&&styles.chipActive]}><Text style={[styles.chipText,draft.decade===decade&&styles.chipTextActive]}>{decade?decade+"s":"Any"}</Text></Pressable>)}</View>
    <Text style={styles.filterLabel}>Runtime and rating</Text><View style={styles.chipWrap}>
     {[{label:"Any runtime",min:0,max:0},{label:"Under 90 min",min:0,max:90},{label:"90–120 min",min:90,max:120},{label:"Over 120 min",min:120,max:2000}].map(option=>{const active=draft.runtimeMin===option.min&&draft.runtimeMax===option.max;return <Pressable key={option.label} accessibilityRole="button" accessibilityState={{selected:active}} onPress={()=>patch({runtimeMin:option.min,runtimeMax:option.max})} style={[styles.chip,active&&styles.chipActive]}><Text style={[styles.chipText,active&&styles.chipTextActive]}>{option.label}</Text></Pressable>;})}
     {[0,6,7,8].map(value=><Pressable key={value} accessibilityRole="button" accessibilityState={{selected:draft.ratingMin===value}} onPress={()=>patch({ratingMin:value})} style={[styles.chip,draft.ratingMin===value&&styles.chipActive]}><Text style={[styles.chipText,draft.ratingMin===value&&styles.chipTextActive]}>{value?"Rating "+value+"+":"Any rating"}</Text></Pressable>)}
    </View>
    <Text style={styles.filterLabel}>Sort by</Text><View style={styles.chipWrap}>{([["popularity.desc","Most popular"],["vote_average.desc","Highest rated"],["primary_release_date.desc","Newest"]] as const).map(([id,label])=><Pressable key={id} accessibilityRole="button" accessibilityState={{selected:draft.sort===id}} onPress={()=>patch({sort:id})} style={[styles.chip,draft.sort===id&&styles.chipActive]}><Text style={[styles.chipText,draft.sort===id&&styles.chipTextActive]}>{label}</Text></Pressable>)}</View>
    <Text style={styles.filterLabel}>Release status</Text><View style={styles.chipWrap}><Pressable accessibilityRole="button" accessibilityState={{selected:draft.status===null}} onPress={()=>patch({status:null})} style={[styles.chip,draft.status===null&&styles.chipActive]}><Text style={[styles.chipText,draft.status===null&&styles.chipTextActive]}>Any status</Text></Pressable>{statusOptions.map(option=><Pressable key={option.code} accessibilityRole="button" accessibilityState={{selected:draft.status===option.code}} onPress={()=>patch({status:option.code})} style={[styles.chip,draft.status===option.code&&styles.chipActive]}><Text style={[styles.chipText,draft.status===option.code&&styles.chipTextActive]}>{option.label}</Text></Pressable>)}</View>
    <Text style={styles.filterLabel}>Region / origin</Text><View style={styles.chipWrap}>{countryOptions.map(option=><Pressable key={option.code} accessibilityRole="button" accessibilityState={{selected:draft.originCountry===option.code}} onPress={()=>patch({originCountry:option.code})} style={[styles.chip,draft.originCountry===option.code&&styles.chipActive]}><Text style={[styles.chipText,draft.originCountry===option.code&&styles.chipTextActive]}>{option.label}</Text></Pressable>)}</View>
    <Text style={styles.filterLabel}>Toggles</Text><View style={styles.chipWrap}>
     {([["animation","Animation"],["documentary","Documentary"],["family","Family-friendly"],["watchlistOnly","Watchlist only"],["excludeWatched","Exclude watched"]] as const).map(([key,label])=><Pressable key={key} accessibilityRole="button" accessibilityState={{selected:draft[key]}} onPress={()=>patch({[key]:!draft[key]})} style={[styles.chip,draft[key]&&styles.chipActive]}><Text style={[styles.chipText,draft[key]&&styles.chipTextActive]}>{label}</Text></Pressable>)}
     {(["any","watched","unwatched"] as const).map(value=><Pressable key={value} accessibilityRole="button" accessibilityState={{selected:draft.watched===value}} onPress={()=>patch({watched:value})} style={[styles.chip,draft.watched===value&&styles.chipActive]}><Text style={[styles.chipText,draft.watched===value&&styles.chipTextActive]}>{value==="any"?"Any watched status":value==="watched"?"Watched":"Unwatched"}</Text></Pressable>)}
    </View>
    <View style={styles.sheetActions}><Pressable accessibilityRole="button" onPress={()=>setDraft(defaultDiscoverFilters)} style={styles.secondaryButton}><Text style={styles.buttonText}>Reset</Text></Pressable><Pressable accessibilityRole="button" onPress={()=>{onApply(draft);onClose();}} style={styles.primaryButton}><Text style={styles.buttonText}>Apply filters</Text></Pressable></View>
   </ScrollView>
  </View></View>
 </Modal>;
}

function mergePages(pages:{Items:Media[];More:boolean}[]):{items:Media[];more:boolean}{
 const seen=new Set<string>();const items:Media[]=[];
 for(const page of pages){if(!page||!Array.isArray(page.Items))throw new Error("Invalid discovery response.");}
 const longest=Math.max(0,...pages.map(page=>page.Items.length));
 for(let index=0;index<longest;index++){for(const page of pages){const item=page.Items[index];if(!item||seen.has(item.id))continue;seen.add(item.id);items.push(item);}}
 return {items,more:pages.some(page=>page.More)};
}

export function DiscoverScreen({client,profile,onOpen}:{client:Client;profile:Profile;onOpen:OpenMedia}){
 const {width}=useWindowDimensions();
 const [definitions,setDefinitions]=useState<{collections:DiscoveryDefinition[];moods:DiscoveryDefinition[]}>({collections:fallbackCollections,moods:fallbackMoods});
 const [filters,setFilters]=useState<DiscoverFilters>(defaultDiscoverFilters);
 const [activeMood,setActiveMood]=useState<string|undefined>();
 const [activeCollection,setActiveCollection]=useState<string|undefined>();
 const [sheetOpen,setSheetOpen]=useState(false);
 const [items,setItems]=useState<Media[]>([]),[page,setPage]=useState(0),[more,setMore]=useState(false),[loading,setLoading]=useState(true),[loadingMore,setLoadingMore]=useState(false),[error,setError]=useState(""),[retry,setRetry]=useState(0);
 const [hero,setHero]=useState<Media|null>(null);
 const [watched,setWatched]=useState<Set<string>>(new Set()),[saved,setSaved]=useState<Set<string>>(new Set());
 const generation=useRef(0),controller=useRef<AbortController|null>(null),itemsRef=useRef<Media[]>([]);itemsRef.current=items;
 useEffect(()=>{const ctrl=new AbortController();let live=true;client.discoverCollections(profile.id,{locale:"en"},ctrl.signal).then(response=>{if(live&&!ctrl.signal.aborted)setDefinitions(localDefinitions(response));}).catch(()=>{});return()=>{live=false;ctrl.abort();};},[client,profile.id]);
 useEffect(()=>{const ctrl=new AbortController();let live=true;client.discovery(profile.id,{kind:"movie",feed:"trending_day",page:1,language:"en"},ctrl.signal).then(result=>{if(live&&!ctrl.signal.aborted&&result.Items[0])setHero(result.Items[0]);}).catch(()=>{});return()=>{live=false;ctrl.abort();};},[client,profile.id]);
 useEffect(()=>{let live=true;Promise.all([client.entries(profile.id,"history").catch(()=>[]),client.entries(profile.id,"watchlist").catch(()=>[])]).then(([history,watchlist])=>{if(!live)return;const watchedSet=new Set<string>();for(const entry of history){if(entry.kind!=="progress")continue;const id=mediaIdentity(entry.item);if(id)watchedSet.add(id.parent);}const savedSet=new Set<string>();for(const entry of watchlist)if(entry.kind==="watchlist"){const id=mediaIdentity(entry.item);savedSet.add(id? id.parent: entry.item);}setWatched(watchedSet);setSaved(savedSet);});return()=>{live=false;};},[client,profile.id]);
 const activeDefinition=activeMood?definitions.moods.find(mood=>mood.id===activeMood):activeCollection?definitions.collections.find(collection=>collection.id===activeCollection):undefined;
 const queries=useMemo<Browse[]>(()=>activeDefinition?definitionQueries(activeDefinition,"en",1):buildDiscoverQueries(filters,"en",1),[activeDefinition,filters]);
 const queryKey=useMemo(()=>JSON.stringify([profile.id,activeDefinition?.id??JSON.stringify(filters)]),[profile.id,activeDefinition?.id,filters]);
 useEffect(()=>{
  controller.current?.abort();
  const ctrl=new AbortController();controller.current=ctrl;const gen=++generation.current;
  setItems([]);setPage(0);setMore(false);setLoading(true);setError("");
  const timer=setTimeout(()=>{
   const first=activeDefinition?definitionQueries(activeDefinition,"en",1):buildDiscoverQueries(filters,"en",1);
   Promise.all(first.map(query=>client.discovery(profile.id,query,ctrl.signal))).then(pages=>{
    if(ctrl.signal.aborted||gen!==generation.current)return;
    const merged=mergePages(pages);itemsRef.current=merged.items;setItems(merged.items);setPage(1);setMore(merged.more&&1<500);setLoading(false);
   }).catch(e=>{if(!ctrl.signal.aborted&&gen===generation.current){setError(labelError(e));setLoading(false);}});
  },activeDefinition?0:220);
  return()=>{clearTimeout(timer);ctrl.abort();};
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[client,profile.id,queryKey,retry]);
 const loadMore=useCallback(async()=>{
  if(loading||loadingMore||!more||page<1||page>=500)return;
  const ctrl=new AbortController();controller.current?.abort();controller.current=ctrl;const gen=generation.current;
  setLoadingMore(true);
  try{
   const nextPage=page+1;
   const nextQueries=activeDefinition?definitionQueries(activeDefinition,"en",nextPage):buildDiscoverQueries(filters,"en",nextPage);
   const pages=await Promise.all(nextQueries.map(query=>client.discovery(profile.id,query,ctrl.signal)));
   if(ctrl.signal.aborted||gen!==generation.current)return;
   const merged=mergePages(pages);
   const seen=new Set(itemsRef.current.map(item=>item.id));const appended=[...itemsRef.current];for(const item of merged.items)if(!seen.has(item.id)){seen.add(item.id);appended.push(item);}
   itemsRef.current=appended;setItems(appended);setPage(nextPage);setMore(merged.more&&nextPage<500);
  }catch(e){if(!ctrl.signal.aborted&&gen===generation.current)setError(labelError(e));}
  finally{if(gen===generation.current)setLoadingMore(false);}
 },[activeDefinition,filters,loading,loadingMore,more,page,client,profile.id]);
 const clientFiltered=useMemo(()=>items.filter(item=>{
  if(filters.watchlistOnly&&!saved.has(item.id))return false;
  if(filters.excludeWatched&&watched.has(item.id))return false;
  if(filters.watched==="watched"&&!watched.has(item.id))return false;
  if(filters.watched==="unwatched"&&watched.has(item.id))return false;
  return true;
 }),[items,filters.watchlistOnly,filters.excludeWatched,filters.watched,saved,watched]);
 const activeCount=countActiveFilters(filters);
 const cardWidth=width>=900?Math.floor((width-48-36)/4):width>=620?Math.floor((width-40-24)/3):Math.floor((width-40-12)/2);
 const header=(
  <View style={styles.discoverHeader}>
   <Text style={styles.pageTitle}>Discover</Text><Text style={styles.muted}>Explore collections, moods, people and real catalogue filters.</Text>
   {hero?<View style={{marginTop:14}}><HeroCard media={hero} onOpen={()=>onOpen(hero)} onPlay={()=>onOpen(hero)}/></View>:null}
   <View style={styles.sectionHeadRow}><Text style={styles.sectionTitle}>Explore by mood</Text><Text style={styles.small}>Deterministic filters</Text></View>
   <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.cardRail}>{definitions.moods.map((mood,index)=><Pressable key={mood.id} accessibilityRole="button" accessibilityState={{selected:activeMood===mood.id}} onPress={()=>{setActiveCollection(undefined);setActiveMood(activeMood===mood.id?undefined:mood.id);setFilters(defaultDiscoverFilters);}} style={[styles.moodCard,{backgroundColor:tone[index%tone.length]},activeMood===mood.id&&styles.moodActive]}><Text style={styles.moodTitle}>{definitionTitle(mood)}</Text></Pressable>)}</ScrollView>
   <View style={styles.sectionHeadRow}><Text style={styles.sectionTitle}>Editorial collections</Text></View>
   <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.cardRail}>{definitions.collections.map((collection,index)=><Pressable key={collection.id} accessibilityRole="button" accessibilityState={{selected:activeCollection===collection.id}} onPress={()=>{setActiveMood(undefined);setActiveCollection(activeCollection===collection.id?undefined:collection.id);setFilters(defaultDiscoverFilters);}} style={[styles.collectionCard,{backgroundColor:tone[(index+2)%tone.length]},activeCollection===collection.id&&styles.moodActive]}><Text style={styles.collectionTitle}>{definitionTitle(collection)}</Text></Pressable>)}</ScrollView>
   <View style={styles.filterBar}><Pressable accessibilityRole="button" accessibilityLabel="Open smart filters" onPress={()=>setSheetOpen(true)} style={styles.filterButton}><Text style={styles.buttonText}>Smart filters{activeCount? " · "+activeCount:""}</Text></Pressable>{(activeDefinition||activeCount>0)?<Pressable accessibilityRole="button" onPress={()=>{setActiveMood(undefined);setActiveCollection(undefined);setFilters(defaultDiscoverFilters);}} style={styles.secondaryButton}><Text style={styles.buttonText}>Reset</Text></Pressable>:null}</View>
   <View style={styles.sectionHeadRow}><Text numberOfLines={1} style={styles.sectionTitle}>{activeDefinition?definitionTitle(activeDefinition):"Explore results"}</Text>{clientFiltered.length>0?<Text style={styles.small}>{clientFiltered.length} titles</Text>:null}</View>
  </View>
 );
 const empty=loading?<View style={styles.centerPad}><ActivityIndicator color={c.soft}/><Text style={styles.muted}>Finding titles…</Text></View>:error?<View style={styles.centerPad}><Text accessibilityRole="alert" style={styles.error}>{error}</Text><Pressable accessibilityRole="button" onPress={()=>setRetry(n=>n+1)} style={styles.primaryButton}><Text style={styles.buttonText}>Retry</Text></Pressable></View>:<View style={styles.centerPad}><Text style={styles.sectionTitle}>No titles match these filters.</Text><Pressable accessibilityRole="button" onPress={()=>{setFilters(defaultDiscoverFilters);setActiveMood(undefined);setActiveCollection(undefined);}} style={styles.primaryButton}><Text style={styles.buttonText}>Reset filters</Text></Pressable></View>;
 return <View style={styles.screen}>
  <FlatList data={clientFiltered} key={`grid-${cardWidth}`} numColumns={Math.max(1,Math.floor((width-30)/cardWidth))} keyExtractor={item=>item.id} columnWrapperStyle={{gap:12}}
   contentContainerStyle={styles.discoverList} showsVerticalScrollIndicator={false} initialNumToRender={8} maxToRenderPerBatch={8} windowSize={5} removeClippedSubviews={Platform.OS==="android"}
   onEndReachedThreshold={0.7} onEndReached={()=>void loadMore()}
   ListHeaderComponent={header} ListEmptyComponent={empty}
   ListFooterComponent={loadingMore?<View style={styles.centerPad}><ActivityIndicator color={c.soft}/><Text style={styles.muted}>Loading more…</Text></View>:undefined}
   renderItem={({item})=><PosterCard media={item} width={cardWidth} onPress={()=>onOpen(item)} onLongPress={()=>Alert.alert(item.Name,"Recommendation options",[{text:"Cancel",style:"cancel"},{text:"Not interested",onPress:()=>{void client.feedback(profile.id,{item:item.id,signal:"not_interested"}).catch(()=>{});setItems(current=>current.filter(row=>row.id!==item.id));}}])}/>}
  />
  <FilterSheet visible={sheetOpen} initial={filters} onApply={(next)=>{setActiveMood(undefined);setActiveCollection(undefined);setFilters(next);}} onClose={()=>setSheetOpen(false)}/>
 </View>;
}

function SearchCard({media,onOpen,width}:{media:Media;onOpen:()=>void;width:number}){
 const uri=art(media.Poster);
 const kind=media.id.startsWith("tmdb:tv:")?(media.Anime?"Anime Series":"Series"):(media.Anime?"Anime Film":"Film");
 return <Pressable accessibilityRole="button" accessibilityLabel={"Open "+media.Name} onPress={onOpen} style={({pressed})=>[{width,gap:5,marginBottom:14},pressed&&styles.pressed]}>
  <View style={[styles.posterArt,{height:width*1.5}]}>{uri?<Image source={{uri}} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={0}/>:<Text style={styles.muted}>No artwork</Text>}</View>
  <Text numberOfLines={2} style={styles.cardTitle}>{media.Name}</Text>
  <Text numberOfLines={1} style={styles.small}>{[media.Date?.slice(0,4),kind,media.Rating!=null?"★ "+media.Rating.toFixed(1):null].filter(Boolean).join(" · ")}</Text>
 </Pressable>;
}

export function SearchScreen({client,profile,onOpen}:{client:Client;profile:Profile;onOpen:OpenMedia}){
 const {width}=useWindowDimensions();
 const [input,setInput]=useState(""),[query,setQuery]=useState(""),[type,setType]=useState<"all"|"movie"|"tv"|"anime"|"people">("all");
 const [results,setResults]=useState<Media[]>([]),[people,setPeople]=useState<PersonSearchResult[]>([]),[loading,setLoading]=useState(false),[loadingMore,setLoadingMore]=useState(false),[error,setError]=useState(""),[retry,setRetry]=useState(0),[hasMore,setHasMore]=useState(false),[page,setPage]=useState(1);
 const [expanded,setExpanded]=useState<Set<string>>(new Set());
 const [backdrop,setBackdrop]=useState("");
 const generation=useRef(0);
 useEffect(()=>{const timer=setTimeout(()=>setQuery(input.trim()),220);return()=>clearTimeout(timer);},[input]);
 useEffect(()=>{
  if(!query){setResults([]);setPeople([]);setLoading(false);setError("");setHasMore(false);setExpanded(new Set());setBackdrop("");return;}
  const ctrl=new AbortController();const gen=++generation.current;setLoading(true);setError("");setResults([]);setPeople([]);setPage(1);setHasMore(false);setExpanded(new Set());
  const kinds:Array<"movie"|"tv">=type==="people"?[]:["movie","tv"];
  const mediaPromise=Promise.all(kinds.map(kind=>client.discovery(profile.id,{kind,feed:"search",query,page:1,language:"en"},ctrl.signal)));
  const peoplePromise=type==="all"||type==="people"?client.publicPersonSearch(query,"en",1,ctrl.signal).catch(()=>[]):Promise.resolve([]);
  Promise.all([mediaPromise,peoplePromise]).then(([pages,personList])=>{
   if(ctrl.signal.aborted||gen!==generation.current)return;
   const seen=new Set<string>();const merged:Media[]=[];
   for(const result of pages){if(!result||!Array.isArray(result.Items))throw new Error("Invalid search response.");}
   const longest=Math.max(0,...pages.map(result=>result.Items.length));
   for(let index=0;index<longest;index++){for(const result of pages){const item=result.Items[index];if(!item||seen.has(item.id))continue;seen.add(item.id);merged.push(item);}}
   setResults(merged);setPeople(Array.isArray(personList)?personList:[]);
   setHasMore(pages.some(result=>result.More||result.Items.length>=20));
   setLoading(false);
  }).catch(()=>{if(!ctrl.signal.aborted&&gen===generation.current){setError("Search is unavailable right now.");setLoading(false);}});
  return()=>ctrl.abort();
 },[client,profile.id,query,type,retry]);
 const loadMore=useCallback(async()=>{
  if(!query||loading||loadingMore||!hasMore||page>=5)return;
  const ctrl=new AbortController();const gen=generation.current;setLoadingMore(true);
  try{
   const nextPage=page+1;const pages=await Promise.all(["movie","tv"].map(kind=>client.discovery(profile.id,{kind:kind as "movie"|"tv",feed:"search",query,page:nextPage,language:"en"},ctrl.signal)));
   if(gen!==generation.current)return;
   const seen=new Set(results.map(item=>item.id));const next=[...results];
   for(const pageResult of pages){for(const item of pageResult.Items)if(!seen.has(item.id)){seen.add(item.id);next.push(item);}}
   setResults(next);setPage(nextPage);setHasMore(pages.some(result=>result.More||result.Items.length>=20));
  }catch{/* keep current results */}
  finally{setLoadingMore(false);}
 },[client,profile.id,query,loading,loadingMore,hasMore,page,results]);
 const allSections=useMemo(()=>{
  const sections:GroupedSection[]=[...groupSearchResults(results,query)];
  const peopleSection=groupSearchPeople(people,query);if(peopleSection)sections.push(peopleSection);
  sections.sort((a,b)=>b.score-a.score||a.title.localeCompare(b.title));return sections;
 },[results,people,query]);
 const visibleSections=useMemo(()=>visibleSearchSections(allSections,type==="movie"?"movies":type),[allSections,type]);
 useEffect(()=>{const strongest=allSections[0];if(!query||!strongest||strongest.id==="people"){if(!query)setBackdrop("");return;}const first=strongest.items[0]?.item as Media|undefined;const url=first?art(first.Backdrop,"w780"):undefined;if(url)setBackdrop(current=>current===url?current:url);},[allSections,query]);
 const cardWidth=width>=900?Math.floor((width-48-36)/4):width>=620?Math.floor((width-40-24)/3):Math.floor((width-40-12)/2);
 const previewLimit=type==="all"?6:1000;
 const renderSection=useCallback(({item:section}:{item:GroupedSection})=>{
  const isExpanded=expanded.has(section.id);const shown=isExpanded?section.items:section.items.slice(0,previewLimit);
  const canSeeAll=section.items.length>shown.length||(hasMore&&!isExpanded);
  return <View style={styles.searchSection}>
   <View style={styles.sectionHeadRow}><View style={styles.row}><Text style={styles.sectionTitle}>{section.title}</Text><Text style={styles.small}>{section.items.length}</Text></View>{canSeeAll?<Pressable accessibilityRole="button" accessibilityLabel={"See all "+section.title} onPress={()=>{setExpanded(current=>new Set(current).add(section.id));if(hasMore&&!loadingMore)void loadMore();}} style={styles.smallButton}><Text style={styles.link}>See all {section.title}</Text></Pressable>:null}</View>
   {section.id==="people"?<View style={styles.peopleGrid}>{(shown as unknown as {item:PersonSearchResult}[]).map(({item:person})=><Pressable key={person.id} accessibilityRole="button" accessibilityLabel={person.name} onPress={()=>Alert.alert(person.name,[person.department,person.knownFor?.slice(0,3).join(", ")].filter(Boolean).join("\n")||"Person")} style={styles.personCard}><View style={styles.personAvatar}>{art(person.profile)?<Image source={{uri:art(person.profile)!}} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={0}/>:<Text style={styles.chipTextActive}>{person.name.slice(0,1)}</Text>}</View><Text numberOfLines={2} style={styles.cardTitle}>{person.name}</Text><Text numberOfLines={1} style={styles.small}>{person.department||"Person"}</Text></Pressable>)}</View>:<View style={styles.gridWrap}>{(shown as unknown as {item:Media}[]).map(({item:media})=><SearchCard key={media.id} media={media} width={cardWidth} onOpen={()=>onOpen(media)}/>)}</View>}
  </View>;
 },[cardWidth,expanded,hasMore,loadingMore,loadMore,onOpen,previewLimit,type]);
 return <View style={styles.searchRoot}>
  {!!backdrop?<Image source={{uri:backdrop}} blurRadius={38} style={styles.searchBackdrop} resizeMode="cover" fadeDuration={350}/>:null}
  <View style={styles.searchVeil}/>
  <View style={styles.searchTop}>
   <Text style={styles.pageTitle}>Search</Text>
   <View style={styles.searchBox}><Image source={require("../assets/nav/search.png")} style={styles.searchIcon}/><TextInput accessibilityLabel="Search movies, series and people" placeholder="Search movies, series, anime and people" placeholderTextColor={c.muted} autoCorrect={false} autoCapitalize="none" returnKeyType="search" value={input} onChangeText={setInput} style={styles.searchInput}/>{!!input?<Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={()=>{setInput("");setQuery("");}} style={styles.clearButton}><Text style={styles.clearText}>×</Text></Pressable>:null}</View>
   <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.searchTabs}>{(["all","movie","tv","anime","people"] as const).map(item=><Pressable key={item} accessibilityRole="button" accessibilityState={{selected:type===item}} onPress={()=>{setType(item);setExpanded(new Set());}} style={[styles.chip,type===item&&styles.chipActive]}><Text style={[styles.chipText,type===item&&styles.chipTextActive]}>{item==="all"?"All":item==="movie"?"Movies":item==="tv"?"Series":item==="anime"?"Anime":"People"}</Text></Pressable>)}</ScrollView>
  </View>
  <FlatList data={visibleSections} keyExtractor={section=>section.id} renderItem={renderSection} contentContainerStyle={styles.searchList} showsVerticalScrollIndicator={false}
   initialNumToRender={4} maxToRenderPerBatch={4} windowSize={5}
   ListEmptyComponent={loading?<View style={styles.centerPad}><ActivityIndicator color={c.soft}/><Text style={styles.muted}>Searching…</Text></View>:error?<View style={styles.centerPad}><Text accessibilityRole="alert" style={styles.error}>{error}</Text><Pressable accessibilityRole="button" onPress={()=>setRetry(n=>n+1)} style={styles.primaryButton}><Text style={styles.buttonText}>Retry</Text></Pressable></View>:query?<View style={styles.centerPad}><Text style={styles.sectionTitle}>No results for “{query}”</Text><Text style={styles.muted}>Try another spelling or category.</Text></View>:<View style={styles.centerPad}><Text style={styles.sectionTitle}>Search movies, series, anime and people</Text><Text style={styles.muted}>Type a title or a person's name to search live metadata.</Text></View>}
   ListFooterComponent={loadingMore?<View style={styles.centerPad}><ActivityIndicator color={c.soft}/><Text style={styles.muted}>Loading more…</Text></View>:undefined}
  />
 </View>;
}

const styles=StyleSheet.create({
 screen:{flex:1,backgroundColor:c.bg},homeList:{paddingBottom:30},homeHeader:{paddingHorizontal:18,paddingTop:8,gap:12},body:{padding:20,gap:14},center:{flex:1,alignItems:"center",justifyContent:"center",gap:12,padding:24},centerPad:{padding:28,gap:12,alignItems:"center"},footerSpace:{height:26},
 row:{flexDirection:"row",alignItems:"center",gap:8},pressed:{opacity:.78},cardTitle:{fontSize:14,fontWeight:"700",color:c.ink,lineHeight:19},small:{fontSize:12,color:c.muted},muted:{fontSize:13,lineHeight:19,color:c.muted},error:{fontSize:14,lineHeight:20,color:c.error,textAlign:"center"},reasonText:{fontSize:11,color:c.soft,fontWeight:"700"},
 pageTitle:{fontSize:30,fontWeight:"900",color:c.ink,letterSpacing:-.7},sectionTitle:{fontSize:20,fontWeight:"800",color:c.ink,letterSpacing:-.3},eyebrow:{fontSize:11,fontWeight:"800",letterSpacing:1.6,color:c.soft},
 posterArt:{borderRadius:13,backgroundColor:c.raised,overflow:"hidden",alignItems:"center",justifyContent:"center"},
 heroCard:{borderRadius:22,overflow:"hidden",backgroundColor:c.surface,justifyContent:"flex-end"},heroVeil:{position:"absolute",top:0,bottom:0,left:0,right:0,backgroundColor:"#05050be0"},heroContent:{padding:18,gap:7},heroLogo:{width:"78%",height:64},heroTitle:{fontSize:32,fontWeight:"900",letterSpacing:-.8,color:c.ink},heroMeta:{fontSize:13,color:"#d8d4e8",fontWeight:"600"},heroOverview:{fontSize:14,lineHeight:20,color:"#dedbe8"},heroActions:{flexDirection:"row",gap:10,marginTop:4,flexWrap:"wrap"},primaryButton:{minHeight:46,borderRadius:13,paddingHorizontal:16,backgroundColor:c.brand,alignItems:"center",justifyContent:"center",flexDirection:"row",gap:8},ghostButton:{minHeight:46,borderRadius:13,paddingHorizontal:16,backgroundColor:"#ffffff12",borderWidth:1,borderColor:c.line,alignItems:"center",justifyContent:"center"},secondaryButton:{minHeight:44,borderRadius:12,paddingHorizontal:14,backgroundColor:c.raised,borderWidth:1,borderColor:c.line,alignItems:"center",justifyContent:"center"},smallButton:{minHeight:36,borderRadius:10,paddingHorizontal:11,backgroundColor:c.raised,borderWidth:1,borderColor:c.line,alignItems:"center",justifyContent:"center"},buttonText:{color:c.ink,fontWeight:"800",fontSize:14},buttonIcon:{width:20,height:20,tintColor:c.ink},
 heroDots:{flexDirection:"row",justifyContent:"center",gap:6,paddingVertical:10},heroDot:{width:8,height:8,borderRadius:4,backgroundColor:"#ffffff40"},heroDotActive:{width:22,backgroundColor:c.soft},
 shelf:{gap:9,marginBottom:8},shelfTitle:{fontSize:21,fontWeight:"800",color:c.ink,paddingHorizontal:18},shelfReason:{fontSize:12,color:c.soft,paddingHorizontal:18},railContent:{paddingHorizontal:18,gap:12,paddingBottom:4},skeletonRow:{flexDirection:"row",gap:12,paddingHorizontal:18},skeletonCard:{width:132,height:230,borderRadius:14,backgroundColor:c.surface},
 continueCard:{width:248,gap:5},continueArt:{width:248,height:140,borderRadius:14,overflow:"hidden",backgroundColor:c.surface,alignItems:"center",justifyContent:"center"},progressTrack:{position:"absolute",left:10,right:10,bottom:8,height:4,borderRadius:4,backgroundColor:"#ffffff35",overflow:"hidden"},progressFill:{height:4,backgroundColor:c.soft},upcomingBadge:{position:"absolute",left:9,top:9,paddingHorizontal:9,paddingVertical:5,borderRadius:99,backgroundColor:"#090913e0"},upcomingBadgeText:{color:c.soft,fontSize:10,fontWeight:"800"},
 discoverList:{paddingHorizontal:15,paddingBottom:32},discoverHeader:{paddingHorizontal:3,paddingTop:8,gap:12},sectionHeadRow:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:10,marginTop:8},cardRail:{gap:10,paddingVertical:4},moodCard:{width:156,minHeight:92,borderRadius:16,padding:14,justifyContent:"flex-end",borderWidth:1,borderColor:"#ffffff1f"},moodActive:{borderColor:c.soft,shadowColor:c.brand,shadowOpacity:.5,shadowRadius:10},moodTitle:{color:c.ink,fontWeight:"800",fontSize:15},collectionCard:{width:190,minHeight:100,borderRadius:16,padding:14,justifyContent:"flex-end",borderWidth:1,borderColor:"#ffffff1f"},collectionTitle:{color:c.ink,fontWeight:"800",fontSize:15},filterBar:{flexDirection:"row",gap:10,marginTop:8},filterButton:{flex:1,minHeight:46,borderRadius:13,backgroundColor:"#8b5cf61f",borderWidth:1,borderColor:"#8b5cf655",alignItems:"center",justifyContent:"center"},
 modalBackdrop:{flex:1,backgroundColor:"#000000a8",justifyContent:"flex-end"},sheet:{maxHeight:"88%",backgroundColor:"#10111a",borderTopLeftRadius:22,borderTopRightRadius:22,borderWidth:1,borderColor:c.line},sheetHead:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",padding:18,borderBottomWidth:1,borderBottomColor:c.line},sheetBody:{padding:18,gap:12,paddingBottom:36},filterLabel:{color:c.soft,fontSize:12,fontWeight:"800",letterSpacing:1.2,marginTop:6},sheetActions:{flexDirection:"row",gap:10,marginTop:14},chipWrap:{flexDirection:"row",flexWrap:"wrap",gap:8},chip:{minHeight:38,borderRadius:99,paddingHorizontal:13,borderWidth:1,borderColor:c.line,backgroundColor:c.surface,alignItems:"center",justifyContent:"center"},chipActive:{backgroundColor:"#8b5cf62b",borderColor:c.soft},chipText:{fontSize:13,color:c.muted,fontWeight:"600"},chipTextActive:{color:c.ink,fontWeight:"800"},
 gridWrap:{flexDirection:"row",flexWrap:"wrap",gap:12},
 searchRoot:{flex:1,backgroundColor:c.bg},searchBackdrop:{position:"absolute",top:-40,left:-40,right:-40,bottom:-40,opacity:.28},searchVeil:{position:"absolute",top:0,bottom:0,left:0,right:0,backgroundColor:"#07070cd4"},searchTop:{paddingHorizontal:18,paddingTop:10,paddingBottom:6,gap:10},searchBox:{flexDirection:"row",alignItems:"center",gap:9,borderWidth:1,borderColor:"#ffffff30",backgroundColor:"#0b0b13e8",borderRadius:15,minHeight:50,paddingHorizontal:12},searchIcon:{width:21,height:21,tintColor:c.soft},searchInput:{flex:1,color:c.ink,fontSize:16,minHeight:48},clearButton:{width:40,height:40,alignItems:"center",justifyContent:"center"},clearText:{fontSize:24,color:c.muted},searchTabs:{gap:8,paddingVertical:2},searchList:{paddingHorizontal:18,paddingBottom:30},searchSection:{gap:9,marginTop:14},peopleGrid:{flexDirection:"row",flexWrap:"wrap",gap:12},personCard:{width:130,gap:5},personAvatar:{width:72,height:72,borderRadius:36,overflow:"hidden",backgroundColor:c.raised,alignItems:"center",justifyContent:"center"},link:{color:c.soft,fontWeight:"800",fontSize:13},
});
