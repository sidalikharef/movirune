// SPDX-License-Identifier: GPL-3.0-or-later
import {requireOptionalNativeModule} from "expo";
import {peerCapability} from "./peerCapability";
type NativePeer={startDiagnostic:()=>Promise<string>;stopDiagnostic:()=>Promise<void>};
const native=requireOptionalNativeModule<NativePeer>("MoviruneTransport");
export const peerAvailable=!!native;
let sequence:Promise<void>=Promise.resolve();
// Serialize lifecycle calls so a previous screen cannot cancel a new session.
function enqueue<T>(fn:()=>Promise<T>):Promise<T>{
 const next=sequence.then(fn,fn);
 sequence=next.then(()=>{},()=>{});
 return next;
}
export function openPeerDiagnostic(){
 let closed=false;
 const ready=enqueue(async()=>{
  if(!native)throw new Error("Native peer test requires the standalone Movirune build.");
  if(closed)throw new Error("Peer test canceled.");
  try{
   const url=peerCapability(await native.startDiagnostic());
   if(closed)throw new Error("Peer test canceled.");
   return url;
  }catch(e){await native.stopDiagnostic().catch(()=>{});throw e;}
 });
 return {ready,close:()=>{
   if(closed)return;closed=true;
   void enqueue(async()=>{await native?.stopDiagnostic().catch(()=>{});});
 }};
}
