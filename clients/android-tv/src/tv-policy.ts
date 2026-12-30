/* SPDX-License-Identifier: GPL-3.0-or-later */
import {authorizedMedia,providerURL,mediaIdentity,type Profile,type PlaybackTarget,type Media,type Entry,isProgress} from "./shared/contracts.ts";
import {enabledProviderInfo,streamQuery,type MobileSource} from "./shared/sources.ts";
import {restoreFocus,gridMove,tvSpacing} from "./shared/tv-navigation.ts";
export function adultPlayback(profile:Profile|null){return !!profile&&profile.system_kind!=="kids"&&Number.isInteger(profile.max_age)&&profile.max_age>=18;}
export function profileList(value:unknown):Profile[]{
 if(!Array.isArray(value)||value.length>50)throw Error("Invalid profile list.");
 return value.filter((p):p is Profile=>!!p&&typeof p.id==="string"&&p.id.length>0&&p.id.length<=128&&typeof p.name==="string"&&typeof p.avatar==="string"&&typeof p.locked==="boolean"&&Number.isInteger(p.max_age)&&(p.system_kind===undefined||p.system_kind===""||p.system_kind==="kids"));
}
export function visibleMedia(items:unknown):Media[]{
 if(!Array.isArray(items))throw Error("Invalid catalogue.");
 return items.filter((m):m is Media=>!!m&&typeof m.Name==="string"&&typeof m.id==="string"&&!!mediaIdentity(m.id)).slice(0,120);
}
export function privateLabel(value:string,fallback:string){
 if(!value||/:\/\/|magnet:|bearer\s|(?:token|password|secret|api[_-]?key)\s*[:=]/i.test(value))return fallback;
 return value.replace(/[\u0000-\u001f]/g," ").trim().slice(0,120)||fallback;
}
/** Only an operator-controlled public HTTPS origin, without credentials,
 * non-default port, query tokens or fragments, can be offered to the native
 * player. No remote media is requested at source-discovery time. */
export function tvMediaOrigin(raw:string):string {
 if(!raw)return "";
 const parsed=providerURL(raw);
 if(raw!==parsed.origin)throw Error("Invalid authorized TV media origin.");
 return parsed.origin;
}
export function canPlayTVSource(raw:string,origin:string,profile:Profile|null,confirmed:boolean){
 if(!adultPlayback(profile))throw Error("Adult profile required.");
 if(raw.length>4096)throw Error("Media location too long.");
 const parsed=providerURL(raw);
 if(parsed.search||parsed.hash)throw Error("Signed links and query parameters are not supported on TV.");
 return authorizedMedia(parsed.href,tvMediaOrigin(origin),confirmed,false);
}
export function authorizedTVSources(raw:unknown,origin:string,profile:Profile|null):MobileSource[]{
 if(!adultPlayback(profile))return [];
 if(!Array.isArray(raw))throw Error("Invalid source response.");
 const rows:MobileSource[]=[],seen=new Set<string>();
 for(const item of raw.slice(0,20)){
  if(!item||typeof item!=="object")continue;
  const row=item as Record<string,unknown>;
  const provider=privateLabel(typeof row.provider==="string"?row.provider:"","Configured provider");
  // Render only bounded printable provider metadata, never source URLs, tokens,
  // trackers, credentials, raw payloads or hidden file identifiers.
  const name=privateLabel(typeof row.name==="string"?row.name:"","Source candidate");
  const detail=privateLabel(typeof row.detail==="string"?row.detail:"","");
  const base:MobileSource={key:"source-"+rows.length,provider,name,detail};
  const rawURL=typeof row.url==="string"?row.url:"";
  if(row.kind!=="https"||!rawURL){
   base.reason=row.kind==="info"?"Provider returned information only, not playable media.":"This result is not an authorized direct video file.";
  }else if(row.transport&&row.transport!=="progressive"){
   base.reason="This transport is not supported by the TV player.";
  }else if(!origin){
   base.reason="Direct video candidate; no authorized TV media origin is configured.";
  }else{
   try{base.url=canPlayTVSource(rawURL,origin,profile,true);}
   catch{base.reason="Not a supported MP4 on this TV's authorized media origin.";}
  }
  const key=JSON.stringify([provider,name,detail,base.url||"",base.reason||""]);
  if(seen.has(key))continue;seen.add(key);rows.push(base);
 }
 return rows;
}
export function configuredProviders(raw:unknown,profile:Profile|null){return adultPlayback(profile)?enabledProviderInfo(raw,"android").map(x=>({...x,name:privateLabel(x.name,"Configured provider")})):[];}
export function targetQuery(target:PlaybackTarget){return streamQuery(target.item,target.imdb);}
export function savedTarget(entry:Entry,media:Media):PlaybackTarget|null{
 const id=mediaIdentity(entry.item);if(!id||id.parent!==media.id||!isProgress(entry.value))return null;
 if(id.kind==="tv"&&(id.season===undefined||id.episode===undefined))return null;
 return {item:entry.item,title:id.kind==="tv"?media.Name+" · S"+id.season+" E"+id.episode:media.Name,series:id.kind==="tv"?id.parent:undefined,imdb:media.IMDB,progress:entry.value};
}
export const tvFocus={restore:restoreFocus,move:gridMove,spacing:tvSpacing};

