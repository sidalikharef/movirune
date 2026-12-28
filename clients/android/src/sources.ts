/* SPDX-License-Identifier: GPL-3.0-or-later */
import {authorizedMedia,mediaIdentity} from "./contracts.ts";

export type StreamQuery={type:"movie"|"series";ids:string[]};
export type MobileSource={key:string;provider:string;name:string;detail:string;url?:string;reason?:string};
export function streamQuery(item:string,imdb?:string):StreamQuery|null{
  const media=mediaIdentity(item);
  if(!media||media.kind==="tv"&&(media.season===undefined||media.episode===undefined))return null;
  const suffix=media.kind==="tv"?":"+media.season+":"+media.episode:"";
  const ids=[...(/^tt[0-9]{6,12}$/.test(imdb||"")?[imdb!+suffix]:[]),media.parent+suffix];
  return {type:media.kind==="tv"?"series":"movie",ids:[...new Set(ids)]};
}
/** The authenticated existing account service resolves only enabled profile
 * providers. The Expo native player does not implement the desktop's hardened
 * redirect/DNS transport. Only an explicit trusted HTTPS media origin can
 * play progressive MP4; other provider results remain clearly desktop-only.
 * The raw target URL is never displayed, persisted or logged. */
export function mobileSources(raw:unknown,trustedOrigin:string,kids:boolean):MobileSource[]{
  if(kids||!Array.isArray(raw))return [];
  const out:MobileSource[]=[];
  const seen=new Set<string>();
  for(const row of raw.slice(0,20)){
    if(!row||typeof row!=="object")continue;
    const v=row as Record<string,unknown>;
    const provider=typeof v.provider==="string"?v.provider.slice(0,120):"Configured provider";
    const name=typeof v.name==="string"?v.name.slice(0,120):provider;
    const detail=typeof v.detail==="string"?v.detail.slice(0,200):"";
    const u=typeof v.url==="string"?v.url:"";
    const unique=[provider,name,detail,u].join("\0");
    if(seen.has(unique))continue;
    seen.add(unique);
    const base={key:"source-"+out.length,provider,name,detail};
    if(v.kind!=="https"||!u){out.push({...base,reason:"This source is not direct HTTPS media."});continue;}
    try{out.push({...base,url:authorizedMedia(u,trustedOrigin,true,false)});}
    catch{out.push({...base,reason:"Playback is desktop-only or outside the trusted mobile media host."});}
  }
  return out;
}

export function enabledStreamProviderNames(raw:unknown):string[]{
  if(!Array.isArray(raw))throw new Error("Invalid profile provider response.");
  const names=new Set<string>();
  for(const item of raw.slice(0,128)){
    if(!item||typeof item!=="object")continue;
    const row=item as {enabled?:unknown;manifest?:{name?:unknown;resources?:unknown}};
    if(row.enabled!==true||!Array.isArray(row.manifest?.resources)||!row.manifest.resources.includes("stream"))continue;
    if(typeof row.manifest.name==="string"&&row.manifest.name.trim())names.add(row.manifest.name.slice(0,120));
  }
  return [...names];
}

export type ProviderInfo={name:string;desktopConfigRequired:boolean;desktopOnlyPlatform:boolean};
export function enabledProviderInfo(raw:unknown,platform:"ios"|"android"):ProviderInfo[]{
 if(!Array.isArray(raw))throw new Error("Invalid profile provider response.");
 const names=new Map<string,ProviderInfo>();
 for(const item of raw.slice(0,128)){
   if(!item||typeof item!=="object")continue;
   const row=item as {enabled?:unknown;manifest?:{name?:unknown;resources?:unknown;needsConfig?:unknown;platforms?:unknown}};
   const m=row.manifest;
   if(row.enabled!==true||!Array.isArray(m?.resources)||!m.resources.includes("stream")||typeof m.name!=="string"||!m.name.trim())continue;
   const name=m.name.slice(0,120);
   names.set(name,{name,desktopConfigRequired:m.needsConfig===true,desktopOnlyPlatform:Array.isArray(m.platforms)&&m.platforms.length>0&&!m.platforms.includes(platform)});
 }
 return [...names.values()];
}
