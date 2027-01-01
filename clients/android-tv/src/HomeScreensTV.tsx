/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useCallback,useEffect,useMemo,useRef,useState} from "react";
import {AccessibilityInfo,ActivityIndicator,Alert,BackHandler,FlatList,Image,ScrollView,Text,View,StyleSheet} from "react-native";
import type {Client} from "./shared/api";
import {art,mediaIdentity,type Browse,type CollectionsResponse,type DiscoveryDefinition,type HomeResponse,type Media,type PersonSearchResult,type PlaybackTarget,type Profile,type Shelf,type ShelfDescriptor,type ShelfProgress} from "./shared/contracts";
import {buildDiscoverQueries,countActiveFilters,countryOptions,decadeOptions,defaultDiscoverFilters,definitionQueries,definitionTitle,dayDifference,fallbackCollections,fallbackMoods,genreOptions,groupSearchPeople,groupSearchResults,languageOptions,localDefinitions,reasonLabel,shelfTitle,statusOptions,visibleSearchSections,type DiscoverFilters,type GroupedSection} from "./shared/discovery";
import {FocusButton,Field,Heading,Loading,Message,color,s,useTVLayout,usePx} from "./TVUI";
import {adultPlayback} from "./tv-policy";

type OpenMedia=(media:Media)=>void;
type WatchMedia=(media:Media)=>void;
type WatchResume=(progress:ShelfProgress,media:Media)=>void;
const tvStyles=StyleSheet.create({
 body:{paddingVertical:12,gap:14},rail:{gap:10,paddingVertical:4,paddingRight:16},card:{padding:4,alignItems:"stretch",gap:4,backgroundColor:color.panel},poster:{width:"100%",aspectRatio:2/3,borderRadius:7,backgroundColor:color.panel2},cardTitle:{color:color.ink,fontSize:15,fontWeight:"700",lineHeight:19},muted:{color:color.muted,fontSize:13,lineHeight:18},small:{color:color.soft,fontSize:12,fontWeight:"700"},row:{flexDirection:"row",alignItems:"center",gap:10,flexWrap:"wrap"},headingRow:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:10},hero:{borderRadius:14,overflow:"hidden",backgroundColor:color.panel,justifyContent:"flex-end"},heroContent:{padding:18,gap:6},heroTitle:{color:color.ink,fontWeight:"900",fontSize:32,lineHeight:35},heroMeta:{color:color.muted,fontSize:14},heroOverview:{color:"#dedbe8",fontSize:14,lineHeight:20},continueCard:{padding:4,gap:4,backgroundColor:color.panel},continueArt:{width:"100%",aspectRatio:16/9,borderRadius:8,overflow:"hidden",backgroundColor:color.panel2},progress:{position:"absolute",left:6,right:6,bottom:6,height:4,borderRadius:3,backgroundColor:"#ffffff38",overflow:"hidden"},progressFill:{height:4,backgroundColor:color.soft},badge:{position:"absolute",left:6,top:6,paddingHorizontal:7,paddingVertical:3,borderRadius:99,backgroundColor:"#090913e0"},badgeText:{color:color.soft,fontSize:10,fontWeight:"800"},skeleton:{height:120,width:150,borderRadius:8,backgroundColor:color.panel2},modal:{flex:1,backgroundColor:color.bg,paddingHorizontal:24,paddingVertical:14,gap:10},chipRow:{flexDirection:"row",flexWrap:"wrap",gap:8},sectionLabel:{color:color.soft,fontSize:12,fontWeight:"800",letterSpacing:1.4,marginTop:8},backdrop:{position:"absolute",top:-30,left:-30,right:-30,bottom:-30,opacity:.26},veil:{position:"absolute",top:0,bottom:0,left:0,right:0,backgroundColor:"#07070ce0"},searchTop:{paddingHorizontal:24,paddingTop:10,paddingBottom:6,gap:8},searchBox:{flexDirection:"row",alignItems:"center",gap:8},searchSection:{gap:8,marginTop:12},peopleCard:{width:122,padding:5,gap:4,alignItems:"center",backgroundColor:color.panel},peopleArt:{width:84,height:84,borderRadius:42,overflow:"hidden",backgroundColor:color.panel2,alignItems:"center",justifyContent:"center"},notice:{padding:12,borderRadius:10,backgroundColor:color.panel,borderWidth:1,borderColor:color.line,gap:6},
});

function TVBackdrop({path}:{path?:string}){return path?<Image source={{uri:path}} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={250}/>:null;}

function TVHero({media,canWatch,onOpen,onWatch,index,count,onPrevious,onNext,onHold}:{media:Media;canWatch:boolean;onOpen:()=>void;onWatch:()=>void;index:number;count:number;onPrevious:()=>void;onNext:()=>void;onHold:(value:boolean)=>void;}){
 const l=useTVLayout(),px=usePx();
 const backdrop=art(media.Backdrop,"w780")??art(media.Poster,"w780");
 const logo=art(media.Logo,"w780");
 return <View style={[tvStyles.hero,{height:l.heroHeight}]}>
  <TVBackdrop path={backdrop}/>
  <View style={{position:"absolute",top:0,bottom:0,left:0,width:"68%",backgroundColor:"#0a0b12ee"}}/>
  <View style={[tvStyles.heroContent,{padding:px(18),maxWidth:"66%",alignItems:"flex-start"}]}>
   <Text style={{color:color.soft,fontSize:px(11),fontWeight:"800",letterSpacing:2}}>{media.id.startsWith("tmdb:tv:")?"SERIES":"FILM"}{media.Date?" · "+media.Date.slice(0,4):""} · MOVIRUNE</Text>
   {logo?<Image source={{uri:logo}} accessibilityLabel={media.Name} resizeMode="contain" style={{width:"74%",maxWidth:px(320),height:px(68)}}/>:<Text numberOfLines={2} style={[tvStyles.heroTitle,{fontSize:px(30),lineHeight:px(33)}]}>{media.Name}</Text>}
   <Text numberOfLines={1} style={[tvStyles.heroMeta,{fontSize:px(14)}]}>{[media.Rating!=null?"★ "+media.Rating.toFixed(1):null,media.Runtime?media.Runtime+" min":null,...(media.Genres??[]).slice(0,3)].filter(Boolean).join("  ·  ")}</Text>
   {!!media.Overview&&<Text numberOfLines={2} style={[tvStyles.heroOverview,{fontSize:px(14),lineHeight:px(19)}]}>{media.Overview}</Text>}
   <View style={[tvStyles.row,{marginTop:px(6)}]}>
    {canWatch&&<FocusButton label="Watch now" preferred onFocus={()=>onHold(true)} onBlur={()=>onHold(false)} onPress={onWatch} style={{backgroundColor:color.purple}}/>}
    <FocusButton label="More details" preferred={!canWatch} onFocus={()=>onHold(true)} onBlur={()=>onHold(false)} onPress={onOpen}/>
    {count>1&&<><FocusButton label="Previous featured title" onFocus={()=>onHold(true)} onBlur={()=>onHold(false)} onPress={onPrevious}/><FocusButton label="Next featured title" onFocus={()=>onHold(true)} onBlur={()=>onHold(false)} onPress={onNext}/><Text style={{color:color.muted,fontSize:px(12)}}>{index+1} / {count}</Text></>}
   </View>
  </View>
 </View>;
}

