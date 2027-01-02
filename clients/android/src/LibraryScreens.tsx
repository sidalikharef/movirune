/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useCallback,useEffect,useMemo,useRef,useState} from "react";
import {ActivityIndicator,FlatList,Image,Pressable,RefreshControl,ScrollView,StyleSheet,Switch,Text,View} from "react-native";
import type {Client} from "./api.ts";
import {art,isProgress,mediaIdentity,type CalendarEvent,type CalendarPayload,type Entry,type Media,type NotificationItem,type NotificationPreferences,type NotificationsPayload,type Profile} from "./contracts.ts";
import {calendarStatus,formatTrackedTime,librarySections,libraryStatistics,notificationKindLabel,progressEntry,sectionEntries,type LibrarySection} from "./library.ts";

const c={bg:"#07070c",surface:"#12131a",raised:"#1a1c26",ink:"#f5f3ff",muted:"#a8a6b8",brand:"#8b5cf6",soft:"#c4b5fd",line:"#ffffff1a",error:"#fda4af",green:"#86efac"};
const errorText=(e:unknown)=>e instanceof Error?e.message:"Something went wrong.";

function dateKey(date:Date){const pad=(n:number)=>String(n).padStart(2,"0");return date.getFullYear()+"-"+pad(date.getMonth()+1)+"-"+pad(date.getDate());}
function addDays(date:Date,days:number){const next=new Date(date);next.setDate(next.getDate()+days);return next;}
function entryName(entry:Entry,mediaCache:Record<string,Media>){
 const id=mediaIdentity(entry.item);const media=id?mediaCache[id.parent]:undefined;
 if(media?.Name)return media.Name;
 if(entry.value&&typeof entry.value==="object"&&"name" in entry.value&&typeof (entry.value as {name?:unknown}).name==="string"&&(entry.value as {name:string}).name.trim())return (entry.value as {name:string}).name;
 if(id)return id.kind==="movie"?"Movie "+id.id:"Series "+id.id;
 return entry.item;
}
function notificationTitle(item:NotificationItem){
 return item.payload.name||item.payload.title||(item.kind==="security"?"New device signed in":notificationKindLabel(item.kind));
}
function notificationBody(item:NotificationItem){
 if(item.kind==="security")return [item.payload.device,item.payload.title].filter(Boolean).join(" · ")||"Review your authorized devices and sessions.";
 const episode=item.payload.season!=null&&item.payload.episode!=null?"S"+item.payload.season+" E"+item.payload.episode:"";
 return [notificationKindLabel(item.kind),episode,item.payload.episodeName,item.releaseDate].filter(Boolean).join(" · ");
}
function formatNotificationDate(value:string){
 const date=new Date(value);if(!Number.isFinite(date.getTime()))return value;
 try{return new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}).format(date);}catch{return value;}
}

function EmptyState({title,body}:{title:string;body:string}){
 return <View style={s.empty}><Text style={s.sectionTitle}>{title}</Text><Text style={s.muted}>{body}</Text></View>;
}

