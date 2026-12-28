// SPDX-License-Identifier: GPL-3.0-or-later
// Permit only the native player's random-capability 127.0.0.1 endpoint.
// No blanket Android cleartext allowance; Apple ATS remains on for remote URLs.
const {withAndroidManifest,withDangerousMod,withInfoPlist,withGradleProperties}=require("expo/config-plugins");
const fs=require("node:fs");
const path=require("node:path");
module.exports=config=>{
 config=withAndroidManifest(config,mod=>{
  const app=mod.modResults.manifest.application[0];
  app.$["android:networkSecurityConfig"]="@xml/movirune_loopback";
  app.$["android:usesCleartextTraffic"]="false";
  return mod;
 });
 config=withGradleProperties(config,mod=>{
  mod.modResults=mod.modResults.filter(item=>item.type!=="property"||item.key!=="reactNativeArchitectures");
  mod.modResults.push({type:"property",key:"reactNativeArchitectures",value:"arm64-v8a,x86_64"});
  return mod;
 });
 config=withDangerousMod(config,["android",async mod=>{
  const dir=path.join(mod.modRequest.platformProjectRoot,"app/src/main/res/xml");
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,"movirune_loopback.xml"),'<?xml version="1.0" encoding="utf-8"?>\n<network-security-config><base-config cleartextTrafficPermitted="false"/><domain-config cleartextTrafficPermitted="true"><domain includeSubdomains="false">127.0.0.1</domain></domain-config></network-security-config>\n');
  return mod;
 }]);
 return withInfoPlist(config,mod=>{
  mod.modResults.NSAppTransportSecurity={...mod.modResults.NSAppTransportSecurity,NSAllowsLocalNetworking:true};
  return mod;
 });
};