function TVPosterCard({media,width,onPress,preferred,onFocus,reason}:{media:Media;width:number;onPress:()=>void;preferred?:boolean;onFocus?:()=>void;reason?:string}){
 const l=useTVLayout(),px=usePx();
 const uri=art(media.Poster);
 return <FocusButton label={media.Name} onPress={onPress} preferred={preferred} onFocus={onFocus} style={[tvStyles.card,{width,padding:px(3),minHeight:0}]}>
  <View style={[tvStyles.poster,{height:width*1.5}]}>{uri?<Image source={{uri}} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={0}/>:<Text style={s.muted}>MOVIRUNE</Text>}</View>
  <Text numberOfLines={1} style={[tvStyles.cardTitle,{fontSize:px(14),lineHeight:px(18)}]}>{media.Name}</Text>
  <Text numberOfLines={1} style={[tvStyles.muted,{fontSize:px(11)}]}>{[media.Date?.slice(0,4),media.Anime?"Anime":media.id.startsWith("tmdb:tv:")?"Series":"Movie",media.Rating!=null?"★ "+media.Rating.toFixed(1):null].filter(Boolean).join(" · ")}</Text>
  {!!reason&&<Text numberOfLines={1} style={[tvStyles.small,{fontSize:px(10)}]}>{reason}</Text>}
 </FocusButton>;
}

