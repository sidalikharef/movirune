/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useEffect,useRef,useState} from "react";
import {Alert,Image,ScrollView,Text,View,StyleSheet,useWindowDimensions} from "react-native";
import type {Client} from "./shared/api";
import {art,mediaIdentity,isProgress,type Profile,type Media,type Chapter,type PlaybackTarget,type Entry} from "./shared/contracts";
import {catalogueRequests,combinePages,appendUnique,categories,type Category} from "./shared/browse";
import {initialSeason,episodeGroups} from "./shared/episodes";
import {adultPlayback,visibleMedia,privateLabel,authorizedTVSources,configuredProviders,targetQuery,canPlayTVSource,savedTarget,tvFocus} from "./tv-policy";
import type {MobileSource} from "./shared/sources";
import {FocusButton,Field,Heading,Loading,Message,color,s} from "./TVUI";

const today=()=>new Date().toISOString().slice(0,10);
const shell=StyleSheet.create({body:{padding:22,gap:18},row:{flexDirection:"row",gap:10,flexWrap:"wrap",alignItems:"center"},grid:{flexDirection:"row",flexWrap:"wrap",gap:14},card:{padding:5,alignItems:"stretch",gap:6,backgroundColor:color.panel},poster:{width:"100%",aspectRatio:2/3,backgroundColor:color.panel2,borderRadius:7},cardTitle:{color:color.ink,fontSize:18,fontWeight:"700",lineHeight:23},muted:{color:color.muted,fontSize:16},detail:{flexDirection:"row",gap:30},heroImage:{width:215,aspectRatio:2/3,borderRadius:12,backgroundColor:color.panel},section:{gap:10,backgroundColor:color.panel,padding:15,borderRadius:12}});
function Poster({media}:{media:Media}){const url=art(media.Poster);return url?<Image source={{uri:url}} style={shell.poster} resizeMode="cover" fadeDuration={0} accessibilityLabel={media.Name}/>:<View style={[shell.poster,{alignItems:"center",justifyContent:"center"}]}><Text style={s.muted}>MOVIRUNE</Text></View>;}
function MediaGrid({items,onChoose,remembered,onRemember}:{items:Media[];onChoose:(m:Media)=>void;remembered?:string;onRemember:(id:string)=>void}){
 const {width}=useWindowDimensions(),spacing=tvFocus.spacing(width),cols=width>=1200?6:width>=900?5:4,cardWidth=Math.floor((width-spacing*2-44-(cols-1)*14)/cols);
 const preferred=tvFocus.restore(remembered,items.map(x=>x.id),items[0]?.id??"");
 return <View style={shell.grid}>{items.map(m=><FocusButton key={m.id} label={m.Name} preferred={m.id===preferred} onFocus={()=>onRemember(m.id)} onPress={()=>onChoose(m)} style={[shell.card,{width:Math.max(140,cardWidth)}]}><Poster media={m}/><Text numberOfLines={2} style={shell.cardTitle}>{m.Name}</Text><Text style={shell.muted}>{m.Date?.slice(0,4)||"—"}{m.Anime?" · Anime":""}</Text></FocusButton>)}</View>;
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
 const heading=search?"Search":category==="all"?"Discover":categories.find(c=>c.id===category)?.label??"Browse";
 function submit(){if(busy||!input.trim())return;const q=input.trim().slice(0,100);setQuery(q);setItems([]);fetchPage(1,q,filter);}
 return <ScrollView contentContainerStyle={shell.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
  <Heading title={heading} sub={search?"Find a title with the TV keyboard.":"Explore your profile’s catalogue."}/>
  {search?<><View style={shell.row}><Field value={input} onChangeText={setInput} onSubmitEditing={submit} placeholder="Search titles" maxLength={100} returnKeyType="search" style={{flex:1,minWidth:320}}/><FocusButton label="Search" onPress={submit} disabled={busy||!input.trim()}/></View>
   <View style={shell.row}>{categories.map(c=><FocusButton key={c.id} label={c.label} active={filter===c.id} onPress={()=>{setFilter(c.id);setItems([]);fetchPage(1,query,c.id);}} disabled={busy}/>)}</View></>:null}
  <Message text={error}/>{busy?<Loading/>:null}
  {!busy&&!error&&!items.length?<Text style={s.muted}>{search&&!query?"Enter a title to search.":"No matching titles."}</Text>:null}
  <MediaGrid items={items} onChoose={onChoose} remembered={remembered} onRemember={onRemember}/>
  {more&&!busy?<FocusButton label="More titles" onPress={()=>fetchPage(page+1,query,filter)}/>:null}
  {error?<FocusButton label="Retry catalogue" onPress={()=>fetchPage(1,query,filter)}/>:null}
 </ScrollView>;
}
export function Detail({client,profile,media,onBack,onWatch}:{media:Media;onBack:()=>void;onWatch:(target:PlaybackTarget)=>void}&ScreenProps){
 const [detail,setDetail]=useState(media),[verified,setVerified]=useState(false),[seasons,setSeasons]=useState<Chapter[]>([]),[season,setSeason]=useState<number|null>(null),[episodes,setEpisodes]=useState<Chapter[]>([]),[busy,setBusy]=useState(true),[episodeBusy,setEpisodeBusy]=useState(false),[error,setError]=useState(""),[refresh,setRefresh]=useState(0);
 const id=mediaIdentity(media.id);
 useEffect(()=>{const controller=new AbortController();setVerified(false);setBusy(true);setError("");setEpisodes([]);setSeasons([]);setSeason(null);
  if(!id){setBusy(false);setError("Invalid title.");return;}
  void client.discovery(profile.id,{kind:id.kind,feed:"details",id:id.id,page:1,language:"en"},controller.signal).then(res=>{
   if(controller.signal.aborted)return;const actual=visibleMedia(res.Items).find(m=>m.id===id.parent);if(!actual)throw Error("Title no longer authorized.");setDetail(actual);setVerified(true);const ss=Array.isArray(actual.Seasons)?actual.Seasons.filter(v=>Number.isInteger(v.Season)&&v.Season>=0&&v.Season<=999):[];setSeasons(ss);setSeason(id.kind==="tv"?initialSeason(ss,today()):null);
  }).catch(()=>{if(!controller.signal.aborted)setError("Title details unavailable.");}).finally(()=>{if(!controller.signal.aborted)setBusy(false);});return()=>controller.abort();},[client,profile.id,media.id,refresh]);
 useEffect(()=>{if(!verified||id?.kind!=="tv"||season===null)return;const controller=new AbortController();setEpisodes([]);setEpisodeBusy(true);setError("");
  void client.discovery(profile.id,{kind:"tv",feed:"details",id:id.id,season,page:1,language:"en"},controller.signal).then(result=>{
   if(controller.signal.aborted)return;const actual=visibleMedia(result.Items).find(m=>m.id===id.parent);if(!actual)throw Error("Episode details unavailable.");setEpisodes(Array.isArray(actual.Episodes)?actual.Episodes.filter(e=>e.Season===season):[]);
  }).catch(()=>{if(!controller.signal.aborted)setError("Episode list unavailable.");}).finally(()=>{if(!controller.signal.aborted)setEpisodeBusy(false);});return()=>controller.abort();},[client,profile.id,media.id,season,verified]);
 const groups=episodeGroups(episodes,today()),poster=art(detail.Poster,"w780"),canPlay=adultPlayback(profile)&&verified&&!busy;
 const watch=(ep?:Chapter)=>{if(!canPlay)return;if(id?.kind==="tv"){if(!ep||!groups.released.some(e=>e.ID===ep.ID))return;onWatch({item:id.parent+":s"+ep.Season+":e"+ep.Number,series:id.parent,title:detail.Name+" · S"+ep.Season+" E"+ep.Number,imdb:detail.IMDB});}else if(id?.kind==="movie"&&(!detail.Date||detail.Date<=today()))onWatch({item:detail.id,title:detail.Name,imdb:detail.IMDB});};
 return <ScrollView contentContainerStyle={shell.body} showsVerticalScrollIndicator={false}>
  <View style={shell.row}><FocusButton label="‹ Catalogue" onPress={onBack} preferred/></View>
  <View style={shell.detail}>{poster?<Image source={{uri:poster}} style={shell.heroImage} resizeMode="cover"/>:<View style={shell.heroImage}/>}<View style={{flex:1,gap:15}}><Heading title={detail.Name} sub={[detail.Date?.slice(0,4),detail.Language,detail.Runtime?detail.Runtime+" min":null].filter(Boolean).join(" · ")}/><Text style={s.muted}>{detail.Overview||"No overview recorded."}</Text><Text style={s.muted}>{detail.Genres?.slice(0,5).join(" · ")}</Text>
   {id?.kind==="movie"?<FocusButton label="Watch Now" disabled={!canPlay||!!detail.Date&&detail.Date>today()} onPress={()=>watch()}/>:null}{!adultPlayback(profile)?<Text style={s.muted}>Playback and provider access are restricted on this profile.</Text>:null}</View></View>
  <Message text={error}/>{busy?<Loading label="Loading title details…"/>:null}{error?<FocusButton label="Retry title" onPress={()=>setRefresh(n=>n+1)}/>:null}
  {id?.kind==="tv"&&verified?<><Heading title="Seasons"/><View style={shell.row}>{seasons.map(s=> <FocusButton key={s.Season} label={"Season "+s.Season} active={season===s.Season} onPress={()=>setSeason(s.Season)}/>)}</View>{episodeBusy?<Loading label="Loading episodes…"/>:null}
   {groups.released.length>0?<FocusButton label="Watch Now · first released episode" disabled={!canPlay||episodeBusy} onPress={()=>watch(groups.released[0])}/>:<Text style={s.muted}>{episodeBusy?"":"No released episodes."}</Text>}
   {groups.released.map(e=><FocusButton key={e.ID} label={"S"+e.Season+" E"+e.Number+" · "+e.Name} disabled={!canPlay||episodeBusy} onPress={()=>watch(e)}/>)}
   {groups.next?<Text style={s.muted}>Next episode: E{groups.next.Number} · {groups.next.Date}</Text>:null}</>:null}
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
 return <ScrollView contentContainerStyle={shell.body}><Heading title="Library" sub="Continue from your saved progress or review watch history."/><View style={shell.row}>{(["continue","history"] as const).map(v=><FocusButton key={v} label={v==="continue"?"Continue Watching":"History"} active={kind===v} onPress={()=>setKind(v)} preferred={v===kind}/>)}</View>
 <Message text={error}/>{busy?<Loading label="Loading saved history…"/>:null}{!busy&&!rows.length&&!error?<Text style={s.muted}>No saved items.</Text>:null}
 {rows.map(({entry,media})=>{const target=media?savedTarget(entry,media):null;const progress=isProgress(entry.value)?entry.value:null;return <View style={shell.section} key={entry.item+":"+entry.revision}><Text style={shell.cardTitle}>{target?.title??"Saved title metadata unavailable"}</Text><Text style={s.muted}>{progress?Math.floor(progress.position/60)+" / "+Math.ceil(progress.duration/60)+" min":""}</Text>{target?<FocusButton label={progress?.completed?"Watch again":"Resume"} disabled={!adultPlayback(profile)} onPress={()=>onWatch(target)}/>:null}</View>;})}
 {more&&!busy?<FocusButton label="More saved titles" onPress={()=>void load(cursor,kind)}/>:null}{error?<FocusButton label="Retry history" onPress={()=>void load(0,kind)}/>:null}
 </ScrollView>;
}
export function Sources({client,profile,target,origin,onBack,onPlay}:{target:PlaybackTarget;origin:string;onBack:()=>void;onPlay:(url:string)=>void}&ScreenProps){
 const [providers,setProviders]=useState<ReturnType<typeof configuredProviders>>([]),[sources,setSources]=useState<MobileSource[]>([]),[busy,setBusy]=useState(true),[error,setError]=useState(""),[retry,setRetry]=useState(0);
 useEffect(()=>{const controller=new AbortController();setBusy(true);setError("");setSources([]);setProviders([]);if(!adultPlayback(profile)){setBusy(false);return;}
  void (async()=>{const raw=await client.addons(profile.id,controller.signal);if(controller.signal.aborted)return;const installed=configuredProviders(raw,profile);setProviders(installed);if(!installed.length||!origin)return;const query=targetQuery(target);if(!query)throw Error("Choose an actual movie or released episode.");let available:MobileSource[]=[];
   for(const id of query.ids){const rows=await client.streams(profile.id,query.type,id,controller.signal);if(controller.signal.aborted)return;const parsed=authorizedTVSources(rows,origin,profile);if(parsed.some(s=>s.url)){available=parsed;break;}if(parsed.length&&!available.length)available=parsed;}
   if(!controller.signal.aborted)setSources(available);
  })().catch(()=>{if(!controller.signal.aborted)setError("Configured sources unavailable. Check your account on desktop.");}).finally(()=>{if(!controller.signal.aborted)setBusy(false);});
  return()=>controller.abort();
 },[client,profile.id,profile.system_kind,profile.max_age,target.item,target.imdb,origin,retry]);
 const usable=sources.filter(s=>!!s.url);
 function select(row:MobileSource){if(!row.url||!adultPlayback(profile)||!origin)return;const url=row.url;Alert.alert("Authorized media only","Play only a file that you own or have permission to view from the operator-configured media origin.",[{text:"Cancel",style:"cancel"},{text:"Play authorized file",onPress:()=>{try{onPlay(canPlayTVSource(url,origin,profile,true));}catch{setError("Source is not authorized for this TV client.");}}}]);}
 return <ScrollView contentContainerStyle={shell.body}><FocusButton label="‹ Title" onPress={onBack} preferred/><Heading title="Watch Now" sub={target.title}/><Text style={s.muted}>Your profile’s enabled providers. Technical and add-on configuration stays on desktop.</Text>
 <View style={shell.row}>{providers.map((p,i)=><View key={p.name+"-"+i} style={{backgroundColor:color.panel2,padding:10,borderRadius:8}}><Text style={s.action}>{p.name}</Text>{p.desktopConfigRequired||p.desktopOnlyPlatform?<Text style={shell.muted}>Desktop configuration / compatibility</Text>:null}</View>)}</View>
 <Message text={error}/>{busy?<Loading label="Checking authorized sources…"/>:null}
 {!origin?<Text style={s.muted}>No operator-owned TV media origin configured. External source playback is unavailable. The original local player test is in your profile menu.</Text>:null}
 {usable.map(row=><FocusButton key={row.key} label={privateLabel(row.name,"Authorized source")+" · "+row.provider} onPress={()=>select(row)}/>)}
 {sources.filter(row=>!row.url).map(row=><View style={shell.section} key={row.key}><Text style={s.action}>{row.name}</Text><Text style={s.muted}>{row.reason||"Desktop-only source."}</Text></View>)}
 {!busy&&!usable.length&&origin?<Text style={s.muted}>No compatible, authorized direct HTTPS MP4 source. Unsupported formats, torrents and external hosts remain desktop-only.</Text>:null}
 {error?<FocusButton label="Retry configured sources" onPress={()=>setRetry(n=>n+1)}/>:null}
 </ScrollView>;
}
