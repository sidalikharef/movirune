/* SPDX-License-Identifier: GPL-3.0-or-later */
import * as SecureStore from "expo-secure-store";

// Scope this decision to the local installation and the profile, and version
// the key so changes to the disclosed behavior can require fresh consent.
import {decidePeerPermission,grantPeerPermission,hasPeerPermission,peerConsentKey} from "./peerConsentPolicy";
const disclosure="Peers can see your IP address. Playback may upload pieces and use up to 8 GiB of private cache. Enable BitTorrent only for distributions you have permission to receive and share. This device remembers your choice for this profile; you can revoke it in About.";
export {disclosure as peerDisclosure};
export async function hasPeerConsent(profileId:string):Promise<boolean>{
 return hasPeerPermission(profileId,()=>true,key=>SecureStore.getItemAsync(key));
}
export async function grantPeerConsent(profileId:string):Promise<boolean>{
 return grantPeerPermission(profileId,()=>true,(key,value)=>SecureStore.setItemAsync(key,value,{keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY}));
}
export async function authorizePeer(profileId:string,active:()=>boolean):Promise<boolean>{
 return decidePeerPermission(profileId,active,key=>SecureStore.getItemAsync(key),(key,value)=>SecureStore.setItemAsync(key,value,{keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY}),async()=>true);
}
export async function revokePeer(profileId:string):Promise<void>{
 if(!profileId)throw Error("Missing profile");
 await SecureStore.deleteItemAsync(peerConsentKey(profileId));
}