function TVHomeShelf({client,profile,descriptor,onOpen,onResume,rememberedId,onRemember,canWatch}:{client:Client;profile:Profile;descriptor:ShelfDescriptor;onOpen:OpenMedia;onResume:WatchResume;rememberedId?:string;onRemember:(id:string)=>void;canWatch:boolean}){
 const l=useTVLayout(),px=usePx();
 const [shelf,setShelf]=useState<Shelf|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(""),[retry,setRetry]=useState(0);
 useEffect(()=>{const ctrl=new AbortController();let live=true;setLoading(true);setError("");client.homeShelf(profile.id,descriptor.id,{language:"en",locale:"en"},ctrl.signal).then(response=>{if(!live||ctrl.signal.aborted)return;if(!response?.shelf||!Array.isArray(response.shelf.items))throw new Error("Invalid shelf response.");setShelf(response.shelf);setLoading(false);}).catch(e=>{if(live&&!ctrl.signal.aborted){setError(e instanceof Error?e.message:"Shelf unavailable.");setLoading(false);}});return()=>{live=false;ctrl.abort();};},[client,profile.id,descriptor.id,retry]);
 if(loading&&!shelf)return <View style={{paddingHorizontal:l.gutter,gap:px(6)}}><Text style={{color:color.ink,fontSize:px(20),fontWeight:"800"}}>{shelfTitle(descriptor)}</Text><View style={{flexDirection:"row",gap:px(10)}}>{[0,1,2,3].map(i=><View key={i} style={tvStyles.skeleton}/>)}</View></View>;
 if(error&&!shelf)return <View style={{paddingHorizontal:l.gutter,gap:px(6)}}><Text style={{color:color.ink,fontSize:px(20),fontWeight:"800"}}>{shelfTitle(descriptor)}</Text><Message text={error}/><FocusButton label="Retry shelf" onPress={()=>setRetry(n=>n+1)} style={{alignSelf:"flex-start"}}/></View>;
 if(!shelf||!shelf.items.length)return null;
 const title=shelfTitle(shelf);
 const reason=reasonLabel(shelf.reason);
 if(shelf.type==="continue_watching"){
  const cardWidth=Math.max(px(230),Math.floor(l.inner/2.6));
  return <View style={{paddingHorizontal:l.gutter,gap:px(6)}}><Text style={{color:color.ink,fontSize:px(20),fontWeight:"800"}}>{title}</Text><FlatList horizontal data={shelf.items} keyExtractor={item=>item.id} showsHorizontalScrollIndicator={false} contentContainerStyle={[tvStyles.rail,{gap:l.gap}]} initialNumToRender={Math.min(shelf.items.length,l.cards+2)} maxToRenderPerBatch={l.cards+2} windowSize={5} removeClippedSubviews={false} getItemLayout={(_,i)=>({length:cardWidth+l.gap,offset:(cardWidth+l.gap)*i,index:i})} renderItem={({item})=>{const progress=shelf.progress?.[item.id];if(!progress)return <View style={{width:cardWidth}}/>;const fraction=progress.duration>0?Math.min(1,progress.position/progress.duration):0;const artUrl=art(item.Backdrop,"w780")??art(item.Poster,"w780");return <FocusButton label={"Resume "+item.Name+(((progress.season??0)>0)?" season "+progress.season+" episode "+progress.episode:"")} preferred={rememberedId===item.id} onFocus={()=>onRemember(item.id)} onPress={()=>onResume(progress,item)} style={[tvStyles.continueCard,{width:cardWidth,padding:px(3),minHeight:0}]}><View style={[tvStyles.continueArt,{height:cardWidth*9/16}]}>{artUrl?<Image source={{uri:artUrl}} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={0}/>:null}<View style={tvStyles.progress}><View style={[tvStyles.progressFill,{width:Math.round(fraction*100)+"%"}]}/></View></View><Text numberOfLines={1} style={{color:color.ink,fontSize:px(14),fontWeight:"700"}}>{item.Name}</Text><Text numberOfLines={1} style={{color:color.muted,fontSize:px(11)}}>{progress.season!=null&&progress.episode!=null?"S"+progress.season+" E"+progress.episode+" · ":""}{Math.max(0,Math.ceil((progress.duration-progress.position)/60))} min left</Text></FocusButton>;}}/></View>;
 }
 if(shelf.type==="upcoming_episodes"||shelf.type==="recent_episodes"){
  const cardWidth=Math.max(px(230),Math.floor(l.inner/2.6));const upcoming=shelf.type==="upcoming_episodes";
  return <View style={{paddingHorizontal:l.gutter,gap:px(6)}}><Text style={{color:color.ink,fontSize:px(20),fontWeight:"800"}}>{title}</Text><FlatList horizontal data={shelf.items} keyExtractor={item=>item.id} showsHorizontalScrollIndicator={false} contentContainerStyle={[tvStyles.rail,{gap:l.gap}]} initialNumToRender={Math.min(shelf.items.length,l.cards+2)} maxToRenderPerBatch={l.cards+2} windowSize={5} removeClippedSubviews={false} getItemLayout={(_,i)=>({length:cardWidth+l.gap,offset:(cardWidth+l.gap)*i,index:i})} renderItem={({item})=>{const episode=item.NextEpisode??item.LastEpisode;const days=dayDifference(episode?.Date);const artUrl=art(item.Backdrop,"w780")??art(item.Poster,"w780");return <FocusButton label={(upcoming?"Upcoming episode ":"Recently released episode ")+item.Name} preferred={rememberedId===item.id} onFocus={()=>onRemember(item.id)} onPress={()=>onOpen(item)} style={[tvStyles.continueCard,{width:cardWidth,padding:px(3),minHeight:0}]}><View style={[tvStyles.continueArt,{height:cardWidth*9/16}]}>{artUrl?<Image source={{uri:artUrl}} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={0}/>:null}{upcoming&&days!=null&&days>0?<View style={tvStyles.badge}><Text style={tvStyles.badgeText}>Not released yet</Text></View>:null}</View><Text numberOfLines={1} style={{color:color.ink,fontSize:px(14),fontWeight:"700"}}>{item.Name}</Text>{episode?<Text numberOfLines={1} style={{color:color.muted,fontSize:px(11)}}>S{episode.Season} E{episode.Number}{episode.Name?" · "+episode.Name:""}</Text>:null}<Text numberOfLines={1} style={{color:color.soft,fontSize:px(11),fontWeight:"700"}}>{days==null?"Release date unavailable":days>0?"Releases in "+days+" day(s)":"Released "+(episode?.Date??"")}</Text></FocusButton>;}}/></View>;
 }
 return <View style={{paddingHorizontal:l.gutter,gap:px(6)}}><View style={tvStyles.headingRow}><Text style={{color:color.ink,fontSize:px(20),fontWeight:"800"}}>{title}</Text>{!!reason&&<Text numberOfLines={1} style={{color:color.soft,fontSize:px(12),fontWeight:"700"}}>{reason}</Text>}</View><FlatList horizontal data={shelf.items} keyExtractor={item=>item.id} showsHorizontalScrollIndicator={false} contentContainerStyle={[tvStyles.rail,{gap:l.gap}]} initialNumToRender={Math.min(shelf.items.length,l.cards+2)} maxToRenderPerBatch={l.cards+2} windowSize={5} removeClippedSubviews={false} getItemLayout={(_,i)=>({length:l.posterWidth+l.gap,offset:(l.posterWidth+l.gap)*i,index:i})} renderItem={({item})=><TVPosterCard media={item} width={l.posterWidth} preferred={rememberedId===item.id} onFocus={()=>onRemember(item.id)} onPress={()=>onOpen(item)} reason={reasonLabel(shelf.itemReasons?.[item.id])}/>}/></View>;
}

