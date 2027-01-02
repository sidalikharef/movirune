import {safeOrigin,type Browse,type Results,type Profile,type Page,type Progress,type HomeResponse,type ShelfResponse,type CollectionsResponse,type PersonSearchResult,type CalendarPayload,type NotificationsPayload,type NotificationPreferences,type DeviceSession,type ConnectCapabilities,type ConnectPlayback,type ConnectController,type ConnectDevice,type ConnectCommand,type ConnectCommandRequest,type HandoffView,type HandoffIntent} from "./contracts.ts";
export interface TokenStore {get():Promise<string|null>;set(value:string):Promise<void>;remove():Promise<void>;}
type Tokens={access:string;refresh:string};
export class ApiError extends Error{constructor(readonly status:number,readonly code:string){super(code);}}
const tokenPair=(value:unknown):Tokens=>{if(!value||typeof value!=="object")throw new Error("Invalid session response");const v=value as Tokens;if(typeof v.access!=="string"||!v.access||typeof v.refresh!=="string"||!v.refresh||v.access.length>4096||v.refresh.length>4096)throw new Error("Invalid session response");return v;};
export class Client {
 private tokens?:Tokens;
 private remember=false;
 private rotating?:Promise<void>;
 private generation=0;
 private persistence:Promise<void>=Promise.resolve();
 private persist(fn:()=>Promise<void>){const task=this.persistence.then(fn,fn);this.persistence=task.catch(()=>{});return task;}
 readonly origin:string;
 constructor(origin:string,private readonly store:TokenStore,private readonly transport:typeof fetch=fetch,allowDevHttp=false,private readonly device="Android"){this.origin=safeOrigin(origin,allowDevHttp);}
 async request<T>(path:string,method="GET",body?:unknown,authenticated=true,retry=true,externalSignal?:AbortSignal):Promise<T>{
  if(!path.startsWith("/v1/")||path.startsWith("//"))throw new Error("Invalid API path");
  const before=this.tokens,gen=this.generation;
  if(authenticated&&!before)throw new ApiError(401,"Sign in required");
  const controller=new AbortController();const cancel=()=>controller.abort();if(externalSignal?.aborted)throw new Error("Request canceled");externalSignal?.addEventListener("abort",cancel,{once:true});const timeout=setTimeout(cancel,10000);
  try{
   const response=await this.transport(this.origin+path,{method,credentials:"omit",redirect:"error",cache:"no-store",signal:controller.signal,headers:{Accept:"application/json",...(body!==undefined?{"Content-Type":"application/json"}:{}),...(authenticated&&before?{Authorization:"Bearer "+before.access}:{})},body:body!==undefined?JSON.stringify(body):undefined});
   if(response.redirected||(response.url&&new URL(response.url).origin!==this.origin))throw new Error("Unexpected API redirect");
   if(externalSignal?.aborted)throw new Error("Request canceled");
   if(authenticated&&gen!==this.generation)throw new Error("Session changed");
   if(response.status===401&&authenticated&&retry&&before&&!path.endsWith("/unlock")){
    await this.rotate(before,gen);
    return this.request<T>(path,method,body,true,false,externalSignal);
   }
   if(!response.ok){let code="Request failed ("+response.status+")";try{const error:unknown=await response.json();if(error&&typeof error==="object"&&typeof (error as {error?:unknown}).error==="string")code=(error as {error:string}).error.slice(0,120);}catch{}throw new ApiError(response.status,code);}
   const contentLength=Number(response.headers.get("content-length")||0);if(contentLength>2_000_000)throw new Error("Response exceeds limit");
   const text=await response.text();if(text.length>2_000_000)throw new Error("Response exceeds limit");return JSON.parse(text) as T;
  }finally{clearTimeout(timeout);externalSignal?.removeEventListener("abort",cancel);}
 }
 private async storePair(pair:Tokens,gen:number){if(this.generation!==gen)throw new Error("Session changed");await this.persist(async()=>{if(this.generation!==gen)throw new Error('Session changed');if(this.remember)await this.store.set(pair.refresh);});if(this.generation!==gen)throw new Error("Session changed");this.tokens=pair;}
 async login(email:string,password:string,remember:boolean){await this.clear();const gen=this.generation;this.remember=remember;try{await this.storePair(tokenPair(await this.request("/v1/login","POST",{email,password,device:this.device},false,false)),gen);}catch(e){await this.clear();throw e;}}
 async register(email:string,password:string,remember:boolean,name:string){await this.clear();const gen=this.generation;this.remember=remember;try{await this.storePair(tokenPair(await this.request("/v1/register","POST",{email,password,device:this.device,name:name.trim(),acceptTerms:true},false,false)),gen);}catch(e){await this.clear();throw e;}}
 async restore(){const refresh=await this.store.get();if(!refresh)return false;const gen=this.generation;this.remember=true;try{await this.storePair(tokenPair(await this.request("/v1/refresh","POST",{refresh},false,false)),gen);return true;}catch{await this.clear();return false;}}
 private rotate(before:Tokens,gen:number){if(this.tokens!==before)return Promise.resolve();this.rotating??=(async()=>{try{await this.storePair(tokenPair(await this.request("/v1/refresh","POST",{refresh:before.refresh},false,false)),gen);}catch(e){if(this.generation===gen)await this.clear();throw e;}})().finally(()=>{this.rotating=undefined;});return this.rotating;}
 async clear(){this.generation++;this.tokens=undefined;this.remember=false;await this.persist(()=>this.store.remove());}
 async disableRemember(){this.remember=false;await this.persist(()=>this.store.remove());}
 async logout(){try{await this.request("/v1/logout","POST",{});}finally{await this.clear();}}
 requestPasswordRecovery(email:string){return this.request<{ok:boolean;deliveryAvailable:boolean}>("/v1/recovery/start","POST",{email},false,false);}
 completePasswordRecovery(token:string,password:string){return this.request<{ok:boolean}>("/v1/recovery/complete","POST",{token,password},false,false);}
 me(){return this.request<{account:string;session:string;email:string;verified:boolean}>("/v1/me");}
 sessions(){return this.request<DeviceSession[]>("/v1/sessions");}
 revokeSession(id:string){return this.request<{ok:boolean}>("/v1/sessions/"+encodeURIComponent(id),"DELETE");}
 connectDevices(){return this.request<{devices:ConnectDevice[];serverTime:string}>("/v1/connect/devices");}
 connectSettings(remoteEnabled:boolean){return this.request<{remoteEnabled:boolean;updatedAt:string}>("/v1/connect/settings","PUT",{remoteEnabled});}
 connectPresence(body:{profileId?:string;capabilities:ConnectCapabilities;playback:ConnectPlayback}){return this.request<{remoteEnabled:boolean;heartbeatIntervalSeconds:number;presenceTimeoutSeconds:number;controllers:ConnectController[]}>("/v1/connect/presence","PUT",body);}
 connectPoll(){return this.request<{commands:ConnectCommand[];controllers:ConnectController[]}>("/v1/connect/poll","POST",{});}
 connectAck(id:string,status:"completed"|"failed",error?:string){return this.request<{id:string;status:string;error?:string;ackedAt?:string}>("/v1/connect/commands/"+encodeURIComponent(id)+"/ack","POST",{status,...(error?{error}:{})});}
 connectAttach(id:string){return this.request<{attached:boolean;device:ConnectDevice;nextSequence:number}>("/v1/connect/devices/"+encodeURIComponent(id)+"/attach","POST",{});}
 connectDetach(id:string){return this.request<{ok:boolean}>("/v1/connect/devices/"+encodeURIComponent(id)+"/attach","DELETE");}
 connectCommand(id:string,command:ConnectCommandRequest){return this.request<ConnectCommand>("/v1/connect/devices/"+encodeURIComponent(id)+"/commands","POST",command);}
 connectCommandStatus(id:string,commandId:string){return this.request<ConnectCommand>("/v1/connect/devices/"+encodeURIComponent(id)+"/commands/"+encodeURIComponent(commandId));}
 connectCreateHandoff(body:{id:string;targetSessionId:string;sourceSessionId:string;profileId:string;intent:HandoffIntent}){return this.request<HandoffView>("/v1/connect/handoffs","POST",body);}
 connectHandoffPoll(){return this.request<{incoming:HandoffView[];outgoing:HandoffView[]}>("/v1/connect/handoffs/poll","POST",{});}
 connectHandoff(id:string){return this.request<HandoffView>("/v1/connect/handoffs/"+encodeURIComponent(id));}
 connectAcceptHandoff(id:string){return this.request<HandoffView>("/v1/connect/handoffs/"+encodeURIComponent(id)+"/accept","POST",{});}
 connectRejectHandoff(id:string,reason="rejected"){return this.request<HandoffView>("/v1/connect/handoffs/"+encodeURIComponent(id)+"/reject","POST",{reason});}
 connectHandoffStarted(id:string,checkpointRevision?:number){return this.request<HandoffView>("/v1/connect/handoffs/"+encodeURIComponent(id)+"/started","POST",checkpointRevision===undefined?{}:{checkpointRevision});}
 connectHandoffFailed(id:string,reason:string){return this.request<HandoffView>("/v1/connect/handoffs/"+encodeURIComponent(id)+"/failed","POST",{reason});}
 connectCancelHandoff(id:string){return this.request<HandoffView>("/v1/connect/handoffs/"+encodeURIComponent(id)+"/cancel","POST",{});}
 async changePassword(current:string,password:string){await this.request<{ok:boolean}>("/v1/password","PUT",{current,password});await this.clear();}
 async deleteAccount(password:string,confirm="DELETE"){await this.request<{ok:boolean}>("/v1/account","DELETE",{password,confirm});await this.clear();}
 profiles(){return this.request<Profile[]>("/v1/profiles");}
 createProfile(name:string,avatar:string,pin?:string,maxAge=21){return this.request<{id:string}>("/v1/profiles","POST",{name:name.trim(),avatar,pin:pin||undefined,maxAge});}
 updateProfile(id:string,profile:{name:string;avatar:string;pin?:string;maxAge:number}){return this.request<{id:string}>("/v1/profiles/"+encodeURIComponent(id),"PUT",profile);}
 unlock(id:string,pin:string){return this.request("/v1/profiles/"+encodeURIComponent(id)+"/unlock","POST",{pin},true,false);}
 discovery(profile:string|null,query:Browse,signal?:AbortSignal){return this.request<Results>(profile?"/v1/profiles/"+encodeURIComponent(profile)+"/discovery":"/v1/public/discovery","POST",query,!!profile,true,signal);}
 addons(profile:string,signal?:AbortSignal){return this.request<unknown>("/v1/profiles/"+encodeURIComponent(profile)+"/community","POST",{action:"list"},true,true,signal);}
 streams(profile:string,type:"movie"|"series",id:string,signal?:AbortSignal){return this.request<unknown>("/v1/profiles/"+encodeURIComponent(profile)+"/community","POST",{action:"streams",type,id},true,true,signal);}
 collection(profile:string,kind:"continue"|"history"|"sync"|"watchlist",after=0,signal?:AbortSignal){return this.request<Page>("/v1/profiles/"+encodeURIComponent(profile)+"/"+kind+"?after="+after,"GET",undefined,true,true,signal);}
 home(profile:string,options:{language?:string;locale?:string}={},signal?:AbortSignal){const query=new URLSearchParams();if(options.language)query.set("language",options.language);if(options.locale)query.set("locale",options.locale);const suffix=query.toString();return this.request<HomeResponse>("/v1/profiles/"+encodeURIComponent(profile)+"/home"+(suffix?"?"+suffix:"") ,"GET",undefined,true,true,signal);}
 homeShelf(profile:string,shelf:string,options:{language?:string;locale?:string;page?:number}={},signal?:AbortSignal){const query=new URLSearchParams({shelf});if(options.language)query.set("language",options.language);if(options.locale)query.set("locale",options.locale);if(options.page&&options.page>1)query.set("page",String(options.page));return this.request<ShelfResponse>("/v1/profiles/"+encodeURIComponent(profile)+"/home?"+query.toString(),"GET",undefined,true,true,signal);}
 discoverCollections(profile:string,options:{locale?:string}={},signal?:AbortSignal){const query=new URLSearchParams();if(options.locale)query.set("locale",options.locale);const suffix=query.toString();return this.request<CollectionsResponse>("/v1/profiles/"+encodeURIComponent(profile)+"/discover/collections"+(suffix?"?"+suffix:""),"GET",undefined,true,true,signal);}
 publicPersonSearch(query:string,language:string,page:number,signal?:AbortSignal){return this.request<PersonSearchResult[]>("/v1/public/person-search","POST",{query,language,page},false,true,signal);}
 people(profile:string,body:{query?:string;language?:string;page?:number}={},signal?:AbortSignal){return this.request<PersonSearchResult[]>("/v1/profiles/"+encodeURIComponent(profile)+"/people","POST",body,true,true,signal);}
 feedback(profile:string,body:{item:string;signal:"like"|"dislike"|"not_interested"|"hide"}|{reset:true}){return this.request<{ok:boolean;revision:number}>("/v1/profiles/"+encodeURIComponent(profile)+"/recommendations/feedback","POST",body);}
 async entries(profile:string,kind:"continue"|"history"|"watchlist"|"sync"){let cursor=0;const items:Page["entries"]=[];for(let i=0;i<20;i++){const page=await this.collection(profile,kind,cursor);if(!Array.isArray(page.entries)||page.entries.length>50||!Number.isSafeInteger(page.cursor)||page.cursor<cursor||(page.more&&page.cursor===cursor))throw new Error("Invalid library response");items.push(...page.entries);if(!page.more)return items;cursor=page.cursor;}throw new Error("Library exceeds this preview's 1,000 entry limit.");}
 calendar(profile:string,options:{from:string;to:string;language?:string;locale?:string},signal?:AbortSignal){const query=new URLSearchParams({from:options.from,to:options.to});if(options.language)query.set("language",options.language);if(options.locale)query.set("locale",options.locale);return this.request<CalendarPayload>("/v1/profiles/"+encodeURIComponent(profile)+"/calendar?"+query.toString(),"GET",undefined,true,true,signal);}
 notifications(profile:string,options:{language?:string;locale?:string}={},signal?:AbortSignal){const query=new URLSearchParams();if(options.language)query.set("language",options.language);if(options.locale)query.set("locale",options.locale);const suffix=query.toString();return this.request<NotificationsPayload>("/v1/profiles/"+encodeURIComponent(profile)+"/notifications"+(suffix?"?"+suffix:""),"GET",undefined,true,true,signal);}
 notificationPreferences(profile:string,signal?:AbortSignal){return this.request<{preferences:NotificationPreferences;revision:number}>("/v1/profiles/"+encodeURIComponent(profile)+"/notifications/preferences","GET",undefined,true,true,signal);}
 setNotificationPreferences(profile:string,preferences:NotificationPreferences){return this.request<{preferences:NotificationPreferences;revision:number}>("/v1/profiles/"+encodeURIComponent(profile)+"/notifications/preferences","PUT",preferences);}
 notificationAction(profile:string,id:string,action:"read"|"unread"|"dismiss"){return this.request<{ok:boolean}>("/v1/profiles/"+encodeURIComponent(profile)+"/notifications/"+encodeURIComponent(id),"POST",{action});}
 notificationReadAll(profile:string){return this.request<{ok:boolean;read:number}>("/v1/profiles/"+encodeURIComponent(profile)+"/notifications/read-all","POST",{});}
 /** Find only the selected checkpoint, including deleted revisions. Incomplete
  * reads must never be interpreted as a new item at revision zero. */
 async checkpoint(profile:string,item:string,signal?:AbortSignal){
  let cursor=0;
  for(let i=0;i<20;i++){
   const page=await this.collection(profile,"sync",cursor,signal);
   if(!Array.isArray(page.entries)||page.entries.length>50||!Number.isSafeInteger(page.cursor)||page.cursor<cursor||(page.more&&page.cursor===cursor))throw new Error("Invalid checkpoint response");
   const entry=page.entries.find(e=>e.item===item&&e.kind==="progress");
   if(entry){if(!Number.isSafeInteger(entry.revision)||entry.revision<=0||entry.revision>page.cursor)throw new Error("Invalid checkpoint revision");return entry;}
   if(!page.more)return null;
   cursor=page.cursor;
  }
  throw new Error("Checkpoint lookup incomplete");
 }
 sync(profile:string,item:string,base:number,progress:Progress,key:string){return this.request<{revisions:number[]}>("/v1/profiles/"+encodeURIComponent(profile)+"/sync","POST",{changes:[{key,kind:"progress",item,base,...progress}]});}
}
