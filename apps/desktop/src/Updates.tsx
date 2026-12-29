// SPDX-License-Identifier: GPL-3.0-or-later
import React, {useCallback, useEffect, useRef, useState} from "react";
import {Channel, invoke, isTauri} from "@tauri-apps/api/core";
import "./updates.css";

const en = {
 title:"Updates",auto:"Automatically check for updates",preview:"Include prereleases",
 check:"Check for updates", checking:"Checking…", current:"You’re up to date.",
 available:"Update available", start:"Update now", notes:"Release notes", dismiss:"Dismiss",
 downloading:"Downloading", installing:"Verifying and installing…", restart:"Restart Movirune",installed:"Installed. Restart to finish.",
 confirm:"Save your work before continuing. Install and allow Movirune to restart?",
 invalid:"Verification failed. Nothing was installed.", failed:"Could not complete the update.",
 canceled:"Authorization canceled or denied.", network:"Update service unavailable. Try again later.",
 interrupted:"Download interrupted. Please retry.", unconfigured:"This build has no trusted update key.",
 unsupported:"This installation uses an external package manager or is unsupported.",busy:"Another check is in progress."
};
const fr: typeof en = {
 title:"Mises à jour",auto:"Vérifier automatiquement les mises à jour",preview:"Inclure les préversions",
 check:"Rechercher des mises à jour", checking:"Recherche…", current:"Votre application est à jour.",
 available:"Mise à jour disponible", start:"Mettre à jour", notes:"Notes de version", dismiss:"Masquer",
 downloading:"Téléchargement", installing:"Vérification et installation…",restart:"Redémarrer Movirune",installed:"Installation terminée. Redémarrez pour finir.",
 confirm:"Enregistrez votre travail. Installer et autoriser le redémarrage de Movirune ?",
 invalid:"Échec de la vérification. Aucune installation.", failed:"Impossible de terminer la mise à jour.",
 canceled:"Autorisation annulée ou refusée.",network:"Service indisponible. Réessayez plus tard.",
 interrupted:"Téléchargement interrompu. Réessayez.",unconfigured:"Cette version ne possède pas de clé de confiance.",
 unsupported:"Installation gérée en externe ou incompatible.",busy:"Une vérification est en cours."
};
const ar:typeof en = {
 title:"التحديثات",auto:"البحث تلقائيًا عن التحديثات",preview:"تضمين الإصدارات التجريبية",
 check:"البحث عن تحديثات",checking:"جارٍ البحث…",current:"لديك أحدث إصدار.",
 available:"يتوفر تحديث",start:"تحديث الآن",notes:"ملاحظات الإصدار",dismiss:"إخفاء",
 downloading:"جارٍ التنزيل", installing:"جارٍ التحقق والتثبيت…",restart:"إعادة تشغيل موفيرون",installed:"تم التثبيت. أعد التشغيل للإنهاء.",
 confirm:"احفظ عملك قبل المتابعة. هل تريد التثبيت والسماح بإعادة تشغيل التطبيق؟",
 invalid:"تعذر التحقق. لم يتم تثبيت أي شيء.",failed:"تعذر إكمال التحديث.",
 canceled:"أُلغي طلب الإذن أو رُفض.",network:"خدمة التحديث غير متاحة. أعد المحاولة لاحقًا.",
 interrupted:"انقطع التنزيل. أعد المحاولة.", unconfigured:"لا يتوفر مفتاح موثوق للتحديث في هذا الإصدار.",
 unsupported:"يدير هذا التثبيت نظام خارجي أو أنه غير مدعوم.",busy:"هناك عملية بحث جارية."
};
type Config = {autostart:boolean; updatesDisabled?:boolean;previewUpdates?:boolean};
type Offer = {version:string;size:number;notes:string;target:string};
type Action = "check"|"manual"|"install"|"restart";
export function useUpdates(language:string) {
 const t=language==="ar"?ar:language==="fr"?fr:en;
 const [prefs,setPrefs]=useState<Config>();
 const [offer,setOffer]=useState<Offer|null>(null);
 const [status,setStatus]=useState<keyof typeof en>();
 const [dismissed,dismiss]=useState("");
 const [received,setReceived]=useState(0);
 const running=useRef(false);
 const run=useCallback(async(action:Action,preview:boolean,item?:Offer)=>{
   if(running.current)return;
   running.current=true;
   const progress=new Channel<number>();
   progress.onmessage=(n)=>{setReceived(n);if(n===item?.size)setStatus("installing")};
   if(action==="manual")dismiss("");
   if(action==="install"){setReceived(0);setStatus("downloading")}
   if(action==="check"||action==="manual")setStatus("checking");
   try {
    const result=await invoke<Offer|null>("desktop_update",{action,preview,version:item?.version??"",progress});
    if(action==="install"||action==="restart"){setStatus("installed");return}
    setOffer(result);setStatus(result?"available":"current");
   }catch(e){
     if(action==="check"||action==="manual")setOffer(null);
     setStatus(typeof e==="string"&&Object.prototype.hasOwnProperty.call(en,e)?e as keyof typeof en:"failed");
   }finally{running.current=false}
 },[]);
 useEffect(()=>{
   if(isTauri())void invoke<Config>("desktop_config_get").then(setPrefs).catch(()=>setStatus("failed"));
 },[]);
 useEffect(()=>{
   if(!prefs||prefs.updatesDisabled||status==="installed")return;
   const check=()=>void run("check",!!prefs.previewUpdates);
   const timer=setTimeout(check,2000);
   const repeat=setInterval(check,6*3600000);
   return ()=>{clearTimeout(timer);clearInterval(repeat)};
 },[prefs,run,status==="installed"]);
 if(!prefs)return {banner:null,settings:null};
 const preview=!!prefs.previewUpdates;
 const busy=status==="checking"||status==="installing"||status==="downloading";
 const done=status==="installed";
 async function save(patch:Partial<Config>){
   try{
    const config={...await invoke<Config>("desktop_config_get"),...patch};
    setPrefs(await invoke<Config>("desktop_config_set",{config}));
    if("previewUpdates" in patch){setOffer(null);setStatus(undefined);dismiss("")}
   } catch {setStatus("failed")}
 }
 const dir=language==="ar"?"rtl":"ltr";
 const format=(n:number)=>(n/1048576).toLocaleString(language,{maximumFractionDigits:1});
 const settings=<div dir={dir}>
   <h3>{t.title}</h3>
   <label className="mv-switch-row"><span>{t.auto}</span><input type="checkbox" disabled={busy||done} checked={!prefs.updatesDisabled} onChange={e=>void save({updatesDisabled:!e.currentTarget.checked})}/></label>
   <label className="mv-switch-row"><span>{t.preview}</span><input type="checkbox" disabled={busy||done} checked={preview} onChange={e=>void save({previewUpdates:e.currentTarget.checked})}/></label>
   <button className="mv-btn" disabled={busy||done} onClick={()=>void run("manual",preview)}>{t.check}</button>
   {status&&<p role="status">{t[status]}</p>}
 </div>;
 const banner=offer&&dismissed!==offer.version?<section dir={dir} className="mv-update">
   <strong role="status">{status&&t[status]} · <bdi>v{offer.version}</bdi></strong>
   {status==="downloading"&&<><progress max={offer.size} value={received} aria-label={t.downloading}/><bdi>{format(received)} / {format(offer.size)} MiB</bdi></>}
   {done?<button onClick={()=>void run("restart",preview)}>{t.restart}</button>:!busy&&<>
    <button onClick={()=>{if(window.confirm(t.confirm))void run("install",preview,offer)}}>{t.start}</button>
    <button onClick={()=>dismiss(offer.version)}>{t.dismiss}</button></>}
   {offer.notes&&<details><summary>{t.notes}</summary><p dir="auto">{offer.notes}</p></details>}
 </section>:null;
 return {settings,banner};
}