export function TVHomeScreen({client,profile,onOpen,onWatch,onResume,rememberedId,onRemember}:{client:Client;profile:Profile;onOpen:OpenMedia;onWatch:WatchMedia;onResume:WatchResume;rememberedId?:string;onRemember:(id:string)=>void}){
 const l=useTVLayout();
 const [home,setHome]=useState<HomeResponse|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(""),[retry,setRetry]=useState(0);
 const [featuredIndex,setFeaturedIndex]=useState(0),[held,setHeld]=useState(false),[reduceMotion,setReduceMotion]=useState(false);
 const canWatch=adultPlayback(profile);
 useEffect(()=>{let alive=true;AccessibilityInfo.isReduceMotionEnabled?.().then(value=>{if(alive)setReduceMotion(Boolean(value));}).catch(()=>{});return()=>{alive=false;};},[]);
 useEffect(()=>{const ctrl=new AbortController();let live=true;setLoading(true);setError("");client.home(profile.id,{language:"en",locale:"en"},ctrl.signal).then(data=>{if(!live||ctrl.signal.aborted)return;if(!data||!Array.isArray(data.shelves)||!Array.isArray(data.featured))throw new Error("Invalid home response.");setHome(data);setFeaturedIndex(0);setLoading(false);}).catch(e=>{if(live&&!ctrl.signal.aborted){setError(e instanceof Error?e.message:"Home unavailable.");setLoading(false);}});return()=>{live=false;ctrl.abort();};},[client,profile.id,retry]);
 const featured=home?.featured?.length?home.featured:home?.hero?[home.hero]:[];
 useEffect(()=>{if(featured.length<2||held||reduceMotion)return;const timer=setTimeout(()=>setFeaturedIndex(index=>(index+1)%featured.length),12000);return()=>clearTimeout(timer);},[featured.length,featuredIndex,held,reduceMotion]);
 const renderShelf=useCallback(({item}:{item:ShelfDescriptor})=><TVHomeShelf client={client} profile={profile} descriptor={item} onOpen={onOpen} onResume={onResume} rememberedId={rememberedId} onRemember={onRemember} canWatch={canWatch}/>,[client,profile,onOpen,onResume,rememberedId,onRemember,canWatch]);
 if(loading&&!home)return <View style={{flex:1,alignItems:"center",justifyContent:"center",gap:12}}><Loading label="Building your personal cinema…"/></View>;
 if(error&&!home)return <View style={{flex:1,alignItems:"center",justifyContent:"center",gap:14,padding:30}}><Heading title="Home" sub="Personalized for this profile"/><Message text={error}/><FocusButton label="Retry home" preferred onPress={()=>setRetry(n=>n+1)} style={{backgroundColor:color.purple}}/></View>;
 if(!home)return null;
 const hero=featured.length?featured[featuredIndex%featured.length]:null;
 return <FlatList data={home.shelves} keyExtractor={item=>item.id} renderItem={renderShelf} initialNumToRender={2} maxToRenderPerBatch={2} windowSize={3} removeClippedSubviews={false} contentContainerStyle={{paddingVertical:10,gap:16}} showsVerticalScrollIndicator={false} ListHeaderComponent={hero?<View style={{paddingHorizontal:l.gutter}}><TVHero media={hero} canWatch={canWatch} index={featuredIndex%featured.length} count={featured.length} onHold={setHeld} onPrevious={()=>setFeaturedIndex(i=>(i-1+featured.length)%featured.length)} onNext={()=>setFeaturedIndex(i=>(i+1)%featured.length)} onOpen={()=>onOpen(hero)} onWatch={()=>{if(canWatch&&hero.id.startsWith("tmdb:movie:"))onWatch(hero);else onOpen(hero);}}/></View>:undefined}/>;
}

const tvDiscoverMemory=new Map<string,{filters:DiscoverFilters;moodId?:string;collectionId?:string}>();

function TVFilterPanel({initial,onApply,onClose}:{initial:DiscoverFilters;onApply:(filters:DiscoverFilters)=>void;onClose:()=>void}){
 const l=useTVLayout(),px=usePx();
 const [draft,setDraft]=useState(initial);
 useEffect(()=>{const sub=BackHandler.addEventListener("hardwareBackPress",()=>{onClose();return true;});return()=>sub.remove();},[onClose]);
 const patch=(value:Partial<DiscoverFilters>)=>setDraft(current=>({...current,...value}));
 const Chip=({label,active,onPress}:{label:string;active:boolean;onPress:()=>void})=><FocusButton label={label} active={active} onPress={onPress} style={{minHeight:px(34),paddingVertical:px(4)}}><Text style={{color:active?color.ink:color.muted,fontWeight:"700",fontSize:px(13)}}>{label}{active?" ✓":""}</Text></FocusButton>;
 const toggleGenre=(id:number)=>patch({genres:draft.genres.includes(id)?draft.genres.filter(value=>value!==id):[...draft.genres,id].slice(0,6)});
 return <View style={tvStyles.modal}>
  <View style={tvStyles.row}><FocusButton label="Back to Discover" preferred onPress={onClose}/><FocusButton label="Reset filters" onPress={()=>setDraft(defaultDiscoverFilters)}/><FocusButton label="Apply filters" onPress={()=>{onApply(draft);onClose();}} style={{backgroundColor:color.purple}}/><Text style={{color:color.soft,fontSize:px(13),fontWeight:"700"}}>{countActiveFilters(draft)} active</Text></View>
  <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{paddingBottom:px(28),gap:px(6)}}>
   <Text style={tvStyles.sectionLabel}>TYPE</Text><View style={tvStyles.chipRow}>{([["all","All"],["movie","Movies"],["tv","Series"],["anime","Anime"]] as const).map(([id,label])=><Chip key={id} label={label} active={draft.type===id} onPress={()=>patch({type:id})}/>)}</View>
   <Text style={tvStyles.sectionLabel}>GENRES</Text><View style={tvStyles.chipRow}>{genreOptions.map(genre=><Chip key={genre.id} label={genre.label} active={draft.genres.includes(genre.id)} onPress={()=>toggleGenre(genre.id)}/>)}</View>
   <Text style={tvStyles.sectionLabel}>ORIGINAL LANGUAGE</Text><View style={tvStyles.chipRow}>{languageOptions.map(language=><Chip key={language.code} label={language.label} active={draft.originalLanguage===language.code} onPress={()=>patch({originalLanguage:language.code})}/>)}</View>
   <Text style={tvStyles.sectionLabel}>DECADE</Text><View style={tvStyles.chipRow}>{decadeOptions.map(decade=><Chip key={decade} label={decade?decade+"s":"Any decade"} active={draft.decade===decade} onPress={()=>patch({decade})}/>)}</View>
   <Text style={tvStyles.sectionLabel}>RUNTIME AND RATING</Text><View style={tvStyles.chipRow}>
    {[{label:"Any runtime",min:0,max:0},{label:"Under 90 min",min:0,max:90},{label:"90–120 min",min:90,max:120},{label:"Over 120 min",min:120,max:2000}].map(option=><Chip key={option.label} label={option.label} active={draft.runtimeMin===option.min&&draft.runtimeMax===option.max} onPress={()=>patch({runtimeMin:option.min,runtimeMax:option.max})}/>)}
    {[0,6,7,8].map(value=><Chip key={value} label={value?"Rating "+value+"+":"Any rating"} active={draft.ratingMin===value} onPress={()=>patch({ratingMin:value})}/>)}
   </View>
   <Text style={tvStyles.sectionLabel}>SORT BY</Text><View style={tvStyles.chipRow}>{([["popularity.desc","Most popular"],["vote_average.desc","Highest rated"],["primary_release_date.desc","Newest"]] as const).map(([id,label])=><Chip key={id} label={label} active={draft.sort===id} onPress={()=>patch({sort:id})}/>)}</View>
   <Text style={tvStyles.sectionLabel}>RELEASE STATUS</Text><View style={tvStyles.chipRow}><Chip label="Any status" active={draft.status===null} onPress={()=>patch({status:null})}/>{statusOptions.map(option=><Chip key={option.code} label={option.label} active={draft.status===option.code} onPress={()=>patch({status:option.code})}/>)}</View>
   <Text style={tvStyles.sectionLabel}>REGION / ORIGIN</Text><View style={tvStyles.chipRow}>{countryOptions.map(option=><Chip key={option.code} label={option.label} active={draft.originCountry===option.code} onPress={()=>patch({originCountry:option.code})}/>)}</View>
   <Text style={tvStyles.sectionLabel}>TOGGLES</Text><View style={tvStyles.chipRow}>
    {([["animation","Animation"],["documentary","Documentary"],["family","Family-friendly"],["watchlistOnly","Watchlist only"],["excludeWatched","Exclude watched"]] as const).map(([key,label])=><Chip key={key} label={label} active={draft[key]} onPress={()=>patch({[key]:!draft[key]})}/>)}
    {(["any","watched","unwatched"] as const).map(value=><Chip key={value} label={value==="any"?"Any watched status":value==="watched"?"Watched":"Unwatched"} active={draft.watched===value} onPress={()=>patch({watched:value})}/>)}
   </View>
  </ScrollView>
 </View>;
}

