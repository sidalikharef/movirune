/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useCallback,useEffect,useMemo,useRef,useState} from "react";
import {Image,ScrollView,StyleSheet,Text,View} from "react-native";
import type {Client} from "./shared/api";
import {art,isProgress,mediaIdentity,type CalendarEvent,type CalendarPayload,type Entry,type Media,type NotificationItem,type NotificationPreferences,type NotificationsPayload,type Profile,type PlaybackTarget} from "./shared/contracts";
import {calendarStatus,formatTrackedTime,librarySections,libraryStatistics,notificationKindLabel,sectionEntries,type LibrarySection} from "./shared/library";
import {adultPlayback,savedTarget,visibleMedia} from "./tv-policy";
import {FocusButton,Heading,Loading,Message,color,s,useTVLayout,usePx} from "./TVUI";

const errorText=(e:unknown)=>e instanceof Error?e.message:"Something went wrong.";
const dateKey=(date:Date)=>{const pad=(n:number)=>String(n).padStart(2,"0");return date.getFullYear()+"-"+pad(date.getMonth()+1)+"-"+pad(date.getDate());};
const addDays=(date:Date,days:number)=>{const next=new Date(date);next.setDate(next.getDate()+days);return next;};
function entryTitle(entry:Entry,metadata:Record<string,Media>){
 const parsed=mediaIdentity(entry.item);const media=parsed?metadata[parsed.parent]:undefined;
 if(media?.Name)return media.Name;
 if(entry.value&&typeof entry.value==="object"&&"name" in entry.value&&typeof (entry.value as {name?:unknown}).name==="string"&&(entry.value as {name:string}).name.trim())return (entry.value as {name:string}).name;
 return parsed?(parsed.kind==="movie"?"Movie ":"Series ")+parsed.id:"Saved title";
}
function noticeTitle(item:NotificationItem){return item.payload.name||item.payload.title||(item.kind==="security"?"New device signed in":notificationKindLabel(item.kind));}
function noticeBody(item:NotificationItem){
 if(item.kind==="security")return [item.payload.device,item.payload.title].filter(Boolean).join(" · ")||"Review authorized devices and sessions.";
 const episode=item.payload.season!=null&&item.payload.episode!=null?"S"+item.payload.season+" E"+item.payload.episode:"";
 return [notificationKindLabel(item.kind),episode,item.payload.episodeName,item.releaseDate].filter(Boolean).join(" · ");
}
function formatDate(value:string){const date=new Date(value);if(!Number.isFinite(date.getTime()))return value;try{return new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}).format(date);}catch{return value;}}