export function MobileLibrary({client,profile,resume,onOpen}:{client:Client;profile:Profile;resume:(entry:Entry,title?:string)=>void;onOpen:(media:Media)=>void}){
 const [section,setSection]=useState<LibrarySection>("continue");
 const [entries,setEntries]=useState<Entry[]>([]),[entriesLoading,setEntriesLoading]=useState(true),[entriesError,setEntriesError]=useState(""),[entriesRetry,setEntriesRetry]=useState(0);
 const [metadata,setMetadata]=useState<Record<string,Media>>({});
 const hydrated=useRef(new Set<string>());
 const kids=profile.system_kind==="kids";
 useEffect(()=>{
  let live=true;const controller=new AbortController();
  if(kids){setEntries([]);setEntriesLoading(false);return()=>controller.abort();}
  setEntriesLoading(true);setEntriesError("");
  client.entries(profile.id,"sync").then(data=>{
   if(!live||controller.signal.aborted)return;
   setEntries(data);setEntriesLoading(false);
  }).catch(e=>{if(live&&!controller.signal.aborted){setEntriesError(errorText(e));setEntriesLoading(false);}});
  return()=>{live=false;controller.abort();};
 },[client,profile.id,kids,entriesRetry]);
 useEffect(()=>{
  if(kids)return;
  const parents=[...new Set(entries.filter(entry=>entry.value!==null&&["progress","watchlist","favorite"].includes(entry.kind)).map(entry=>mediaIdentity(entry.item)?.parent).filter((id):id is string=>!!id))].filter(id=>!hydrated.current.has(id)).slice(0,40);
  if(!parents.length)return;
  const controller=new AbortController();let live=true;
  for(const id of parents)hydrated.current.add(id);
  const worker=async()=>{while(live&&!controller.signal.aborted){const parent=parents.shift();if(!parent)return;const parsed=mediaIdentity(parent);if(!parsed)continue;try{
   const result=await client.discovery(profile.id,{kind:parsed.kind,feed:"details",id:parsed.id,page:1,language:"en"},controller.signal);
   const media=result.Items.find(item=>item.id===parent);
   if(live&&media)setMetadata(old=>({...old,[parent]:media}));
  }catch{/* Keep ID fallback; retry after refresh. */}}};
  void Promise.all([worker(),worker()]);
  return()=>{live=false;controller.abort();};
 },[client,profile.id,entries,kids]);
 const refresh=()=>setEntriesRetry(value=>value+1);
 return <View style={s.screen}>
  <View style={s.header}>
   <Text style={s.eyebrow}>YOUR LIBRARY</Text>
   <Text style={s.heading}>Watch, save, remember.</Text>
   <Text style={s.muted}>{profile.name} · {kids?"Kids profile restrictions apply":"Synced to this profile"}</Text>
   <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabs} accessibilityRole="tablist">
    {librarySections.map(item=>{const selected=section===item.id;return <Pressable key={item.id} accessibilityRole="tab" accessibilityState={{selected}} accessibilityLabel={item.label} onPress={()=>setSection(item.id)} style={[s.tab,selected&&s.tabActive]}><Text style={[s.tabText,selected&&s.tabTextActive]}>{item.label}</Text></Pressable>;})}
   </ScrollView>
  </View>
  <View style={s.content}>
   {section==="calendar"?<CalendarView client={client} profile={profile} onOpen={onOpen}/>:
    section==="notifications"?<NotificationsView client={client} profile={profile} onOpen={onOpen}/>:
    section==="statistics"?<StatisticsView entries={entries} metadata={metadata} loading={entriesLoading} error={entriesError} onRetry={refresh}/>:
    <EntriesView section={section} entries={entries} metadata={metadata} loading={entriesLoading} error={entriesError} kids={kids} onRetry={refresh} onResume={resume} onOpen={onOpen}/>}
  </View>
 </View>;
}

