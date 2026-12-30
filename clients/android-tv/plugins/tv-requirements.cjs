const {withAndroidManifest,withDangerousMod,withGradleProperties}=require('expo/config-plugins');
const fs=require('node:fs'),path=require('node:path');
const SUPPORTED_ABIS=['armeabi-v7a','arm64-v8a','x86_64'];
function androidAbis(raw=SUPPORTED_ABIS.join(',')){
 const abis=raw.split(',');
 if(!abis.length||abis.some(abi=>!SUPPORTED_ABIS.includes(abi))||new Set(abis).size!==abis.length)throw Error('Invalid Movirune TV ABI selection');
 return abis.join(',');
}
module.exports=function tvRequirements(config){
 const abis=androidAbis(process.env.MOVIRUNE_ANDROID_ABIS);
 config=withGradleProperties(config,c=>{c.modResults=c.modResults.filter(x=>x.type!=='property'||x.key!=='reactNativeArchitectures');c.modResults.push({type:'property',key:'reactNativeArchitectures',value:abis});return c;});
 config=withDangerousMod(config,['android',async c=>{const dir=path.join(c.modRequest.platformProjectRoot,'app/src/main/res/xml');fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'movirune_loopback.xml'),'<?xml version="1.0" encoding="utf-8"?><network-security-config><base-config cleartextTrafficPermitted="false"/><domain-config cleartextTrafficPermitted="true"><domain includeSubdomains="false">127.0.0.1</domain></domain-config></network-security-config>');return c;}]);
 return withAndroidManifest(config,c=>{
 const m=c.modResults.manifest;
 m.application[0].$['android:usesCleartextTraffic']='false';
 m.application[0].$['android:networkSecurityConfig']='@xml/movirune_loopback';
 const features=m['uses-feature']??(m['uses-feature']=[]);
 for(const [name,required] of [['android.software.leanback','true'],['android.hardware.touchscreen','false']]){
  const old=features.find(f=>f.$?.['android:name']===name);
  if(old){old.$['android:required']=required;}else features.push({$: {'android:name':name,'android:required':required}});
 }
 return c;
});};

module.exports.androidAbis=androidAbis;