export function TVLibrary({client,profile,onWatch,onOpen}:{client:Client;profile:Profile;onWatch:(target:PlaybackTarget)=>void;onOpen:(media:Media)=>void}){
 const l=useTVLayout(),px=usePx();
 const kids=profile.system_kind==="kids",canPlay=adultPlayback(profile);
 const [section,setSection]=useState<LibrarySection>("continue");
 const [entries,setEntries]=useState<Entry[]>([]),[entriesLoading,setEntriesLoading]=useState(true),[entriesError,setEntriesError]=useState(""),[retry,setRetry]=useState(0);
 const [metadata,setMetadata]=useState<Record<string,Media>>({});
 const hydrated=useRef(new Set<string>());
 useEffect(()=>{
  let live=true;const controller=new AbortController();
  if(kids){setEntries([]);setEntriesLoading(false);return()=>controller.abort();}
  setEntriesLoading(true);setEntriesError("");
  client.entries(profile.id,"sync").then(data=>{if(!live||controller.signal.aborted)return;setEntries(data);setEntriesLoading(false);})
   .catch(e=>{if(live&&!controller.signal.aborted){setEntriesError(errorText(e));setEntriesLoading(false);}});
  return()=>{live=false;controller.abort();};
 },[client,profile.id,kids,retry]);
 useEffect(()=>{
  if(kids)return;
  const parents=[...new Set(entries.filter(entry=>entry.value!==null&&["progress","watchlist","favorite"].includes(entry.kind)).map(entry=>mediaIdentity(entry.item)?.parent).filter((id):id is string=>!!id))].filter(id=>!hydrated.current.has(id)).slice(0,40);
  if(!parents.length)return;const controller=new AbortController();let live=true;for(const id of parents)hydrated.current.add(id);
  const worker=async()=>{while(live&&!controller.signal.aborted){const parent=parents.shift();if(!parent)return;const parsed=mediaIdentity(parent);if(!parsed)continue;try{const result=await client.discovery(profile.id,{kind:parsed.kind,feed:"details",id:parsed.id,page:1,language:"en"},controller.signal);const media=visibleMedia(result.Items).find(item=>item.id===parent);if(live&&media)setMetadata(old=>({...old,[parent]:media}));}catch{/* keep fallback */}}};
  void Promise.all([worker(),worker(),worker(),worker()]);
  return()=>{live=false;controller.abort();};
 },[client,profile.id,entries,kids]);
 return <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{paddingHorizontal:l.gutter,paddingVertical:px(13),gap:px(12)}}>
  <Heading title="Library" sub="Continue watching, saved titles, releases and updates on the big screen."/>
  <View style={st.tabs}>{librarySections.map(item=><FocusButton key={item.id} label={item.label} active={section===item.id} preferred={section===item.id} onPress={()=>setSection(item.id)} style={{minHeight:px(34),paddingVertical:px(4)}}/>)}</View>
  <Message text={entriesError}/>
  {section==="calendar"?<CalendarPanel client={client} profile={profile} onOpen={onOpen}/>:
   section==="notifications"?<NotificationsPanel client={client} profile={profile} onOpen={onOpen}/>:
   section==="statistics"?<StatisticsPanel entries={entries} metadata={metadata} loading={entriesLoading}/>:
   <EntriesPanel section={section} entries={entries} metadata={metadata} loading={entriesLoading} kids={kids} canPlay={canPlay} onWatch={onWatch} onOpen={onOpen}/>}
  <FocusButton label="Refresh library" onPress={()=>setRetry(n=>n+1)} style={{alignSelf:"flex-start",minHeight:px(34),paddingVertical:px(4)}}/>
 </ScrollView>;
}

function EntriesPanel({section,entries,metadata,loading,kids,canPlay,onWatch,onOpen}:{section:LibrarySection;entries:Entry[];metadata:Record<string,Media>;loading:boolean;kids:boolean;canPlay:boolean;onWatch:(target:PlaybackTarget)=>void;onOpen:(media:Media)=>void}){
 const px=usePx();
 const rows=useMemo(()=>sectionEntries(entries,section),[entries,section]);
 const copy=section==="continue"?"Continue Watching":section==="watchlist"?"Watchlist":section==="favorites"?"Favorites":"History";
 if(kids)return <Text style={s.muted}>Playback history is protected in Kids mode.</Text>;
 if(loading&&!entries.length)return <Loading label="Loading your library…"/>;
 if(!rows.length)return <Text style={s.muted}>{section==="continue"?"Nothing in progress. Start a title from Home or Discover.":section==="watchlist"?"Nothing saved yet. Add titles from their details page.":section==="favorites"?"No favorites yet.":"No viewing history yet."}</Text>;
 return <View style={{gap:px(8)}}>
  <Text style={{color:color.ink,fontSize:px(21),fontWeight:"800"}}>{copy} · {rows.length}</Text>
  {rows.slice(0,80).map((entry,index)=>{
   const parsed=mediaIdentity(entry.item)!;const media=metadata[parsed.parent]??null;const progress=isProgress(entry.value)?entry.value:null;
   const target=media&&progress?savedTarget(entry,media):null;const poster=art(media?.Poster);const title=entryTitle(entry,metadata);
   return <FocusButton key={entry.kind+":"+entry.item+":"+entry.revision} preferred={index===0} label={(progress&&!progress.completed?"Resume ":"Open ")+title}
    disabled={(progress&&!progress.completed)?!canPlay||!target:!media}
    onPress={()=>{if(progress&&!progress.completed){if(target)onWatch(target);}else if(media)onOpen(media);}}
    style={{alignItems:"stretch",padding:px(9),backgroundColor:color.panel}}>
    <View style={{flexDirection:"row",alignItems:"center",gap:px(12)}}>
     {poster?<Image source={{uri:poster}} style={{width:px(50),height:px(75),borderRadius:px(6)}} resizeMode="cover" fadeDuration={0}/>:<View style={{width:px(50),height:px(75),borderRadius:px(6),backgroundColor:color.panel2,justifyContent:"center",alignItems:"center"}}><Text style={{color:color.soft,fontSize:px(11),fontWeight:"800"}}>{parsed.kind==="movie"?"FILM":"TV"}</Text></View>}
     <View style={{flex:1,gap:px(4)}}><Text numberOfLines={2} style={{color:color.ink,fontSize:px(17),fontWeight:"700"}}>{title}</Text><Text style={{color:color.muted,fontSize:px(13)}}>{parsed.kind==="movie"?"Movie":"Series"}{parsed.episode!=null?" · S"+parsed.season+" E"+parsed.episode:""}</Text>
      {progress?<><View style={{height:px(5),backgroundColor:color.line,borderRadius:px(4),overflow:"hidden"}}><View style={{height:"100%",width:Math.min(100,Math.round(progress.position/Math.max(1,progress.duration)*100))+"%",backgroundColor:color.purple}}/></View><Text style={{color:color.muted,fontSize:px(12)}}>{progress.completed?"Watched":Math.floor(progress.position/60)+" min watched · "+Math.max(0,Math.ceil((progress.duration-progress.position)/60))+" min left"}</Text></>:<Text style={{color:color.muted,fontSize:px(12)}}>{section==="favorites"?"Favorite title":"Saved for later"}</Text>}
     </View>
     <Text style={{color:color.soft,fontSize:px(14),fontWeight:"800"}}>{progress&&!progress.completed?"▶ Resume":media?"Details ›":"Loading…"}</Text>
    </View>
   </FocusButton>;
  })}
 </View>;
}