function EntriesView({section,entries,metadata,loading,error,kids,onRetry,onResume,onOpen}:{section:LibrarySection;entries:Entry[];metadata:Record<string,Media>;loading:boolean;error:string;kids:boolean;onRetry:()=>void;onResume:(entry:Entry,title?:string)=>void;onOpen:(media:Media)=>void}){
 const rows=useMemo(()=>sectionEntries(entries,section),[entries,section]);
 const render=useCallback(({item:entry}:{item:Entry})=>{
  const parsed=mediaIdentity(entry.item)!;const media=metadata[parsed.parent];const progress=progressEntry(entry);
  const title=entryName(entry,metadata);const poster=art(media?.Poster);
  const canResume=!!progress&&!progress.completed;
  const open=()=>{if(canResume)onResume(entry,media?.Name);else if(media)onOpen(media);};
  const fraction=progress&&progress.duration>0?Math.min(1,progress.position/progress.duration):0;
  return <Pressable accessibilityRole="button" accessibilityLabel={(canResume?"Resume ":"Open ")+title} disabled={!canResume&&!media} onPress={open} style={({pressed})=>[s.card,pressed&&s.pressed]}>
   <View style={s.cardArt}>{poster?<Image source={{uri:poster}} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={0}/>:<Text style={s.cardFallback}>{parsed.kind==="movie"?"FILM":"SERIES"}</Text>}</View>
   <View style={s.cardCopy}>
    <Text style={s.eyebrow}>{parsed.kind==="movie"?"MOVIE":"SERIES"}{parsed.episode!=null?" · S"+parsed.season+" E"+parsed.episode:""}</Text>
    <Text numberOfLines={2} style={s.cardTitle}>{title}</Text>
    {progress&&<><View style={s.progressTrack}><View style={[s.progressFill,{width:Math.round(fraction*100)+"%"}]}/></View><Text style={s.small}>{progress.completed?"Watched":Math.floor(progress.position/60)+" min watched · "+Math.max(0,Math.ceil((progress.duration-progress.position)/60))+" min left"}</Text></>}
    {!progress&&<Text style={s.small}>{section==="favorites"?"Favorite title":"Saved for later"}</Text>}
   </View>
   <Text style={s.cardAction}>{canResume?"Resume ›":media?"Details ›":"Loading…"}</Text>
  </Pressable>;
 },[metadata,onOpen,onResume,section]);
 const copy=section==="continue"?{title:"Continue watching",emptyTitle:"Your next story starts here.",emptyBody:"Start watching a title to see its progress here."}:
  section==="watchlist"?{title:"Watchlist",emptyTitle:"Nothing saved yet.",emptyBody:"Add movies and series to watch later from their details page."}:
  section==="favorites"?{title:"Favorites",emptyTitle:"No favorites yet.",emptyBody:"Favorite titles you love to find them quickly."}:
  {title:"Viewing history",emptyTitle:"No viewing history yet.",emptyBody:"Finished and in-progress titles appear here."};
 return <FlatList
  data={kids?[]:rows}
  keyExtractor={entry=>entry.kind+":"+entry.item+":"+entry.revision}
  renderItem={render}
  contentContainerStyle={s.list}
  initialNumToRender={8}
  maxToRenderPerBatch={8}
  windowSize={5}
  refreshControl={<RefreshControl refreshing={loading} onRefresh={onRetry} tintColor={c.soft}/>}
  ListHeaderComponent={<View style={s.listHeader}><Text style={s.sectionTitle}>{copy.title}</Text>{error?<Text accessibilityRole="alert" style={s.error}>{error}</Text>:null}{kids?<Text style={s.muted}>Playback history is protected in Kids mode.</Text>:null}</View>}
  ListEmptyComponent={loading?<ActivityIndicator color={c.soft} style={s.loader}/>:!error&&!kids?<EmptyState title={copy.emptyTitle} body={copy.emptyBody}/>:<View/>}
  ListFooterComponent={<View style={s.footer}/>}
 />;
}

function CalendarView({client,profile,onOpen}:{client:Client;profile:Profile;onOpen:(media:Media)=>void}){
 const [range,setRange]=useState<"week"|"month">("week");
 const [data,setData]=useState<CalendarPayload|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(""),[retry,setRetry]=useState(0);
 const [menu,setMenu]=useState<Record<string,boolean>>({});
 useEffect(()=>{
  const controller=new AbortController();let live=true;setLoading(true);setError("");
  const now=new Date();const end=addDays(now,range==="week"?7:30);
  client.calendar(profile.id,{from:dateKey(now),to:dateKey(end),language:"en",locale:"en"},controller.signal).then(payload=>{
   if(!live||controller.signal.aborted)return;
   if(!Array.isArray(payload.events))throw new Error("Invalid calendar response.");
   setData(payload);setLoading(false);
  }).catch(e=>{if(live&&!controller.signal.aborted){setError(errorText(e));setLoading(false);}});
  return()=>{live=false;controller.abort();};
 },[client,profile.id,range,retry]);
 const events=data?.events??[];
 const render=useCallback(({item}:{item:CalendarEvent})=>{
  const media=item.media;const artUrl=art(media?.Backdrop,"w780")??art(media?.Poster);
  const episode=item.episode;
  return <View style={s.eventCard}>
   <View style={s.eventArt}>{artUrl?<Image source={{uri:artUrl}} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={0}/>:null}</View>
   <View style={s.cardCopy}>
    <Text style={s.eyebrow}>{dateText(item.date)}</Text>
    <Text numberOfLines={2} style={s.cardTitle}>{media?.Name||"Untitled"}</Text>
    {episode&&<Text numberOfLines={1} style={s.small}>S{episode.Season} E{episode.Number}{episode.Name?" · "+episode.Name:""}</Text>}
    <Text style={s.eventStatus}>{calendarStatus(item)}</Text>
   </View>
   {media?<Pressable accessibilityRole="button" accessibilityLabel={"Open details for "+media.Name} onPress={()=>onOpen(media)} style={s.eventButton}><Text style={s.eventButtonText}>Details</Text></Pressable>:null}
  </View>;
 },[onOpen]);
 return <View style={s.fill}>
  <View style={s.sectionHeadRow}><Text style={s.sectionTitle}>Release calendar</Text><View style={s.rangeRow}>{(["week","month"] as const).map(value=><Pressable key={value} accessibilityRole="button" accessibilityState={{selected:range===value}} onPress={()=>setRange(value)} style={[s.chip,range===value&&s.chipActive]}><Text style={[s.chipText,range===value&&s.chipTextActive]}>{value==="week"?"This week":"Next 30 days"}</Text></Pressable>)}</View></View>
  {data?<Text style={s.small}>{data.from} → {data.to} · episode and movie release dates only</Text>:null}
  {error?<Text accessibilityRole="alert" style={s.error}>{error}</Text>:null}
  <FlatList data={events} keyExtractor={event=>event.id} renderItem={render} contentContainerStyle={s.list} initialNumToRender={8} maxToRenderPerBatch={8} windowSize={5} refreshControl={<RefreshControl refreshing={loading} onRefresh={()=>setRetry(n=>n+1)} tintColor={c.soft}/>} ListEmptyComponent={loading?<ActivityIndicator color={c.soft} style={s.loader}/>:<EmptyState title="No upcoming dates" body="Follow series or save movies to see real release dates here."/>} ListFooterComponent={<View style={s.footer}/>}/>
 </View>;
}

