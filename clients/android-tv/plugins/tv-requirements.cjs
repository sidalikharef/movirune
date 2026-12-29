const {withAndroidManifest}=require('expo/config-plugins');
module.exports=function tvRequirements(config){return withAndroidManifest(config,c=>{
 const m=c.modResults.manifest;
 const features=m['uses-feature']??(m['uses-feature']=[]);
 for(const [name,required] of [['android.software.leanback','true'],['android.hardware.touchscreen','false']]){
  const old=features.find(f=>f.$?.['android:name']===name);
  if(old){old.$['android:required']=required;}else features.push({$: {'android:name':name,'android:required':required}});
 }
 return c;
});};