export type TVSourceState = "restricted"|"no-providers"|"no-results"|"partially-unavailable"|"unavailable"|"results";
export type TVSourceCatalog = {
 providers:ReturnType<typeof configuredProviders>; sources:MobileSource[];
 state:TVSourceState; attempted:number; errors:number;
};
type SourceClient={
 addons(profile:string,signal?:AbortSignal):Promise<unknown>;
 streams(profile:string,type:"movie"|"series",id:string,signal?:AbortSignal):Promise<unknown>;
};
export async function loadTVSourceCatalog(client:SourceClient,profile:Profile|null,target:PlaybackTarget,origin:string,signal:AbortSignal):Promise<TVSourceCatalog>{
 const empty:TVSourceCatalog={providers:[],sources:[],state:"restricted",attempted:0,errors:0};
 if(!adultPlayback(profile))return empty;
 const check=()=>{if(signal.aborted)throw Error("Source lookup canceled.");};
 check();
 let providers:TVSourceCatalog["providers"];
 try{providers=configuredProviders(await client.addons(profile!.id,signal),profile);}
 catch{check();return {...empty,state:"unavailable",errors:1};}
 check();
 if(!providers.length)return {...empty,providers,state:"no-providers"};
 const query=targetQuery(target);
 if(!query)throw Error("Choose an actual movie or released episode.");
 const sources:MobileSource[]=[],seen=new Set<string>();
 let attempted=0,errors=0;
 // The existing account API resolves enabled profile providers. It does not
 // hand the TV their manifests, tokens, trackers or raw provider URLs.
 // There are at most two desktop-compatible identifiers, not arbitrary URLs.
 for(const id of query.ids.slice(0,2)){
  check();attempted++;
  try{
   const rows=authorizedTVSources(await client.streams(profile!.id,query.type,id,signal),origin,profile);
   check();
   for(const row of rows){
    if(sources.length>=40)break;
    const key=JSON.stringify([row.provider,row.name,row.detail,row.url||"",row.reason||""]);
    if(seen.has(key))continue;seen.add(key);sources.push({...row,key:"source-"+sources.length});
   }
  }catch{check();errors++;}
 }
 return {providers,sources,attempted,errors,state:errors===attempted?"unavailable":errors?"partially-unavailable":sources.length?"results":"no-results"};
}

/** Recommendations aren't always certificate-filtered by the provider. Keep
 * them off restricted profiles; each selected title is verified afresh. */
export function relatedTitles(raw:unknown,parent:string,profile:Profile|null):Media[]{
 if(!adultPlayback(profile)||!Array.isArray(raw))return [];
 const seen=new Set<string>([parent]);
 return visibleMedia(raw).filter(m=>{if(seen.has(m.id))return false;seen.add(m.id);return true;}).slice(0,12);
}