function dateText(date:string|undefined){return date||"Date unavailable";}

function NotificationsView({client,profile,onOpen}:{client:Client;profile:Profile;onOpen:(media:Media)=>void}){
 const [data,setData]=useState<NotificationsPayload|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(""),[busy,setBusy]=useState(false),[retry,setRetry]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();let live=true;setLoading(true);setError("");
  client.notifications(profile.id,{language:"en",locale:"en"},controller.signal).then(payload=>{
   if(!live||controller.signal.aborted)return;
   if(!Array.isArray(payload.notifications))throw new Error("Invalid notifications response.");
   setData(payload);setLoading(false);
  }).catch(e=>{if(live&&!controller.signal.aborted){setError(errorText(e));setLoading(false);}});
  return()=>{live=false;controller.abort();};
 },[client,profile.id,retry]);
 async function savePreferences(preferences:NotificationPreferences){
  if(!data)return;setBusy(true);setError("");
  try{const response=await client.setNotificationPreferences(profile.id,{...preferences,utcOffsetMinutes:-new Date().getTimezoneOffset()});setData(current=>current?{...current,preferences:response.preferences}:current);}
  catch(e){setError(errorText(e));}
  finally{setBusy(false);}
 }
 async function act(item:NotificationItem,action:"read"|"unread"|"dismiss"){
  if(!data)return;setBusy(true);setError("");
  try{
   await client.notificationAction(profile.id,item.id,action);
   setData(current=>{if(!current)return current;const notifications=action==="dismiss"?current.notifications.filter(entry=>entry.id!==item.id):current.notifications.map(entry=>entry.id===item.id?{...entry,read:action==="read"}:entry);return {...current,notifications,unread:notifications.filter(entry=>!entry.read).length};});
  }catch(e){setError(errorText(e));}finally{setBusy(false);}
 }
 async function markAll(){
  if(!data)return;setBusy(true);setError("");
  try{await client.notificationReadAll(profile.id);setData(current=>current?{...current,notifications:current.notifications.map(entry=>({...entry,read:true})),unread:0}:current);}
  catch(e){setError(errorText(e));}finally{setBusy(false);}
 }
 async function openNotification(item:NotificationItem){
  if(!item.read)void act(item,"read");
  if(!item.mediaId)return;const parsed=mediaIdentity(item.mediaId);if(!parsed)return;
  try{const result=await client.discovery(profile.id,{kind:parsed.kind,feed:"details",id:parsed.id,page:1,language:"en"});const media=result.Items.find(entry=>entry.id===parsed.parent);if(media)onOpen(media);}
  catch(e){setError(errorText(e));}
 }
 const preferences=data?.preferences;
 const notifications=data?.notifications??[];
 const render=useCallback(({item}:{item:NotificationItem})=><View style={[s.notice,item.read&&s.noticeRead]}>
  <View style={s.noticeHead}><Text style={s.noticeKind}>{notificationKindLabel(item.kind)}</Text><Text style={s.small}>{formatNotificationDate(item.createdAt)}</Text></View>
  <Text numberOfLines={2} style={s.cardTitle}>{notificationTitle(item)}</Text>
  <Text numberOfLines={2} style={s.muted}>{notificationBody(item)}</Text>
  <View style={s.noticeActions}>
   {item.mediaId?<Pressable accessibilityRole="button" accessibilityLabel={"Open "+notificationTitle(item)} onPress={()=>void openNotification(item)} style={s.smallButton}><Text style={s.smallButtonText}>Open</Text></Pressable>:null}
   <Pressable accessibilityRole="button" disabled={busy} onPress={()=>void act(item,item.read?"unread":"read")} style={s.smallButton}><Text style={s.smallButtonText}>{item.read?"Mark unread":"Mark read"}</Text></Pressable>
   <Pressable accessibilityRole="button" disabled={busy} onPress={()=>void act(item,"dismiss")} style={s.smallButton}><Text style={s.smallButtonText}>Dismiss</Text></Pressable>
  </View>
 </View>,[busy,client,onOpen,profile.id]);
 return <View style={s.fill}>
  <View style={s.sectionHeadRow}><View><Text style={s.sectionTitle}>Notifications</Text>{data?<Text style={s.small}>{data.unread} unread{data.quiet?" · Quiet hours active":""}</Text>:null}</View><Pressable accessibilityRole="button" disabled={busy||!notifications.some(entry=>!entry.read)} onPress={()=>void markAll()} style={s.smallButton}><Text style={s.smallButtonText}>Mark all read</Text></Pressable></View>
  {error?<Text accessibilityRole="alert" style={s.error}>{error}</Text>:null}
  {preferences?<View style={s.prefPanel}>
   <View style={s.prefRow}><Text style={s.cardTitle}>Notifications enabled</Text><Switch accessibilityLabel="Notifications enabled" disabled={busy} value={preferences.enabled} onValueChange={value=>void savePreferences({...preferences,enabled:value})}/></View>
   <View style={s.prefRow}><Text style={s.muted}>New episodes</Text><Switch accessibilityLabel="New episode notifications" disabled={busy} value={preferences.newEpisodes} onValueChange={value=>void savePreferences({...preferences,newEpisodes:value})}/></View>
   <View style={s.prefRow}><Text style={s.muted}>Upcoming movies</Text><Switch accessibilityLabel="Upcoming movie notifications" disabled={busy} value={preferences.upcomingMovies} onValueChange={value=>void savePreferences({...preferences,upcomingMovies:value})}/></View>
   <View style={s.prefRow}><Text style={s.muted}>Quiet hours (22:00–07:00)</Text><Switch accessibilityLabel="Quiet hours" disabled={busy} value={preferences.quietStart!==null&&preferences.quietEnd!==null} onValueChange={value=>void savePreferences({...preferences,quietStart:value?22:null,quietEnd:value?7:null})}/></View>
  </View>:null}
  <FlatList data={notifications} keyExtractor={item=>item.id} renderItem={render} contentContainerStyle={s.list} initialNumToRender={8} maxToRenderPerBatch={8} windowSize={5} refreshControl={<RefreshControl refreshing={loading} onRefresh={()=>setRetry(n=>n+1)} tintColor={c.soft}/>} ListEmptyComponent={loading?<ActivityIndicator color={c.soft} style={s.loader}/>:<EmptyState title="You're all caught up" body="New episodes, releases and device security alerts will appear here."/>} ListFooterComponent={<View style={s.footer}/>}/>
 </View>;
}

