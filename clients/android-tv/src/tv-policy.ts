/* SPDX-License-Identifier: GPL-3.0-or-later */
import {authorizedMedia,mediaIdentity,type Profile,type PlaybackTarget,type Media,type Entry,isProgress} from "./shared/contracts.ts";
import {mobileSources,enabledProviderInfo,streamQuery,type MobileSource} from "./shared/sources.ts";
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
export function authorizedTVSources(raw:unknown,origin:string,profile:Profile|null):MobileSource[]{
 if(!adultPlayback(profile)||!origin)return [];
 return mobileSources(raw,origin,false).map(row=>({...row,provider:privateLabel(row.provider,"Configured source"),name:privateLabel(row.name,"Authorized source"),detail:privateLabel(row.detail,""),play:undefined}));
}
export function canPlayTVSource(raw:string,origin:string,profile:Profile|null,confirmed:boolean){if(!adultPlayback(profile))throw Error("Adult profile required.");return authorizedMedia(raw,origin,confirmed,false);}
export function configuredProviders(raw:unknown,profile:Profile|null){return adultPlayback(profile)?enabledProviderInfo(raw,"android").map(x=>({...x,name:privateLabel(x.name,"Configured provider")})):[];}
export function targetQuery(target:PlaybackTarget){return streamQuery(target.item,target.imdb);}
export function savedTarget(entry:Entry,media:Media):PlaybackTarget|null{
 const id=mediaIdentity(entry.item);if(!id||id.parent!==media.id||!isProgress(entry.value))return null;
 if(id.kind==="tv"&&(id.season===undefined||id.episode===undefined))return null;
 return {item:entry.item,title:id.kind==="tv"?media.Name+" · S"+id.season+" E"+id.episode:media.Name,series:id.kind==="tv"?id.parent:undefined,imdb:media.IMDB,progress:entry.value};
}
export const tvFocus={restore:restoreFocus,move:gridMove,spacing:tvSpacing};