function CalendarPanel({client,profile,onOpen}:{client:Client;profile:Profile;onOpen:(media:Media)=>void}){
 const px=usePx();const [range,setRange]=useState<"week"|"month">("week");
 const [data,setData]=useState<CalendarPayload|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(""),[retry,setRetry]=useState(0);
 useEffect(()=>{const controller=new AbortController();let live=true;setLoading(true);setError("");const now=new Date();
  client.calendar(profile.id,{from:dateKey(now),to:dateKey(addDays(now,range==="week"?7:30)),language:"en",locale:"en"},controller.signal).then(payload=>{if(!live||controller.signal.aborted)return;if(!Array.isArray(payload.events))throw new Error("Invalid calendar response.");setData(payload);setLoading(false);}).catch(e=>{if(live&&!controller.signal.aborted){setError(errorText(e));setLoading(false);}});
  return()=>{live=false;controller.abort();};
 },[client,profile.id,range,retry]);
 const events=data?.events??[];
 return <View style={{gap:px(10)}}>
  <View style={{flexDirection:"row",alignItems:"center",gap:px(10),flexWrap:"wrap"}}><Text style={{color:color.ink,fontSize:px(22),fontWeight:"800"}}>Release calendar</Text>{(["week","month"] as const).map(value=><FocusButton key={value} label={value==="week"?"This week":"Next 30 days"} active={range===value} onPress={()=>setRange(value)} style={{minHeight:px(32),paddingVertical:px(3)}}/>)}</View>
  {data?<Text style={s.muted}>{data.from} → {data.to} · release dates only; not streaming availability.</Text>:null}
  <Message text={error}/>{loading&&!data?<Loading label="Loading real release dates…"/>:null}
  {!loading&&!error&&!events.length?<Text style={s.muted}>No upcoming dates. Follow series or save movies to see releases here.</Text>:null}
  {events.slice(0,80).map((event:CalendarEvent,index)=>{const media=event.media;const poster=art(media?.Poster);const artUrl=art(media?.Backdrop,"w780")??poster;return <FocusButton key={event.id} preferred={index===0} label={"Open details for "+media.Name} disabled={!media} onPress={()=>onOpen(media)} style={{alignItems:"stretch",padding:px(9),backgroundColor:color.panel}}>
   <View style={{flexDirection:"row",alignItems:"center",gap:px(12)}}>{artUrl?<Image source={{uri:artUrl}} style={{width:px(108),height:px(61),borderRadius:px(7)}} resizeMode="cover" fadeDuration={0}/>:null}<View style={{flex:1,gap:px(3)}}><Text style={{color:color.soft,fontSize:px(12),fontWeight:"800"}}>{event.date||"Date unavailable"}</Text><Text numberOfLines={2} style={{color:color.ink,fontSize:px(17),fontWeight:"700"}}>{media?.Name||"Untitled"}</Text>{event.episode?<Text style={{color:color.muted,fontSize:px(13)}}>S{event.episode.Season} E{event.episode.Number}{event.episode.Name?" · "+event.episode.Name:""}</Text>:null}<Text style={{color:"#86efac",fontSize:px(12),fontWeight:"700"}}>{calendarStatus(event)}</Text></View><Text style={{color:color.soft,fontSize:px(14),fontWeight:"800"}}>Details ›</Text></View>
  </FocusButton>;})}
  {data&&events.length>0?<FocusButton label="Refresh calendar" onPress={()=>setRetry(n=>n+1)} style={{alignSelf:"flex-start",minHeight:px(32),paddingVertical:px(3)}}/>:null}
 </View>;
}

