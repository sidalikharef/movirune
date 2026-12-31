/* SPDX-License-Identifier: GPL-3.0-or-later */
const grant="accepted-v1";
export const peerConsentKey=(profileId:string)=>"movirune.peer-consent.v1."+Array.from(profileId,c=>c.codePointAt(0)!.toString(16)).join("-");
export async function decidePeerPermission(profileId:string,active:()=>boolean,read:(key:string)=>Promise<string|null>,write:(key:string,value:string)=>Promise<void>,confirm:()=>Promise<boolean>):Promise<boolean>{
 if(!profileId||!active())return false;
 const key=peerConsentKey(profileId);
 if(await read(key)===grant)return active();
 if(!active()||!await confirm()||!active())return false;
 await write(key,grant);
 return active();
}
