/* SPDX-License-Identifier: GPL-3.0-or-later */
import { providerLookupMessage } from "./providerReply.ts";
import { installations, providerSources, resourceURL, type MobileSource } from "./shared/sources.ts";
import type { PlaybackTarget, Profile } from "./shared/contracts.ts";
import {rankSources} from "./source-presentation.ts";
import { adultPlayback, configuredProviders, targetQuery, type TVSourceCatalog } from "./tv-policy.ts";
type Client = {addons(profile:string,signal?:AbortSignal):Promise<unknown>};
export async function nativeCatalog(client:Client,profile:Profile|null,target:PlaybackTarget,fetchStreams:(url:string)=>Promise<unknown>,signal:AbortSignal):Promise<TVSourceCatalog>{
 const empty:TVSourceCatalog={providers:[],sources:[],state:"restricted",attempted:0,errors:0};
 if(!adultPlayback(profile))return empty;
 const check=()=>{if(signal.aborted)throw Error("Source lookup canceled.");};
 check();const query=targetQuery(target);
 if(!query)throw Error("Choose an actual movie or episode.");
 let raw:unknown,providers:TVSourceCatalog["providers"];
 try{raw=await client.addons(profile!.id,signal);check();providers=configuredProviders(raw,profile);}catch{check();return {...empty,state:"unavailable",errors:1};}
 if(!providers.length)return {...empty,state:"no-providers"};
 const sources:MobileSource[]=[];let attempted=0,errors=0;
 for(const addon of installations(raw,query,false).slice(0,32)){
  check();const blocked=(reason:string)=>sources.push({key:addon.id+"-status",provider:addon.name,name:addon.name,detail:"",reason});
  if(addon.reason){blocked(addon.reason);continue;}
  if(addon.needsConfig){blocked("Complete this provider's account configuration on desktop first.");continue;}
  let result:MobileSource[]=[];let failure="";
  for(const id of addon.ids.slice(0,2)){
   check();attempted++;
   try{const rows=providerSources(await fetchStreams(resourceURL(addon,null,query.type,id)),addon,false);check();if(rows.length)result=rows;if(rows.some(r=>r.play))break;}
   catch(error){check();failure||=providerLookupMessage(error);errors++;}
  }
  if(result.length){
   // Retain a bounded union of the top candidates for each sort; a large
   // quality-first provider response must not discard the best-reported peers.
   const seen=new Set<string>();
   const picks=[...rankSources(result,"peers").slice(0,20),...rankSources(result,"balanced").slice(0,20),...rankSources(result,"quality").slice(0,10)];
   sources.push(...picks.filter(row=>!seen.has(row.key)&&!!seen.add(row.key)).slice(0,40));
  }
  else blocked(failure||"Provider returned no sources for this title.");
  if(sources.length>=40)break;
 }
 return {providers,sources:sources.slice(0,40),attempted,errors,state:errors&&errors===attempted?"unavailable":errors?"partially-unavailable":sources.length?"results":"no-results"};
}