function NotificationsPanel({client,profile,onOpen}:{client:Client;profile:Profile;onOpen:(media:Media)=>void}){
 const px=usePx();const [data,setData]=useState<NotificationsPayload|null>(null),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(""),[retry,setRetry]=useState(0);
 useEffect(()=>{const controller=new AbortController();let live=true;setLoading(true);setError("");
  client.notifications(profile.id,{language:"en",locale:"en"},controller.signal).then(payload=>{if(!live||controller.signal.aborted)return;if(!Array.isArray(payload.notifications))throw new Error("Invalid notifications response.");setData(payload);setLoading(false);}).catch(e=>{if(live&&!controller.signal.aborted){setError(errorText(e));setLoading(false);}});
  return()=>{live=false;controller.abort();};
 },[client,profile.id,retry]);
 async function savePreferences(preferences:NotificationPreferences){if(!data)return;setBusy(true);setError("");try{const response=await client.setNotificationPreferences(profile.id,{...preferences,utcOffsetMinutes:-new Date().getTimezoneOffset()});setData(current=>current?{...current,preferences:response.preferences}:current);}catch(e){setError(errorText(e));}finally{setBusy(false);}}
 async function act(item:NotificationItem,action:"read"|"unread"|"dismiss"){if(!data)return;setBusy(true);setError("");try{await client.notificationAction(profile.id,item.id,action);setData(current=>{if(!current)return current;const notifications=action==="dismiss"?current.notifications.filter(entry=>entry.id!==item.id):current.notifications.map(entry=>entry.id===item.id?{...entry,read:action==="read"}:entry);return {...current,notifications,unread:notifications.filter(entry=>!entry.read).length};});}catch(e){setError(errorText(e));}finally{setBusy(false);}}
 async function markAll(){if(!data)return;setBusy(true);setError("");try{await client.notificationReadAll(profile.id);setData(current=>current?{...current,notifications:current.notifications.map(entry=>({...entry,read:true})),unread:0}:current);}catch(e){setError(errorText(e));}finally{setBusy(false);}}
 async function openItem(item:NotificationItem){if(!item.read)void act(item,"read");if(!item.mediaId)return;const parsed=mediaIdentity(item.mediaId);if(!parsed)return;try{const result=await client.discovery(profile.id,{kind:parsed.kind,feed:"details",id:parsed.id,page:1,language:"en"});const media=visibleMedia(result.Items).find(entry=>entry.id===parsed.parent);if(media)onOpen(media);}catch(e){setError(errorText(e));}}
 const prefs=data?.preferences,items=data?.notifications??[];
 return <View style={{gap:px(10)}}>
  <View style={{flexDirection:"row",alignItems:"center",gap:px(10),flexWrap:"wrap"}}><Text style={{color:color.ink,fontSize:px(22),fontWeight:"800"}}>Notifications{data?" · "+data.unread+" unread":""}</Text><FocusButton label="Mark all read" disabled={busy||!items.some(item=>!item.read)} onPress={()=>void markAll()} style={{minHeight:px(32),paddingVertical:px(3)}}/></View>
  <Message text={error}/>{loading&&!data?<Loading label="Loading notifications…"/>:null}
  {prefs?<View style={{flexDirection:"row",flexWrap:"wrap",gap:px(7)}}>
   <FocusButton label={"Notifications "+(prefs.enabled?"On":"Off")} disabled={busy} active={prefs.enabled} onPress={()=>void savePreferences({...prefs,enabled:!prefs.enabled})} style={{minHeight:px(32),paddingVertical:px(3)}}/>
   <FocusButton label={"New episodes "+(prefs.newEpisodes?"On":"Off")} disabled={busy} active={prefs.newEpisodes} onPress={()=>void savePreferences({...prefs,newEpisodes:!prefs.newEpisodes})} style={{minHeight:px(32),paddingVertical:px(3)}}/>
   <FocusButton label={"Upcoming movies "+(prefs.upcomingMovies?"On":"Off")} disabled={busy} active={prefs.upcomingMovies} onPress={()=>void savePreferences({...prefs,upcomingMovies:!prefs.upcomingMovies})} style={{minHeight:px(32),paddingVertical:px(3)}}/>
   <FocusButton label={"Quiet hours 22–07 "+(prefs.quietStart!==null&&prefs.quietEnd!==null?"On":"Off")} disabled={busy} active={prefs.quietStart!==null&&prefs.quietEnd!==null} onPress={()=>void savePreferences({...prefs,quietStart:prefs.quietStart===null?22:null,quietEnd:prefs.quietEnd===null?7:null})} style={{minHeight:px(32),paddingVertical:px(3)}}/>
  </View>:null}
  {!loading&&!error&&!items.length?<Text style={s.muted}>You're all caught up. New episodes, releases and device security alerts appear here.</Text>:null}
  {items.slice(0,50).map((item,index)=><View key={item.id} style={{padding:px(10),borderRadius:px(10),backgroundColor:color.panel,borderWidth:1,borderColor:color.line,gap:px(6),opacity:item.read?.72:1}}>
   <Text style={{color:color.soft,fontSize:px(12),fontWeight:"800"}}>{notificationKindLabel(item.kind)} · {formatDate(item.createdAt)}</Text>
   <Text style={{color:color.ink,fontSize:px(17),fontWeight:"700"}}>{noticeTitle(item)}</Text>
   <Text style={{color:color.muted,fontSize:px(13),lineHeight:px(18)}}>{noticeBody(item)}</Text>
   <View style={{flexDirection:"row",flexWrap:"wrap",gap:px(6)}}>
    {item.mediaId?<FocusButton label="Open" preferred={index===0} disabled={busy} onPress={()=>void openItem(item)} style={{minHeight:px(30),paddingVertical:px(2)}}/>:null}
    <FocusButton label={item.read?"Mark unread":"Mark read"} disabled={busy} onPress={()=>void act(item,item.read?"unread":"read")} style={{minHeight:px(30),paddingVertical:px(2)}}/>
    <FocusButton label="Dismiss" disabled={busy} onPress={()=>void act(item,"dismiss")} style={{minHeight:px(30),paddingVertical:px(2)}}/>
   </View>
  </View>)}
  <FocusButton label="Refresh notifications" onPress={()=>setRetry(n=>n+1)} style={{alignSelf:"flex-start",minHeight:px(32),paddingVertical:px(3)}}/>
 </View>;
}

function StatisticsPanel({entries,metadata,loading}:{entries:Entry[];metadata:Record<string,Media>;loading:boolean}){
 const px=usePx();const stats=useMemo(()=>libraryStatistics(entries),[entries]);
 const genres=useMemo(()=>{
  const seconds=new Map<string,number>();const parents=new Map<string,{seconds:number;genres:Set<string>}>();
  for(const entry of entries){if(entry.kind!=="progress"||!isProgress(entry.value))continue;const parsed=mediaIdentity(entry.item);if(!parsed)continue;const weight=entry.value.completed?(entry.value.duration||entry.value.position):Math.min(entry.value.duration||entry.value.position,entry.value.position);const row=parents.get(parsed.parent)??{seconds:0,genres:new Set<string>()};row.seconds+=weight;const media=metadata[parsed.parent];for(const genre of media?.Genres??[])if(genre)row.genres.add(genre);parents.set(parsed.parent,row);}
  for(const row of parents.values())for(const genre of row.genres)seconds.set(genre,(seconds.get(genre)??0)+Math.max(row.seconds,60));
  return [...seconds.entries()].sort((a,b)=>b[1]-a[1]).slice(0,5);
 },[entries,metadata]);const maxGenre=genres[0]?.[1]??1;
 return <View style={{gap:px(12)}}>
  {loading&&!entries.length?<Loading label="Loading library estimates…"/>:null}
  <View style={{padding:px(18),borderRadius:px(16),backgroundColor:color.panel,borderWidth:1,borderColor:"#8b5cf655",gap:px(7)}}>
   <Text style={{color:color.soft,fontSize:px(12),fontWeight:"800",letterSpacing:2}}>LIBRARY WRAPPED</Text>
   <Text style={{color:color.ink,fontSize:px(28),fontWeight:"900"}}>{stats.titles?formatTrackedTime(stats.trackedSeconds)+" tracked across your library":"Start watching to build your story"}</Text>
   <Text style={s.muted}>Estimated from saved progress and cached metadata on this device. No viewing telemetry is uploaded.</Text>
   <View style={{flexDirection:"row",gap:px(10),flexWrap:"wrap"}}><Text style={{color:color.ink,fontSize:px(18),fontWeight:"700"}}>{stats.titles} titles</Text><Text style={{color:color.ink,fontSize:px(18),fontWeight:"700"}}>{stats.finished} finished</Text><Text style={{color:color.ink,fontSize:px(18),fontWeight:"700"}}>{stats.inProgress} in progress</Text></View>
  </View>
  <View style={{padding:px(15),borderRadius:px(12),backgroundColor:color.panel,gap:px(8)}}><Text style={{color:color.ink,fontSize:px(20),fontWeight:"800"}}>Library snapshot</Text>
   <Text style={s.muted}>Tracked watch time: {formatTrackedTime(stats.trackedSeconds)}</Text>
   <Text style={s.muted}>Movies / Series: {stats.movies} / {stats.series}</Text>
   <Text style={s.muted}>Finished: {stats.finished} · In progress: {stats.inProgress}</Text>
  </View>
  <View style={{padding:px(15),borderRadius:px(12),backgroundColor:color.panel,gap:px(8)}}><Text style={{color:color.ink,fontSize:px(20),fontWeight:"800"}}>Top genres</Text>
   {genres.length===0?<Text style={s.muted}>Genre statistics appear once metadata is hydrated for watched titles.</Text>:genres.map(([genre,value])=><View key={genre} style={{flexDirection:"row",alignItems:"center",gap:px(10)}}><Text numberOfLines={1} style={{width:px(150),color:color.ink,fontSize:px(15),fontWeight:"700"}}>{genre}</Text><View style={{flex:1,height:px(9),borderRadius:px(7),backgroundColor:color.line,overflow:"hidden"}}><View style={{height:"100%",width:Math.max(8,Math.round(value/maxGenre*100))+"%",backgroundColor:color.purple}}/></View><Text style={s.muted}>{formatTrackedTime(value)}</Text></View>)}
   <Text style={{color:color.muted,fontSize:px(12),lineHeight:px(17)}}>Genres and durations are estimates from saved progress and cached metadata, not exact playback telemetry.</Text>
  </View>
  <Text style={{color:color.muted,fontSize:px(12)}}>Legacy activity lacks event timestamps in this model, so no calendar-year recap is invented.</Text>
 </View>;
}

const st=StyleSheet.create({tabs:{flexDirection:"row",flexWrap:"wrap",gap:6}});