function StatisticsView({entries,metadata,loading,error,onRetry}:{entries:Entry[];metadata:Record<string,Media>;loading:boolean;error:string;onRetry:()=>void}){
 const stats=useMemo(()=>libraryStatistics(entries),[entries]);
 const genres=useMemo(()=>{
  const seconds=new Map<string,number>();const parents=new Map<string,{seconds:number;genres:Set<string>}>();
  for(const entry of entries){if(entry.kind!=="progress"||!isProgress(entry.value))continue;const parsed=mediaIdentity(entry.item);if(!parsed)continue;const weight=entry.value.completed?(entry.value.duration||entry.value.position):Math.min(entry.value.duration||entry.value.position,entry.value.position);const row=parents.get(parsed.parent)??{seconds:0,genres:new Set<string>()};row.seconds+=weight;const media=metadata[parsed.parent];for(const genre of media?.Genres??[])if(genre)row.genres.add(genre);parents.set(parsed.parent,row);}
  for(const row of parents.values())for(const genre of row.genres)seconds.set(genre,(seconds.get(genre)??0)+Math.max(row.seconds,60));
  return [...seconds.entries()].sort((a,b)=>b[1]-a[1]).slice(0,5);
 },[entries,metadata]);
 const maxGenre=genres[0]?.[1]??1;
 return <ScrollView contentContainerStyle={s.list} refreshControl={<RefreshControl refreshing={loading} onRefresh={onRetry} tintColor={c.soft}/>} showsVerticalScrollIndicator={false}>
  {error?<Text accessibilityRole="alert" style={s.error}>{error}</Text>:null}
  <View style={s.wrapped}><Text style={s.eyebrow}>LIBRARY WRAPPED</Text><Text style={s.wrappedTitle}>{stats.titles?formatTrackedTime(stats.trackedSeconds)+" tracked across your library":"Start watching to build your story"}</Text><Text style={s.muted}>Estimated from saved progress and cached metadata on this device. No viewing telemetry is uploaded.</Text><View style={s.metricRow}><View style={s.metric}><Text style={s.metricValue}>{stats.titles}</Text><Text style={s.small}>titles</Text></View><View style={s.metric}><Text style={s.metricValue}>{stats.finished}</Text><Text style={s.small}>finished</Text></View><View style={s.metric}><Text style={s.metricValue}>{stats.inProgress}</Text><Text style={s.small}>in progress</Text></View></View></View>
  {loading&&!entries.length?<ActivityIndicator color={c.soft} style={s.loader}/>:null}
  <View style={s.statCard}><Text style={s.sectionTitle}>Library snapshot</Text><View style={s.statGrid}><Text style={s.statLabel}>Tracked watch time</Text><Text style={s.statValue}>{formatTrackedTime(stats.trackedSeconds)}</Text><Text style={s.statLabel}>Movies / Series</Text><Text style={s.statValue}>{stats.movies} / {stats.series}</Text><Text style={s.statLabel}>Finished</Text><Text style={s.statValue}>{stats.finished}</Text><Text style={s.statLabel}>In progress</Text><Text style={s.statValue}>{stats.inProgress}</Text></View></View>
  <View style={s.statCard}><Text style={s.sectionTitle}>Top genres</Text>{genres.length===0?<Text style={s.note}>Genre statistics appear once metadata is hydrated for watched titles.</Text>:genres.map(([genre,value])=><View key={genre} style={s.genreRow}><Text numberOfLines={1} style={s.genreName}>{genre}</Text><View style={s.genreTrack}><View style={[s.genreFill,{width:Math.max(8,Math.round(value/maxGenre*100))+"%"}]}/></View><Text style={s.small}>{formatTrackedTime(value)}</Text></View>)}<Text style={s.note}>Genres and durations are estimates from saved progress and cached metadata, not exact playback telemetry.</Text></View>
  <Text style={s.note}>Legacy activity has no event timestamps in this model, so no calendar-year Wrapped recap is invented.</Text>
  <View style={s.footer}/>
 </ScrollView>;
}

