/* SPDX-License-Identifier: GPL-3.0-or-later */
export type DeviceStart={deviceToken:string;userCode:string;verificationUri:string;verificationUriComplete:string;expiresIn:number;interval:number};
export function pairingStart(value:unknown,origin:string):DeviceStart{
 if(!value||typeof value!=="object")throw Error("Invalid device response.");
 const v=value as DeviceStart;
 if(typeof v.deviceToken!=="string"||v.deviceToken.length!==43||!/^[A-Za-z0-9_-]+$/.test(v.deviceToken)||typeof v.userCode!=="string"||!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/.test(v.userCode)||typeof v.verificationUri!=="string"||typeof v.verificationUriComplete!=="string"||!Number.isInteger(v.expiresIn)||v.expiresIn<1||v.expiresIn>600||!Number.isInteger(v.interval)||v.interval<5||v.interval>60)throw Error("Invalid device response.");
 const base=new URL(v.verificationUri),full=new URL(v.verificationUriComplete);
 if(base.origin!==origin||full.origin!==origin||base.pathname!=="/device"||full.pathname!=="/device"||base.username||base.password||full.username||full.password||base.hash||full.hash||base.search||[...full.searchParams.keys()].length!==1||full.searchParams.get("code")!==v.userCode||full.searchParams.has("deviceToken"))throw Error("Unexpected pairing destination.");
 return v;
}
export function pairingPoll(value:unknown){
 if(!value||typeof value!=="object")throw Error("Invalid pairing response.");
 const v=value as {status:string;interval:number;access?:unknown;refresh?:unknown};
 if(!["pending","slow_down","expired","approved"].includes(v.status)||!Number.isInteger(v.interval)||v.interval<5||v.interval>120)throw Error("Invalid pairing response.");
 if(v.status==="approved"&&(typeof v.access!=="string"||!v.access||typeof v.refresh!=="string"||!v.refresh))throw Error("Invalid approved account session.");
 return v;
}
