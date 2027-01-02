/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useEffect,useRef,useState} from "react";
import {Image,ScrollView,FlatList,Text,View,StyleSheet,Linking} from "react-native";
import type {Client} from "./shared/api";
import {art,mediaIdentity,isProgress,type Profile,type Media,type Chapter,type PlaybackTarget,type Entry} from "./shared/contracts";
import {catalogueRequests,combinePages,appendUnique,categories,type Category} from "./shared/browse";
import {initialSeason,episodeGroups} from "./shared/episodes";
import {adultPlayback,visibleMedia,relatedTitles,privateLabel,loadTVSourceCatalog,canPlayTVSource,type TVSourceCatalog,savedTarget,tvFocus} from "./tv-policy";
import type {MobileSource,Transport} from "./shared/sources";
import {nativeCatalog} from "./native-catalog";
import {rankSources,sourceStats,type SourceOrder} from "./source-presentation";
import {fetchStreams,playbackAvailable} from "./nativePeer";
import {grantPeerConsent,hasPeerConsent} from "./peerConsent";
import {FocusButton,Field,Heading,Loading,Message,color,s,useTVLayout,usePx} from "./TVUI";

const today=()=>new Date().toISOString().slice(0,10);
const shell=StyleSheet.create({body:{padding:22,gap:18},row:{flexDirection:"row",gap:10,flexWrap:"wrap",alignItems:"center"},grid:{flexDirection:"row",flexWrap:"wrap",gap:14},card:{padding:5,alignItems:"stretch",gap:6,backgroundColor:color.panel},poster:{width:"100%",aspectRatio:2/3,backgroundColor:color.panel2,borderRadius:7},cardTitle:{color:color.ink,fontSize:18,fontWeight:"700",lineHeight:23},muted:{color:color.muted,fontSize:16},detail:{flexDirection:"row",gap:30},heroImage:{width:215,aspectRatio:2/3,borderRadius:12,backgroundColor:color.panel},section:{gap:10,backgroundColor:color.panel,padding:15,borderRadius:12}});
function Poster({media}:{media:Media}){const url=art(media.Poster);return url?<Image source={{uri:url}} style={shell.poster} resizeMode="cover" fadeDuration={0} accessibilityLabel={media.Name}/>:<View style={[shell.poster,{alignItems:"center",justifyContent:"center"}]}><Text style={s.muted}>MOVIRUNE</Text></View>;}
function MediaShelf({title,items,onChoose,remembered,onRemember,preferred=false}:{title:string;items:Media[];onChoose:(m:Media)=>void;remembered?:string;onRemember:(id:string)=>void;preferred?:boolean}){
 const l=useTVLayout(),px=usePx(),stride=l.posterWidth+l.gap;
 const initial=remembered?Math.max(0,items.findIndex(m=>m.id===remembered)):0;
 if(!items.length)return null;
 return <View style={{gap:px(8)}}><Text style={[shell.cardTitle,{fontSize:px(22)}]}>{title}</Text>
  <FlatList horizontal data={items} keyExtractor={m=>m.id} showsHorizontalScrollIndicator={false}
   initialNumToRender={Math.min(items.length,l.cards+2)} maxToRenderPerBatch={l.cards+2} windowSize={5}
   removeClippedSubviews={false} initialScrollIndex={initial>0?Math.max(0,initial-1):undefined}
   getItemLayout={(_,i)=>({length:stride,offset:i*stride,index:i})}
   contentContainerStyle={{gap:l.gap,paddingVertical:px(3),paddingRight:l.gap}}
   renderItem={({item:m,index})=><FocusButton label={m.Name} preferred={preferred&&(remembered?m.id===remembered:index===0)} onFocus={()=>onRemember(m.id)} onPress={()=>onChoose(m)}
      style={[shell.card,{width:l.posterWidth,padding:px(3),minHeight:0}]}>
     <Poster media={m}/><Text numberOfLines={1} style={[shell.cardTitle,{fontSize:px(15),lineHeight:px(20)}]}>{m.Name}</Text>
     <Text numberOfLines={1} style={[shell.muted,{fontSize:px(12)}]}>{[m.Date?.slice(0,4),m.Anime?"Anime":mediaIdentity(m.id)?.kind==="movie"?"Movie":"Series"].filter(Boolean).join(" · ")}</Text>
   </FocusButton>}/>
 </View>;
}
function Featured({media,onChoose,preferred=false}:{media:Media;onChoose:()=>void;preferred?:boolean}){
 const l=useTVLayout(),px=usePx(),backdrop=art(media.Backdrop,"w780")??art(media.Poster,"w780");
 return <View style={{height:l.heroHeight,backgroundColor:color.panel,borderRadius:px(15),overflow:"hidden",justifyContent:"center"}}>
 {backdrop?<Image source={{uri:backdrop}} resizeMode="cover" fadeDuration={0} style={{position:"absolute",right:0,top:0,width:"67%",height:"100%",opacity:.78}}/>:null}
 <View style={{position:"absolute",top:0,bottom:0,left:0,width:"51%",backgroundColor:"#0c0e17f4"}}/>
 <View style={{width:"55%",padding:px(20),gap:px(7),alignItems:"flex-start"}}>
 <Text style={{fontSize:px(12),letterSpacing:2,fontWeight:"800",color:color.soft}}>FEATURED  /  MOVIRUNE TV</Text>
 <Text numberOfLines={2} style={{fontSize:px(32),lineHeight:px(35),fontWeight:"900",color:color.ink}}>{media.Name}</Text>
 <Text style={{fontSize:px(14),color:color.muted}} numberOfLines={1}>{[media.Date?.slice(0,4),media.Runtime?media.Runtime+" min":null,media.Genres?.slice(0,2).join(" · ")].filter(Boolean).join(" · ")}</Text>
 <Text style={{fontSize:px(14),lineHeight:px(19),color:color.muted}} numberOfLines={2}>{media.Overview}</Text>
 <FocusButton preferred={preferred} label="View title  ›" onPress={onChoose} style={{backgroundColor:color.purple}}/>
 </View></View>;
}
type ScreenProps={client:Client;profile:Profile};
export function Catalog({client,profile,category,search,onChoose,remembered,onRemember}:{category:Category;search:boolean;onChoose:(media:Media)=>void;remembered?:string;onRemember:(id:string)=>void}&ScreenProps){
 const [filter,setFilter]=useState<Category>(category),[input,setInput]=useState(""),[query,setQuery]=useState(""),[items,setItems]=useState<Media[]>([]),[page,setPage]=useState(1),[more,setMore]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const request=useRef<AbortController|null>(null),epoch=useRef(0);
 function fetchPage(p:number,q:string,cat:Category){request.current?.abort();const controller=new AbortController(),generation=++epoch.current;request.current=controller;setBusy(true);setError("");
  const requests=catalogueRequests(cat,search,q,p);
  if(!requests.length){setItems([]);setMore(false);setBusy(false);return;}
  void Promise.all(requests.map(v=>client.discovery(profile.id,v,controller.signal))).then(rows=>{
    if(controller.signal.aborted||generation!==epoch.current)return;const result=combinePages(cat,rows);const next=visibleMedia(result.Items);setItems(old=>(p===1?next:appendUnique(old,next)).slice(0,120));setPage(p);setMore(result.More&&p<3);
  }).catch(()=>{if(!controller.signal.aborted&&generation===epoch.current)setError("Catalogue unavailable. Retry from this view.");}).finally(()=>{if(!controller.signal.aborted&&generation===epoch.current)setBusy(false);});
 }
 useEffect(()=>{setFilter(category);setInput("");setQuery("");setItems([]);setPage(1);fetchPage(1,"",category);return()=>{request.current?.abort();epoch.current++;};},[client,profile.id,category,search]);
 const l=useTVLayout(),px=usePx();
 const heading=search?"Search":category==="all"?"Discover":categories.find(c=>c.id===category)?.label??"Browse";
 function submit(){if(busy||!input.trim())return;const q=input.trim().slice(0,100);setQuery(q);setItems([]);fetchPage(1,q,filter);}
 return <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[shell.body,{paddingHorizontal:l.gutter,paddingVertical:px(13),gap:px(18)}]} keyboardShouldPersistTaps="handled">
  {search?<Heading title="Search" sub="Find movies, series and anime."/>:!items.length?<Heading title={heading}/>:null}
  {search?<><View style={shell.row}><Field value={input} onChangeText={setInput} onSubmitEditing={submit} placeholder="Search titles" maxLength={100} returnKeyType="search" style={{flex:1,minWidth:px(130)}}/><FocusButton label="Search" onPress={submit} disabled={busy||!input.trim()}/></View>
   <View style={shell.row}>{categories.map(c=><FocusButton key={c.id} label={c.label} active={filter===c.id} onPress={()=>{setFilter(c.id);setItems([]);fetchPage(1,query,c.id);}} disabled={busy}/>)}</View></>:null}
  <Message text={error}/>{busy?<Loading/>:null}
  {!busy&&!error&&!items.length?<Text style={s.muted}>{search&&!query?"Enter a title to search.":"No matching titles."}</Text>:null}
  {!search&&items[0]?<Featured media={items[0]} onChoose={()=>onChoose(items[0]!)} preferred={!remembered}/>:null}
  {(() => {
    const shelves=(category==="all"&&!search)?[
      {title:"Trending movies",items:items.filter(m=>mediaIdentity(m.id)?.kind==="movie"&&!m.Anime)},
      {title:"Trending series",items:items.filter(m=>mediaIdentity(m.id)?.kind==="tv"&&!m.Anime)},
      {title:"Anime",items:items.filter(m=>m.Anime===true)}
    ].filter(row=>row.items.length):[{title:search?"Search results":heading+" · Trending",items}];
    const focusShelf=remembered?shelves.findIndex(row=>row.items.some(m=>m.id===remembered)):-1;
    return shelves.map((row,i)=><MediaShelf key={row.title} title={row.title} items={row.items} onChoose={onChoose} remembered={remembered} onRemember={onRemember} preferred={focusShelf===i||focusShelf<0&&search&&i===0}/>);
  })()}
  {more&&!busy?<FocusButton label="More titles" onPress={()=>fetchPage(page+1,query,filter)}/>:null}
  {error?<FocusButton label="Retry catalogue" onPress={()=>fetchPage(1,query,filter)}/>:null}
 </ScrollView>;
}
export function Detail({client,profile,media,onBack,onWatch,onRelated}:{media:Media;onBack:()=>void;onWatch:(target:PlaybackTarget)=>void;onRelated:(media:Media)=>void}&ScreenProps){
 const [detail,setDetail]=useState(media),[verified,setVerified]=useState(false),[seasons,setSeasons]=useState<Chapter[]>([]),[season,setSeason]=useState<number|null>(null),[episodes,setEpisodes]=useState<Chapter[]>([]),[busy,setBusy]=useState(true),[episodeBusy,setEpisodeBusy]=useState(false),[error,setError]=useState(""),[refresh,setRefresh]=useState(0);
 const id=mediaIdentity(media.id);
 useEffect(()=>{const controller=new AbortController();setDetail(media);setVerified(false);setBusy(true);setError("");setEpisodes([]);setSeasons([]);setSeason(null);
  if(!id){setBusy(false);setError("Invalid title.");return;}
  void client.discovery(profile.id,{kind:id.kind,feed:"details",id:id.id,page:1,language:"en"},controller.signal).then(res=>{
   if(controller.signal.aborted)return;const actual=visibleMedia(res.Items).find(m=>m.id===id.parent);if(!actual)throw Error("Title no longer authorized.");setDetail(actual);setVerified(true);const ss=Array.isArray(actual.Seasons)?actual.Seasons.filter(v=>Number.isInteger(v.Season)&&v.Season>=0&&v.Season<=999):[];setSeasons(ss);setSeason(id.kind==="tv"?initialSeason(ss,today()):null);
  }).catch(()=>{if(!controller.signal.aborted)setError("Title details unavailable.");}).finally(()=>{if(!controller.signal.aborted)setBusy(false);});return()=>controller.abort();},[client,profile.id,media.id,refresh]);
 useEffect(()=>{if(!verified||id?.kind!=="tv"||season===null)return;const controller=new AbortController();setEpisodes([]);setEpisodeBusy(true);setError("");
  void client.discovery(profile.id,{kind:"tv",feed:"details",id:id.id,season,page:1,language:"en"},controller.signal).then(result=>{
   if(controller.signal.aborted)return;const actual=visibleMedia(result.Items).find(m=>m.id===id.parent);if(!actual)throw Error("Episode details unavailable.");setEpisodes(Array.isArray(actual.Episodes)?actual.Episodes.filter(e=>e.Season===season):[]);
  }).catch(()=>{if(!controller.signal.aborted)setError("Episode list unavailable.");}).finally(()=>{if(!controller.signal.aborted)setEpisodeBusy(false);});return()=>controller.abort();},[client,profile.id,media.id,season,verified]);
 const l=useTVLayout(),px=usePx();
 const groups=episodeGroups(episodes,today()),poster=art(detail.Poster,"w780"),backdrop=art(detail.Backdrop,"w780"),canPlay=adultPlayback(profile)&&verified&&!busy;
 const related=verified?relatedTitles(detail.Related,detail.id,profile):[];
 const crew=Array.isArray(detail.CrewCredits)?detail.CrewCredits.filter(c=>c&&typeof c.Name==="string").slice(0,10):[];
 const simpleCrew=Array.isArray(detail.Crew)?detail.Crew.filter(c=>typeof c==="string").slice(0,8):[];
 const cast=Array.isArray(detail.Cast)?detail.Cast.filter(c=>c&&typeof c.Name==="string").slice(0,12):[];
 const trailers=Array.isArray(detail.Trailers)?detail.Trailers.filter(t=>t&&t.Site==="YouTube"&&typeof t.Key==="string"&&/^[A-Za-z0-9_-]{6,32}$/.test(t.Key)).slice(0,4):[];
 function trailer(key:string){if(!canPlay)return;void Linking.openURL("https://www.youtube.com/watch?v="+encodeURIComponent(key)).catch(()=>setError("YouTube is not available on this TV."));}
 const watch=(ep?:Chapter)=>{if(!canPlay)return;if(id?.kind==="tv"){if(!ep||!groups.released.some(e=>e.ID===ep.ID))return;onWatch({item:id.parent+":s"+ep.Season+":e"+ep.Number,series:id.parent,title:detail.Name+" · S"+ep.Season+" E"+ep.Number,imdb:detail.IMDB});}else if(id?.kind==="movie"&&(!detail.Date||detail.Date<=today()))onWatch({item:detail.id,title:detail.Name,imdb:detail.IMDB});};
 return <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[shell.body,{paddingHorizontal:l.gutter,paddingVertical:px(14),gap:px(15)}]}>
  <View style={shell.row}><FocusButton label="‹ Catalogue" onPress={onBack} preferred/></View>
  <View style={{borderRadius:px(18),overflow:"hidden",backgroundColor:color.panel,minHeight:px(260)}}>
   {backdrop?<Image source={{uri:backdrop}} style={{position:"absolute",right:0,top:0,width:"68%",height:"100%",opacity:.35}} resizeMode="cover" fadeDuration={0}/>:null}
   <View style={[shell.detail,{gap:px(22),alignItems:"center",padding:px(20),backgroundColor:"#08090eaa"}]}>
   {poster?<Image source={{uri:poster}} style={[shell.heroImage,{width:Math.min(px(168),Math.floor(l.inner*.22))}]} resizeMode="cover" fadeDuration={0}/>:<View style={[shell.heroImage,{width:px(145)}]}/>}
   <View style={{flex:1,gap:px(10),alignItems:"flex-start"}}>
   <Text style={{fontSize:px(11),letterSpacing:2,color:color.soft,fontWeight:"800"}}>{detail.Anime?"ANIME":id?.kind==="movie"?"MOVIE":"SERIES"} · MOVIRUNE</Text>
   {art(detail.Logo,"w780")?<Image source={{uri:art(detail.Logo,"w780")}} accessibilityLabel={detail.Name} resizeMode="contain" fadeDuration={0} style={{width:"85%",maxWidth:px(290),height:px(68)}}/>:<Text numberOfLines={3} style={{fontSize:px(38),lineHeight:px(41),fontWeight:"900",color:color.ink}}>{detail.Name}</Text>}
   <Text style={[s.muted,{fontSize:px(15)}]}>{[detail.Date||null,typeof detail.Rating==="number"&&Number.isFinite(detail.Rating)?"★ "+detail.Rating.toFixed(1):null,detail.Runtime?detail.Runtime+" min":null,detail.Language?.toUpperCase()].filter(Boolean).join("   ·   ")}</Text>
   <Text style={[s.muted,{fontSize:px(15),lineHeight:px(21)}]} numberOfLines={4}>{detail.Overview||"No overview recorded."}</Text><Text style={{color:color.soft,fontSize:px(13),fontWeight:"700"}}>{detail.Genres?.slice(0,5).join("  ·  ")}</Text>
   <View style={shell.row}>{id?.kind==="movie"?<FocusButton label={detail.Date&&detail.Date>today()?"Coming soon":"▶  Watch Now"} disabled={!canPlay||!!detail.Date&&detail.Date>today()} onPress={()=>watch()} style={{backgroundColor:color.purple}}/>:null}{canPlay&&trailers[0]?<FocusButton label="Trailer · YouTube" onPress={()=>trailer(trailers[0]!.Key)}/>:null}</View>
   {!adultPlayback(profile)?<Text style={s.muted}>Playback is restricted on this profile.</Text>:null}</View></View></View>
  <Message text={error}/>{busy?<Loading label="Loading title details…"/>:null}{error?<FocusButton label="Retry title" onPress={()=>setRefresh(n=>n+1)}/>:null}
  {id?.kind==="tv"&&verified?<><Heading title="Seasons"/><View style={shell.row}>{seasons.map(s=> <FocusButton key={s.Season} label={"Season "+s.Season} active={season===s.Season} onPress={()=>setSeason(s.Season)}/>)}</View>{episodeBusy?<Loading label="Loading episodes…"/>:null}
   {groups.released.length>0?<FocusButton label="Watch Now · first released episode" disabled={!canPlay||episodeBusy} onPress={()=>watch(groups.released[0])}/>:<Text style={s.muted}>{episodeBusy?"":"No released episodes."}</Text>}
   {groups.released.map(e=><FocusButton key={e.ID} label={"S"+e.Season+" E"+e.Number+" · "+e.Name} style={{alignSelf:"stretch",flexDirection:"row",alignItems:"center",gap:px(12)}} disabled={!canPlay||episodeBusy} onPress={()=>watch(e)}>{art(e.Still,"w342")?<Image source={{uri:art(e.Still,"w342")}} style={{width:px(125),height:px(70),borderRadius:px(7)}} resizeMode="cover"/>:null}<View style={{flex:1,gap:px(4)}}><Text style={[s.action,{fontSize:px(16)}]}>S{e.Season} E{e.Number} · {e.Name}</Text><Text style={{fontSize:px(13),color:color.muted}} numberOfLines={2}>{[e.Runtime?e.Runtime+" min":null,e.Overview].filter(Boolean).join(" · ")}</Text></View></FocusButton>)}
   {groups.next?<Text style={s.muted}>Next episode: E{groups.next.Number} · {groups.next.Date}</Text>:null}</>:null}
  {verified?<View style={{gap:px(7),backgroundColor:color.panel,padding:px(15),borderRadius:px(12)}}><Heading title="About this title"/>
   {detail.OriginalTitle&&detail.OriginalTitle!==detail.Name?<Text style={{color:color.soft,fontSize:px(13),fontWeight:"700"}}>Original title: {detail.OriginalTitle}</Text>:null}
   <View style={shell.row}>{[["Release date",detail.Date],["Runtime",detail.Runtime?detail.Runtime+" min":""],["Language",detail.Language?.toUpperCase()],["Genres",detail.Genres?.join(" · ")]].filter(([,v])=>!!v).map(([k,v])=><View key={k} style={{padding:px(8),borderRadius:px(7),backgroundColor:color.panel2,gap:px(3),maxWidth:"100%"}}><Text style={{fontSize:px(11),color:color.muted}}>{k}</Text><Text style={{fontSize:px(14),color:color.ink,fontWeight:"700"}}>{v}</Text></View>)}</View>
   <Text style={[s.muted,{fontSize:px(15),lineHeight:px(22)}]}>{detail.Overview||"Synopsis not available."}</Text>
  </View>:null}
  {verified&&cast.length>0?<View style={{gap:px(9)}}><Heading title="Cast"/><View style={{flexDirection:"row",flexWrap:"wrap",gap:px(12)}}>{cast.map((c,i)=>{const photo=art(c.Profile);return <View key={i} style={{width:px(100),gap:px(5)}}>{photo?<Image source={{uri:photo}} resizeMode="cover" fadeDuration={0} style={{width:px(100),height:px(130),borderRadius:px(10),backgroundColor:color.panel2}}/>:<View style={{height:px(130),backgroundColor:color.panel2,borderRadius:px(10),alignItems:"center",justifyContent:"center"}}><Text style={s.action}>{c.Name.slice(0,1)}</Text></View>}<Text style={[s.action,{fontSize:px(13)}]} numberOfLines={2}>{c.Name}</Text><Text style={{color:color.muted,fontSize:px(11)}} numberOfLines={2}>{c.Role}</Text></View>;})}</View></View>:null}
  {verified&&(crew.length||simpleCrew.length)?<View style={{gap:px(8)}}><Heading title="Crew"/><View style={shell.row}>{crew.length?crew.map((c,i)=><View key={i} style={{backgroundColor:color.panel2,padding:px(11),borderRadius:px(9),minWidth:px(120),gap:px(4)}}><Text style={[s.action,{fontSize:px(14)}]}>{c.Name}</Text><Text style={{fontSize:px(12),color:color.muted}}>{c.Role||"Crew"}</Text></View>):simpleCrew.map((c,i)=><Text key={i} style={s.muted}>{c}</Text>)}</View></View>:null}
  {canPlay&&trailers.length>1?<View style={{gap:px(8)}}><Heading title="Trailers & teasers"/><View style={shell.row}>{trailers.map(t=><FocusButton key={t.Key} label={t.Name||"Trailer on YouTube"} onPress={()=>trailer(t.Key)}/>)}</View></View>:null}
  {related.length?<MediaShelf title="More like this" items={related} onChoose={onRelated} onRemember={()=>{}}/>:null}
 </ScrollView>;
}
export function Library({client,profile,onWatch}:{onWatch:(target:PlaybackTarget)=>void}&ScreenProps){
 const [kind,setKind]=useState<"continue"|"history">("continue"),[rows,setRows]=useState<{entry:Entry;media:Media|null}[]>([]),[cursor,setCursor]=useState(0),[more,setMore]=useState(false),[busy,setBusy]=useState(true),[error,setError]=useState("");
 const control=useRef<AbortController|null>(null),generation=useRef(0);
 async function load(cursorValue:number,view:"continue"|"history"){control.current?.abort();const c=new AbortController(),epoch=++generation.current;control.current=c;setBusy(true);setError("");
  try{const result=await client.collection(profile.id,view,cursorValue,c.signal);if(!Array.isArray(result.entries)||!Number.isSafeInteger(result.cursor)||result.cursor<cursorValue||result.entries.length>50||result.more&&result.cursor===cursorValue)throw Error("Invalid saved library.");
   const valid=result.entries.filter(e=>e.kind==="progress"&&isProgress(e.value)&&!!mediaIdentity(e.item)).slice(0,50),data:typeof rows=[];
   const cache=new Map<string,Media|null>();for(let i=0;i<valid.length;i+=4){if(c.signal.aborted)return;const block=await Promise.all(valid.slice(i,i+4).map(async entry=>{const id=mediaIdentity(entry.item)!;let media=cache.get(id.parent);if(media===undefined){try{const details=await client.discovery(profile.id,{kind:id.kind,feed:"details",id:id.id,page:1,language:"en"},c.signal);media=visibleMedia(details.Items).find(v=>v.id===id.parent)??null;}catch{media=null;}cache.set(id.parent,media);}return {entry,media};}));data.push(...block);}
   if(c.signal.aborted||epoch!==generation.current)return;setRows(old=>(cursorValue===0?data:[...old,...data]).slice(0,150));setCursor(result.cursor);setMore(result.more&&cursorValue<1000000&&(cursorValue===0?data.length:rows.length+data.length)<150);
  }catch{if(!c.signal.aborted&&epoch===generation.current)setError("Saved library unavailable. Retry.");}finally{if(!c.signal.aborted&&epoch===generation.current)setBusy(false);}
 }
 useEffect(()=>{setRows([]);setCursor(0);void load(0,kind);return()=>{control.current?.abort();generation.current++;};},[client,profile.id,kind]);
 const l=useTVLayout(),px=usePx();
 return <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[shell.body,{paddingHorizontal:l.gutter,paddingVertical:px(15),gap:px(12)}]}><Heading title="Library" sub="Continue from your saved progress or review watch history."/><View style={shell.row}>{(["continue","history"] as const).map(v=><FocusButton key={v} label={v==="continue"?"Continue Watching":"History"} active={kind===v} onPress={()=>setKind(v)} preferred={v===kind}/>)}</View>
 <Message text={error}/>{busy?<Loading label="Loading saved history…"/>:null}{!busy&&!rows.length&&!error?<Text style={s.muted}>No saved items.</Text>:null}
 {rows.map(({entry,media})=>{const target=media?savedTarget(entry,media):null;const progress=isProgress(entry.value)?entry.value:null;const poster=art(media?.Poster);return <View style={[shell.section,{flexDirection:"row",alignItems:"center",gap:px(14),padding:px(10)}]} key={entry.item+":"+entry.revision}>
 {poster?<Image source={{uri:poster}} style={{width:px(55),height:px(82),borderRadius:px(6)}} resizeMode="cover"/>:null}
 <View style={{flex:1,gap:px(5)}}><Text numberOfLines={2} style={[shell.cardTitle,{fontSize:px(17)}]}>{target?.title??"Saved title metadata unavailable"}</Text><Text style={[s.muted,{fontSize:px(13)}]}>{progress?Math.floor(progress.position/60)+" / "+Math.ceil(progress.duration/60)+" min":""}</Text>{progress?<View style={{height:px(4),width:"80%",backgroundColor:color.line,borderRadius:px(3)}}><View style={{height:"100%",width:Math.min(100,100*progress.position/progress.duration)+"%",backgroundColor:color.purple,borderRadius:px(3)}}/></View>:null}</View>
 {target?<FocusButton label={progress?.completed?"Watch again":"Resume"} disabled={!adultPlayback(profile)} onPress={()=>onWatch(target)}/>:null}</View>;})}
 {more&&!busy?<FocusButton label="More saved titles" onPress={()=>void load(cursor,kind)}/>:null}{error?<FocusButton label="Retry history" onPress={()=>void load(0,kind)}/>:null}
 </ScrollView>;
}
export function Sources({client,profile,target,origin,onBack,onPlay}:{target:PlaybackTarget;origin:string;onBack:()=>void;onPlay:(source:string|Transport)=>void}&ScreenProps){
 const [catalog,setCatalog]=useState<TVSourceCatalog|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState(""),[retry,setRetry]=useState(0),[order,setOrder]=useState<SourceOrder>("balanced");
 const l=useTVLayout(),px=usePx();
 useEffect(()=>{const controller=new AbortController();setBusy(true);setError("");setCatalog(null);
  void (playbackAvailable?nativeCatalog(client,profile,target,fetchStreams,controller.signal):loadTVSourceCatalog(client,profile,target,origin,controller.signal)).then(result=>{if(!controller.signal.aborted)setCatalog(result);})
   .catch(()=>{if(!controller.signal.aborted)setError("Configured sources could not be checked.");})
   .finally(()=>{if(!controller.signal.aborted)setBusy(false);});
  return()=>controller.abort();
 },[client,profile.id,profile.system_kind,profile.max_age,target.item,target.imdb,origin,retry]);
 const providers=catalog?.providers??[],sources=catalog?.sources??[],usable=rankSources(sources.filter(row=>!!row.url||!!row.play),order);
 const blocked=sources.filter(row=>!row.url&&!row.play);
 const [peerEnabled,setPeerEnabled]=useState(false);
 useEffect(()=>{let live=true;hasPeerConsent(profile.id).then(value=>{if(live)setPeerEnabled(value);}).catch(()=>{});return()=>{live=false;};},[profile.id]);
 async function enablePeer(){try{if(!(await grantPeerConsent(profile.id)))throw Error("missing profile");setPeerEnabled(true);setError("");return true;}catch{setError("P2P preference could not be saved. Check secure storage and retry.");return false;}}
 async function select(row:MobileSource){
  if(!adultPlayback(profile)||(!row.play&&!row.url))return;
  if(row.play){
   if(row.play.kind==="torrent"){
    if(!playbackAvailable)return;
    if(!peerEnabled){await enablePeer();return;}
    onPlay(row.play);
   }else onPlay(row.play);
   return;
  }
  if(!row.url||!origin)return;
  try{onPlay(canPlayTVSource(row.url,origin,profile,true));}
  catch{setError("Source is not authorized for this TV client.");}
 }
 const message=catalog?.state==="restricted"?"Playback is restricted for this profile.":catalog?.state==="no-providers"?"No enabled providers are configured for this profile.":catalog?.state==="no-results"?"Enabled providers returned no direct files or source information for this title.":catalog?.state==="unavailable"?"Source discovery was unavailable. Retry; this does not mean the title has no sources.":catalog?.state==="partially-unavailable"?"Some provider lookups failed. Available results are shown below.":null;
 return <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[shell.body,{paddingHorizontal:l.gutter,paddingVertical:px(12),gap:px(12)}]}><View style={shell.row}><FocusButton label="‹ Title" onPress={onBack} preferred={!usable.length}/></View><Heading title="Watch Now" sub={target.title}/>
 <Text style={s.muted}>Enabled providers on this profile</Text>
 <View style={shell.row}>{providers.map((p,i)=><View key={p.name+"-"+i} style={{backgroundColor:color.panel2,padding:px(8),borderRadius:px(7)}}><Text style={[s.action,{fontSize:px(14)}]}>{p.name}</Text>{p.desktopConfigRequired||p.desktopOnlyPlatform?<Text style={shell.muted}>Desktop configuration / compatibility</Text>:null}</View>)}</View>
 <Message text={error}/>{busy?<Loading label="Checking configured provider results…"/>:null}
 {message?<Text style={s.muted}>{message}</Text>:null}
 {!origin&&!playbackAvailable?<Text style={s.muted}>This build requires a configured authorized HTTPS media origin. Use the native TV build for compatible installed providers.</Text>:null}
 {usable.length?<>
  <View style={[shell.row,{justifyContent:"space-between",alignItems:"center"}]}><Text style={[shell.cardTitle,{fontSize:px(25)}]}>Choose a source · {usable.length}</Text>
   <View style={shell.row}>{([{id:"balanced",label:"Balanced"},{id:"peers",label:"Most reported peers"},{id:"quality",label:"Highest quality"}] as const).map(mode=><FocusButton key={mode.id} label={mode.label} active={order===mode.id} onPress={()=>setOrder(mode.id)} style={{minHeight:px(34),paddingVertical:px(4)}}/>)}</View>
  </View>
  <View style={{backgroundColor:"#151923",borderColor:color.line,borderWidth:1,borderRadius:px(10),padding:px(10),gap:px(3)}}>
   <Text style={{color:color.ink,fontWeight:"700",fontSize:px(14)}}>Play authorized media</Text>
   <Text style={{color:color.muted,fontSize:px(12),lineHeight:px(17)}}>Selecting a Play action confirms you own or have permission to access that media. Quality and peer counts are provider claims; playback is verified on open.</Text>
  </View>
  {usable.some(row=>row.play?.kind==="torrent")&&!peerEnabled?<View style={{backgroundColor:color.panel2,borderColor:color.line,borderWidth:1,borderRadius:px(10),padding:px(10),gap:px(6)}}>
   <Text style={{color:color.ink,fontWeight:"700",fontSize:px(15)}}>P2P playback is off</Text>
   <Text style={{color:color.muted,fontSize:px(12),lineHeight:px(17)}}>Enabling connects directly to peers and trackers, can expose your IP address, may upload pieces while a session is active and caches media locally. Use only authorized distributions. This preference is remembered until you disable it in About.</Text>
   <FocusButton label="Enable P2P playback" preferred onPress={()=>void enablePeer()} style={{alignSelf:"flex-start"}}/>
  </View>:null}
  {usable.map((row,i)=>{const stats=sourceStats(row);const blockedP2p=row.play?.kind==="torrent"&&!peerEnabled;return <FocusButton key={row.key} preferred={i===0&&!blockedP2p} disabled={blockedP2p} label={blockedP2p?"Enable P2P above · "+privateLabel(row.name,"Source candidate"):"Play authorized media · "+privateLabel(row.name,"Source candidate")+" · "+row.provider} onPress={()=>void select(row)} style={{alignSelf:"stretch",maxWidth:"100%",padding:px(12),backgroundColor:color.panel}}>
    <View style={{flexDirection:"row",alignItems:"center",gap:px(10)}}>
     <View style={{minWidth:px(68),alignItems:"center",justifyContent:"center",backgroundColor:"#26203a",borderRadius:px(8),padding:px(8)}}><Text style={{color:color.soft,fontWeight:"900",fontSize:px(17)}}>{stats.resolution?stats.resolution>=2160?(stats.resolution===4320?"8K":"4K"):stats.resolution+"p":"AUTO"}</Text></View>
     <View style={{flex:1,gap:px(3)}}><Text numberOfLines={1} style={[s.action,{fontSize:px(17)}]}>{privateLabel(row.name,"Source candidate")} · {row.provider}</Text>
      <Text numberOfLines={1} style={{color:color.soft,fontSize:px(12),fontWeight:"700"}}>{[row.play?.kind==="torrent"?"BitTorrent":"HTTPS",stats.peers!==null?stats.peers+" reported peers":null,stats.size].filter(Boolean).join(" · ")}</Text>
      {row.detail?<Text numberOfLines={2} style={{color:color.muted,fontSize:px(12),lineHeight:px(16)}}>{row.detail}</Text>:null}
     </View><Text style={{fontWeight:"800",color:color.ink,fontSize:px(14)}}>▶ Play authorized</Text>
    </View>
   </FocusButton>;})}
 </>:null}
 {blocked.length?<Heading title="Other provider results"/>:null}
 {blocked.map(row=><View style={shell.section} key={row.key}><Text numberOfLines={2} style={[s.action,{fontSize:px(16)}]}>{row.name} · {row.provider}</Text><Text style={s.muted}>{row.reason||"Desktop-only source."}</Text></View>)}
 {!busy&&!usable.length&&origin&&!playbackAvailable&&sources.length>0?<Text style={s.muted}>No compatible, authorized direct HTTPS MP4 source. Unsupported formats, torrents and external hosts remain desktop-only.</Text>:null}
 {!busy&&(!!error||!usable.length||catalog?.state==="partially-unavailable")?<FocusButton label="Retry configured sources" onPress={()=>setRetry(n=>n+1)} style={{alignSelf:"flex-start"}}/>:null}
 </ScrollView>;
}