const s=StyleSheet.create({
 screen:{flex:1,backgroundColor:c.bg},
 header:{paddingHorizontal:20,paddingTop:14,paddingBottom:10,gap:4},
 eyebrow:{color:c.soft,fontSize:11,fontWeight:"800",letterSpacing:1.5},
 heading:{color:c.ink,fontSize:26,fontWeight:"900",letterSpacing:-.6},
 muted:{color:c.muted,fontSize:13,lineHeight:19},
 small:{color:c.muted,fontSize:11},
 sectionTitle:{color:c.ink,fontSize:19,fontWeight:"800"},
 tabs:{gap:8,paddingTop:12,paddingBottom:4},
 tab:{minHeight:40,paddingHorizontal:15,borderRadius:99,borderWidth:1,borderColor:c.line,backgroundColor:c.surface,justifyContent:"center"},
 tabActive:{backgroundColor:"#8b5cf62b",borderColor:c.brand},
 tabText:{color:c.muted,fontSize:13,fontWeight:"700"},
 tabTextActive:{color:c.ink,fontWeight:"800"},
 content:{flex:1},
 list:{paddingHorizontal:20,paddingBottom:24,gap:10},
 listHeader:{gap:6,marginBottom:2},
 footer:{height:20},
 fill:{flex:1},
 loader:{marginVertical:32},
 error:{color:c.error,fontSize:13,lineHeight:19,paddingVertical:4},
 empty:{borderRadius:20,backgroundColor:c.surface,borderWidth:1,borderColor:c.line,padding:20,gap:8,alignItems:"center",marginTop:8},
 card:{flexDirection:"row",alignItems:"center",gap:12,padding:11,borderRadius:18,borderWidth:1,borderColor:c.line,backgroundColor:c.surface},
 pressed:{opacity:.8},
 cardArt:{width:72,height:104,borderRadius:12,overflow:"hidden",backgroundColor:c.raised,alignItems:"center",justifyContent:"center"},
 cardFallback:{color:c.soft,fontSize:11,fontWeight:"800"},
 cardCopy:{flex:1,gap:5},
 cardTitle:{color:c.ink,fontSize:15,fontWeight:"800"},
 cardAction:{color:c.soft,fontSize:12,fontWeight:"700"},
 progressTrack:{height:5,borderRadius:5,backgroundColor:c.raised,overflow:"hidden"},
 progressFill:{height:5,backgroundColor:c.brand},
 sectionHeadRow:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:10,marginBottom:6},
 rangeRow:{flexDirection:"row",gap:6},
 chip:{minHeight:38,paddingHorizontal:12,borderRadius:99,borderWidth:1,borderColor:c.line,backgroundColor:c.surface,alignItems:"center",justifyContent:"center"},
 chipActive:{backgroundColor:"#8b5cf62b",borderColor:c.brand},
 chipText:{color:c.muted,fontSize:12,fontWeight:"700"},
 chipTextActive:{color:c.ink,fontWeight:"800"},
 eventCard:{flexDirection:"row",alignItems:"center",gap:12,padding:11,borderRadius:16,borderWidth:1,borderColor:c.line,backgroundColor:c.surface},
 eventArt:{width:104,height:64,borderRadius:10,overflow:"hidden",backgroundColor:c.raised},
 eventStatus:{color:c.green,fontSize:11,fontWeight:"700"},
 eventButton:{minHeight:38,paddingHorizontal:11,borderRadius:10,backgroundColor:c.raised,borderWidth:1,borderColor:c.line,justifyContent:"center"},
 eventButtonText:{color:c.ink,fontSize:12,fontWeight:"700"},
 notice:{gap:8,padding:14,borderRadius:16,borderWidth:1,borderColor:c.line,backgroundColor:c.surface},
 noticeRead:{opacity:.68},
 noticeHead:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:8},
 noticeKind:{color:c.soft,fontSize:11,fontWeight:"800",letterSpacing:1},
 noticeActions:{flexDirection:"row",flexWrap:"wrap",gap:8},
 smallButton:{minHeight:36,paddingHorizontal:12,borderRadius:10,backgroundColor:c.raised,borderWidth:1,borderColor:c.line,justifyContent:"center"},
 smallButtonText:{color:c.ink,fontSize:12,fontWeight:"700"},
 prefPanel:{borderWidth:1,borderColor:c.line,borderRadius:16,backgroundColor:c.surface,padding:12,gap:4,marginBottom:4},
 prefRow:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",minHeight:44,gap:10},
 wrapped:{borderRadius:22,borderWidth:1,borderColor:"#c4b5fd44",backgroundColor:"#17132d",padding:18,gap:8,marginBottom:2},
 wrappedTitle:{color:c.ink,fontSize:22,fontWeight:"900",letterSpacing:-.4,lineHeight:27},
 metricRow:{flexDirection:"row",gap:8,marginTop:4},
 metric:{flex:1,alignItems:"center",paddingVertical:10,borderRadius:14,borderWidth:1,borderColor:c.line,backgroundColor:"#ffffff0c"},
 metricValue:{color:c.ink,fontSize:20,fontWeight:"900"},
 statCard:{borderRadius:16,borderWidth:1,borderColor:c.line,backgroundColor:c.surface,padding:15,gap:10},
 statGrid:{flexDirection:"row",flexWrap:"wrap",justifyContent:"space-between",rowGap:12},
 statLabel:{width:"55%",color:c.muted,fontSize:13},
 statValue:{width:"45%",color:c.ink,fontSize:14,fontWeight:"800",textAlign:"right"},
 genreRow:{flexDirection:"row",alignItems:"center",gap:8},
 genreName:{width:90,color:c.ink,fontSize:12,fontWeight:"700"},
 genreTrack:{flex:1,height:7,borderRadius:7,backgroundColor:c.raised,overflow:"hidden"},
 genreFill:{height:7,borderRadius:7,backgroundColor:c.brand},
 note:{color:"#918ca6",fontSize:11,lineHeight:17,marginTop:4},
});