export function TVDiscoverScreen({client,profile,onOpen,onWatch,rememberedId,onRemember}:{client:Client;profile:Profile;onOpen:OpenMedia;onWatch:WatchMedia;rememberedId?:string;onRemember:(id:string)=>void}){
 const l=useTVLayout(),px=usePx();const canWatch=adultPlayback(profile);
 const memory=tvDiscoverMemory.get(profile.id);
 const [definitions,setDefinitions]=useState<{collections:DiscoveryDefinition[];moods:DiscoveryDefinition[]}>({collections:fallbackCollections,moods:fallbackMoods});
 const [filters,setFilters]=useState<DiscoverFilters>(memory?.filters??defaultDiscoverFilters);
 const [activeMood,setActiveMood]=useState<string|undefined>(memory?.moodId);
 const [activeCollection,setActiveCollection]=useState<string|undefined>(memory?.collectionId);
 const [filterOpen,setFilterOpen]=useState(false);
 const [items,setItems]=useState<Media[]>([]),[page,setPage]=useState(0),[more,setMore]=useState(false),[loading,setLoading]=useState(true),[loadingMore,setLoadingMore]=useState(false),[error,setError]=useState(""),[retry,setRetry]=useState(0);
 const [hero,setHero]=useState<Media|null>(null);
 const [watched,setWatched]=useState<Set<string>>(new Set()),[saved,setSaved]=useState<Set<string>>(new Set());
 const generation=useRef(0),controller=useRef<AbortController|null>(null),itemsRef=useRef<Media[]>([]);itemsRef.current=items;
 useEffect(()=>{tvDiscoverMemory.set(profile.id,{filters,moodId:activeMood,collectionId:activeCollection});},[profile.id,filters,activeMood,activeCollection]);
 useEffect(()=>{const ctrl=new AbortController();let live=true;client.discoverCollections(profile.id,{locale:"en"},ctrl.signal).then(response=>{if(live&&!ctrl.signal.aborted)setDefinitions(localDefinitions(response));}).catch(()=>{});return()=>{live=false;ctrl.abort();};},[client,profile.id]);
 useEffect(()=>{const ctrl=new AbortController();let live=true;client.discovery(profile.id,{kind:"movie",feed:"trending_day",page:1,language:"en"},ctrl.signal).then(result=>{if(live&&!ctrl.signal.aborted&&result.Items[0])setHero(result.Items[0]);}).catch(()=>{});return()=>{live=false;ctrl.abort();};},[client,profile.id]);
 useEffect(()=>{let live=true;Promise.all([client.entries(profile.id,"history").catch(()=>[]),client.entries(profile.id,"watchlist").catch(()=>[])]).then(([history,watchlist])=>{if(!live)return;const watchedSet=new Set<string>();for(const entry of history){if(entry.kind!=="progress")continue;const id=mediaIdentity(entry.item);if(id)watchedSet.add(id.parent);}const savedSet=new Set<string>();for(const entry of watchlist)if(entry.kind==="watchlist"){const id=mediaIdentity(entry.item);savedSet.add(id?id.parent:entry.item);}setWatched(watchedSet);setSaved(savedSet);});return()=>{live=false;};},[client,profile.id]);
 const activeDefinition=activeMood?definitions.moods.find(mood=>mood.id===activeMood):activeCollection?definitions.collections.find(collection=>collection.id===activeCollection):undefined;
 const queryKey=useMemo(()=>JSON.stringify([profile.id,activeDefinition?.id??JSON.stringify(filters)]),[profile.id,activeDefinition?.id,filters]);
 useEffect(()=>{
  controller.current?.abort();const ctrl=new AbortController();controller.current=ctrl;const gen=++generation.current;
  setItems([]);setPage(0);setMore(false);setLoading(true);setError("");
  const timer=setTimeout(()=>{
   const calls=activeDefinition?definitionQueries(activeDefinition,"en",1):buildDiscoverQueries(filters,"en",1);
   Promise.all(calls.map(query=>client.discovery(profile.id,query,ctrl.signal))).then(pages=>{
    if(ctrl.signal.aborted||gen!==generation.current)return;
    const seen=new Set<string>();const merged:Media[]=[];const longest=Math.max(0,...pages.map(result=>result.Items.length));for(let i=0;i<longest;i++)for(const result of pages){const item=result.Items[i];if(item&&!seen.has(item.id)){seen.add(item.id);merged.push(item);}}
    itemsRef.current=merged;setItems(merged);setPage(1);setMore(pages.some(result=>result.More)&&1<500);setLoading(false);
   }).catch(e=>{if(!ctrl.signal.aborted&&gen===generation.current){setError(e instanceof Error?e.message:"Discovery unavailable.");setLoading(false);}});
  },activeDefinition?0:220);
  return()=>{clearTimeout(timer);ctrl.abort();};
 },[client,profile.id,queryKey,retry]);
 const loadMore=useCallback(async()=>{
  if(loading||loadingMore||!more||page<1||page>=500)return;
  const ctrl=new AbortController();controller.current?.abort();controller.current=ctrl;const gen=generation.current;setLoadingMore(true);
  try{
   const nextPage=page+1;const calls=activeDefinition?definitionQueries(activeDefinition,"en",nextPage):buildDiscoverQueries(filters,"en",nextPage);
   const pages=await Promise.all(calls.map(query=>client.discovery(profile.id,query,ctrl.signal)));
   if(ctrl.signal.aborted||gen!==generation.current)return;
   const seen=new Set(itemsRef.current.map(item=>item.id));const merged=[...itemsRef.current];
   const longest=Math.max(0,...pages.map(result=>result.Items.length));for(let i=0;i<longest;i++)for(const result of pages){const item=result.Items[i];if(item&&!seen.has(item.id)){seen.add(item.id);merged.push(item);}}
   itemsRef.current=merged;setItems(merged);setPage(nextPage);setMore(pages.some(result=>result.More)&&nextPage<500);
  }catch(e){if(!ctrl.signal.aborted&&gen===generation.current)setError(e instanceof Error?e.message:"Discovery unavailable.");}
  finally{if(gen===generation.current)setLoadingMore(false);}
 },[activeDefinition,filters,loading,loadingMore,more,page,client,profile.id]);
 const clientFiltered=useMemo(()=>items.filter(item=>{
  if(filters.watchlistOnly&&!saved.has(item.id))return false;
  if(filters.excludeWatched&&watched.has(item.id))return false;
  if(filters.watched==="watched"&&!watched.has(item.id))return false;
  if(filters.watched==="unwatched"&&watched.has(item.id))return false;
  return true;
 }),[items,filters.watchlistOnly,filters.excludeWatched,filters.watched,saved,watched]);
 if(filterOpen)return <TVFilterPanel initial={filters} onApply={(next)=>{setActiveMood(undefined);setActiveCollection(undefined);setFilters(next);}} onClose={()=>setFilterOpen(false)}/>;
 const cols=l.cards;const cardWidth=Math.floor((l.inner-l.gap*(cols-1))/cols);const activeCount=countActiveFilters(filters);
 const header=<View style={{paddingHorizontal:l.gutter,gap:px(10)}}>
  <Heading title="Discover" sub="Collections, moods, people and real catalogue filters."/>
  {hero?<TVHero media={hero} canWatch={canWatch} index={0} count={1} onHold={()=>{}} onPrevious={()=>{}} onNext={()=>{}} onOpen={()=>onOpen(hero)} onWatch={()=>{if(canWatch&&hero.id.startsWith("tmdb:movie:"))onWatch(hero);else onOpen(hero);}}/>:null}
  <View style={tvStyles.headingRow}><Text style={{color:color.ink,fontSize:px(20),fontWeight:"800"}}>Explore by mood</Text><FocusButton label={"Smart filters"+(activeCount?" · "+activeCount+" active":"")} preferred={!activeDefinition&&activeCount===0} onPress={()=>setFilterOpen(true)}/><FocusButton label="Reset filters" disabled={activeCount===0&&!activeDefinition} onPress={()=>{setActiveMood(undefined);setActiveCollection(undefined);setFilters(defaultDiscoverFilters);}}/></View>
  <View style={{marginHorizontal:-l.gutter}}><FlatList horizontal data={definitions.moods} keyExtractor={mood=>mood.id} showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:l.gap,paddingHorizontal:l.gutter,paddingVertical:px(3)}} initialNumToRender={8} maxToRenderPerBatch={8} windowSize={5} removeClippedSubviews={false} renderItem={({item:mood,index})=><FocusButton label={definitionTitle(mood)} active={activeMood===mood.id} onPress={()=>{setActiveCollection(undefined);setActiveMood(activeMood===mood.id?undefined:mood.id);setFilters(defaultDiscoverFilters);}} style={{width:px(156),minHeight:px(82),backgroundColor:["#4c1d95","#1e3a8a","#0f766e","#7f1d1d","#831843","#9d174d","#3f3f46"][index%7],justifyContent:"flex-end",alignItems:"flex-start"}}><Text style={{color:color.ink,fontWeight:"800",fontSize:px(14),lineHeight:px(18)}} numberOfLines={2}>{definitionTitle(mood)}</Text></FocusButton>}/></View>
  <View style={tvStyles.headingRow}><Text style={{color:color.ink,fontSize:px(20),fontWeight:"800"}}>Editorial collections</Text></View>
  <View style={{marginHorizontal:-l.gutter}}><FlatList horizontal data={definitions.collections} keyExtractor={collection=>collection.id} showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:l.gap,paddingHorizontal:l.gutter,paddingVertical:px(3)}} initialNumToRender={6} maxToRenderPerBatch={6} windowSize={5} removeClippedSubviews={false} renderItem={({item:collection,index})=><FocusButton label={definitionTitle(collection)} active={activeCollection===collection.id} onPress={()=>{setActiveMood(undefined);setActiveCollection(activeCollection===collection.id?undefined:collection.id);setFilters(defaultDiscoverFilters);}} style={{width:px(190),minHeight:px(86),backgroundColor:["#312e81","#1e3a8a","#164e63","#701a75","#713f12"][index%5],justifyContent:"flex-end",alignItems:"flex-start"}}><Text style={{color:color.ink,fontWeight:"800",fontSize:px(14),lineHeight:px(18)}} numberOfLines={2}>{definitionTitle(collection)}</Text></FocusButton>}/></View>
  <View style={tvStyles.headingRow}><Text numberOfLines={1} style={{color:color.ink,fontSize:px(21),fontWeight:"800"}}>{activeDefinition?definitionTitle(activeDefinition):"Explore results"}</Text>{clientFiltered.length>0?<Text style={{color:color.muted,fontSize:px(12)}}>{clientFiltered.length} titles</Text>:null}</View>
 </View>;
 return <View style={{flex:1}}>
  <FlatList data={clientFiltered} key={"grid-"+cols} numColumns={cols} keyExtractor={item=>item.id} columnWrapperStyle={{gap:l.gap}} contentContainerStyle={{paddingBottom:px(28),gap:px(10)}} showsVerticalScrollIndicator={false} initialNumToRender={cols*2} maxToRenderPerBatch={cols} windowSize={5} removeClippedSubviews={false} onEndReachedThreshold={0.8} onEndReached={()=>void loadMore()} ListHeaderComponent={header}
   ListEmptyComponent={loading?<View style={{padding:px(24)}}><Loading label="Finding titles…"/></View>:error?<View style={{padding:px(24),gap:px(10)}}><Message text={error}/><FocusButton label="Retry discovery" preferred onPress={()=>setRetry(n=>n+1)}/></View>:<View style={{padding:px(24),gap:px(10)}}><Text style={{color:color.ink,fontSize:px(20),fontWeight:"800"}}>No titles match these filters.</Text><FocusButton label="Reset filters" onPress={()=>{setFilters(defaultDiscoverFilters);setActiveMood(undefined);setActiveCollection(undefined);}} style={{alignSelf:"flex-start"}}/></View>}
   ListFooterComponent={loadingMore?<View style={{padding:px(16)}}><Loading label="Loading more titles…"/></View>:undefined}
   renderItem={({item})=><TVPosterCard media={item} width={cardWidth} preferred={rememberedId===item.id} onFocus={()=>onRemember(item.id)} onPress={()=>onOpen(item)}/>}
  />
 </View>;
}

const tvSearchMemory=new Map<string,{query:string;filter:"all"|"movies"|"tv"|"anime"|"people"}>();

export function TVSearchScreen({client,profile,onOpen,rememberedId,onRemember}:{client:Client;profile:Profile;onOpen:OpenMedia;rememberedId?:string;onRemember:(id:string)=>void}){
 const l=useTVLayout(),px=usePx();
 const memory=tvSearchMemory.get(profile.id);
 const [input,setInput]=useState(memory?.query??""),[query,setQuery]=useState(memory?.query??""),[type,setType]=useState<"all"|"movies"|"tv"|"anime"|"people">(memory?.filter??"all");
 const [results,setResults]=useState<Media[]>([]),[people,setPeople]=useState<PersonSearchResult[]>([]),[loading,setLoading]=useState(false),[loadingMore,setLoadingMore]=useState(false),[error,setError]=useState(""),[retry,setRetry]=useState(0),[hasMore,setHasMore]=useState(false),[page,setPage]=useState(1),[expanded,setExpanded]=useState<Set<string>>(new Set());
 const [backdrop,setBackdrop]=useState("");
 const generation=useRef(0);
 useEffect(()=>{tvSearchMemory.set(profile.id,{query,filter:type});},[profile.id,query,type]);
 const runSearch=useCallback((value:string)=>{const next=value.trim();setInput(next);setQuery(next);setExpanded(new Set());},[]);
 useEffect(()=>{
  if(!query){setResults([]);setPeople([]);setLoading(false);setError("");setHasMore(false);setBackdrop("");return;}
  const ctrl=new AbortController();const gen=++generation.current;setLoading(true);setError("");setResults([]);setPeople([]);setPage(1);setExpanded(new Set());
  const kinds:Array<"movie"|"tv">=type==="people"?[]:["movie","tv"];
  Promise.all([Promise.all(kinds.map(kind=>client.discovery(profile.id,{kind,feed:"search",query,page:1,language:"en"},ctrl.signal))),(type==="all"||type==="people")?client.publicPersonSearch(query,"en",1,ctrl.signal).catch(()=>[]):Promise.resolve([])]).then(([pages,personList])=>{
   if(ctrl.signal.aborted||gen!==generation.current)return;
   const seen=new Set<string>();const merged:Media[]=[];const longest=Math.max(0,...pages.map(result=>result.Items.length));for(let i=0;i<longest;i++)for(const result of pages){const item=result.Items[i];if(item&&!seen.has(item.id)){seen.add(item.id);merged.push(item);}}
   setResults(merged);setPeople(Array.isArray(personList)?personList:[]);setHasMore(pages.some(result=>result.More||result.Items.length>=20));setLoading(false);
  }).catch(e=>{if(!ctrl.signal.aborted&&gen===generation.current){setError(e instanceof Error?e.message:"Search unavailable.");setLoading(false);}});
  return()=>ctrl.abort();
 },[client,profile.id,query,type,retry]);
 const loadMore=useCallback(async()=>{
  if(!query||loading||loadingMore||!hasMore||page>=5)return;
  const ctrl=new AbortController();const gen=generation.current;setLoadingMore(true);
  try{
   const nextPage=page+1;const pages=await Promise.all(["movie","tv"].map(kind=>client.discovery(profile.id,{kind:kind as "movie"|"tv",feed:"search",query,page:nextPage,language:"en"},ctrl.signal)));
   if(gen!==generation.current)return;
   const seen=new Set(results.map(item=>item.id));const next=[...results];for(const result of pages)for(const item of result.Items)if(!seen.has(item.id)){seen.add(item.id);next.push(item);}
   setResults(next);setPage(nextPage);setHasMore(pages.some(result=>result.More||result.Items.length>=20));
  }catch{/* keep results */}
  finally{setLoadingMore(false);}
 },[client,profile.id,query,loading,loadingMore,hasMore,page,results]);
 const sections=useMemo(()=>{
  const all:GroupedSection[]=[...groupSearchResults(results,query)];const peopleSection=groupSearchPeople(people,query);if(peopleSection)all.push(peopleSection);all.sort((a,b)=>b.score-a.score||a.title.localeCompare(b.title));return visibleSearchSections(all,type);
 },[results,people,query,type]);
 useEffect(()=>{const strongest=sections[0];if(!query||!strongest||strongest.id==="people"){if(!query)setBackdrop("");return;}const first=strongest.items[0]?.item as Media|undefined;const url=first?art(first.Backdrop,"w780"):undefined;if(url)setBackdrop(current=>current===url?current:url);},[sections,query]);
 const previewLimit=type==="all"?l.cards*2:1000;
 const renderSection=useCallback(({item:section}:{item:GroupedSection})=>{
  const isExpanded=expanded.has(section.id);const shown=isExpanded?section.items:section.items.slice(0,previewLimit);const canSeeAll=section.items.length>shown.length||(hasMore&&!isExpanded);
  return <View style={[tvStyles.searchSection,{paddingHorizontal:l.gutter}]}>
   <View style={tvStyles.headingRow}><Text style={{color:color.ink,fontSize:px(20),fontWeight:"800"}}>{section.title}</Text><View style={tvStyles.row}><Text style={{color:color.muted,fontSize:px(12)}}>{section.items.length}</Text>{canSeeAll?<FocusButton label={"See all "+section.title} onPress={()=>{setExpanded(current=>new Set(current).add(section.id));if(hasMore&&!loadingMore)void loadMore();}}/>:null}</View></View>
   {section.id==="people"?<FlatList horizontal data={(shown as unknown as {item:PersonSearchResult}[])} keyExtractor={row=>row.item.id} showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:l.gap,paddingVertical:px(2)}} initialNumToRender={l.cards+2} maxToRenderPerBatch={l.cards+2} windowSize={5} removeClippedSubviews={false} renderItem={({item:row})=>{const person=row.item;return <FocusButton label={person.name} preferred={rememberedId===person.id} onPress={()=>Alert.alert(person.name,[person.department,person.knownFor?.slice(0,3).join(", ")].filter(Boolean).join("\n")||"Person")} style={[tvStyles.peopleCard,{width:px(122)}]}><View style={tvStyles.peopleArt}>{art(person.profile)?<Image source={{uri:art(person.profile)!}} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={0}/>:<Text style={s.action}>{person.name.slice(0,1)}</Text>}</View><Text numberOfLines={1} style={[tvStyles.cardTitle,{fontSize:px(13)}]}>{person.name}</Text><Text numberOfLines={1} style={[tvStyles.muted,{fontSize:px(11)}]}>{person.department||"Person"}</Text></FocusButton>;}}/>:<FlatList horizontal data={(shown as unknown as {item:Media}[])} keyExtractor={row=>row.item.id} showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:l.gap,paddingVertical:px(2)}} initialNumToRender={l.cards+2} maxToRenderPerBatch={l.cards+2} windowSize={5} removeClippedSubviews={false} getItemLayout={(_,i)=>({length:l.posterWidth+l.gap,offset:(l.posterWidth+l.gap)*i,index:i})} renderItem={({item:row})=><TVPosterCard media={row.item} width={l.posterWidth} preferred={rememberedId===row.item.id} onFocus={()=>onRemember(row.item.id)} onPress={()=>onOpen(row.item)}/>}/>}
  </View>;
 },[expanded,hasMore,loadingMore,loadMore,onOpen,onRemember,previewLimit,rememberedId,l.cards,l.gap,l.gutter,l.posterWidth,px]);
 return <View style={{flex:1}}>
  {!!backdrop?<Image source={{uri:backdrop}} blurRadius={40} style={tvStyles.backdrop} resizeMode="cover" fadeDuration={300}/>:null}
  <View style={tvStyles.veil}/>
  <View style={tvStyles.searchTop}><Heading title="Search" sub="Movies, series, anime and people from live metadata."/><View style={tvStyles.searchBox}><View style={{flex:1}}><Field value={input} onChangeText={setInput} onSubmitEditing={()=>runSearch(input)} placeholder="Search movies, series, anime and people" returnKeyType="search" maxLength={120}/></View><FocusButton label="Search" preferred onPress={()=>runSearch(input)} style={{backgroundColor:color.purple}}/></View>
   <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:px(8)}}>{([["all","All"],["movies","Movies"],["tv","Series"],["anime","Anime"],["people","People"]] as const).map(([id,label])=><FocusButton key={id} label={label} active={type===id} onPress={()=>{setType(id);setExpanded(new Set());}} style={{minHeight:px(34),paddingVertical:px(4)}}/>)}</ScrollView>
  </View>
  <FlatList data={sections} keyExtractor={section=>section.id} renderItem={renderSection} contentContainerStyle={{paddingBottom:px(28)}} showsVerticalScrollIndicator={false} initialNumToRender={3} maxToRenderPerBatch={3} windowSize={5} removeClippedSubviews={false}
   ListEmptyComponent={loading?<View style={{padding:px(24)}}><Loading label="Searching…"/></View>:error?<View style={{padding:px(24),gap:px(10)}}><Message text={error}/><FocusButton label="Retry search" preferred onPress={()=>setRetry(n=>n+1)}/></View>:query?<View style={{padding:px(24),gap:px(8)}}><Text style={{color:color.ink,fontSize:px(20),fontWeight:"800"}}>No results for “{query}”</Text><Text style={{color:color.muted,fontSize:px(14)}}>Try another spelling or choose another category.</Text></View>:<View style={{padding:px(24),gap:px(8)}}><Text style={{color:color.ink,fontSize:px(20),fontWeight:"800"}}>Search movies, series, anime and people</Text><Text style={{color:color.muted,fontSize:px(14)}}>Use the remote keyboard to enter a title or a person's name.</Text></View>}
   ListFooterComponent={loadingMore?<View style={{padding:px(16)}}><Loading label="Loading more results…"/></View>:undefined}
  />
 </View>;
}
