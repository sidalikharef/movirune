/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useEffect,useMemo,useRef,useState} from "react";
import {Text,View} from "react-native";
import qrcode from "qrcode-generator";
import type {Client} from "./shared/api";
import {pairingStart,pairingPoll,type DeviceStart} from "./pairing";
import {color,FocusButton,Loading,Message,usePx} from "./TVUI";
function QR({value,size}:{value:string;size:number}){
 const matrix=useMemo(()=>{const code=qrcode(0,"M");code.addData(value,"Byte");code.make();return Array.from({length:code.getModuleCount()},(_,y)=>Array.from({length:code.getModuleCount()},(_,x)=>code.isDark(y,x)));},[value]);
 const cell=Math.max(1,Math.floor(size/(matrix.length+8))),quiet=4*cell;
 // A white four-module quiet zone and integer pixels keep the TV code scannable.
 return <View accessibilityLabel="Scan this code with your phone camera" style={{backgroundColor:"#fff",padding:quiet,alignSelf:"center"}}>{matrix.map((row,y)=><View key={y} style={{flexDirection:"row",height:cell}}>{row.reduce<{dark:boolean;length:number}[]>((runs,dark)=>{const last=runs[runs.length-1];if(last?.dark===dark)last.length++;else runs.push({dark,length:1});return runs;},[]).map((run,x)=><View key={x} style={{width:cell*run.length,height:cell,backgroundColor:run.dark?"#000":"#fff"}}/>)}</View>)}</View>;
}
export function Pairing({client,remember,onApproved,onPassword,intent="signin"}:{client:Client;remember:boolean;onApproved:()=>Promise<void>;onPassword:()=>void;intent?:"signin"|"register"}){
 const px=usePx(),register=intent==="register",[start,setStart]=useState<Pick<DeviceStart,"userCode"|"verificationUri"|"verificationUriComplete">|null>(null),[status,setStatus]=useState("Preparing your secure code…"),[error,setError]=useState(""),[attempt,setAttempt]=useState(0),[expired,setExpired]=useState(false);
 const approve=useRef(onApproved);approve.current=onApproved;const rememberRef=useRef(remember);rememberRef.current=remember;
 useEffect(()=>{const c=new AbortController();let deviceToken:string|undefined,timer:ReturnType<typeof setTimeout>|undefined,deadline=0,done=false;
  setStart(null);setExpired(false);setError("");setStatus("Preparing your secure code…");
  const next=(seconds:number)=>{timer=setTimeout(()=>void poll(),Math.max(0,Math.min(seconds*1000,deadline-Date.now())));};
  async function poll(){if(c.signal.aborted)return;if(Date.now()>=deadline){setExpired(true);setStatus("Code expired.");return;}
   try{const response=pairingPoll(await client.request("/v1/device/poll","POST",{deviceToken},false,false,c.signal));if(c.signal.aborted)return;
    if(response.status==="expired"){setExpired(true);setStatus("Code expired.");return;}
    if(response.status==="approved"){setStatus("Pairing approved. Opening profiles…");await client.acceptPairing(response,rememberRef.current,c.signal);if(c.signal.aborted)return;done=true;await approve.current();return;}
    setStatus(response.status==="slow_down"?"Waiting for phone approval…":register?"Scan with your phone to create a free account, then confirm this TV.":"Scan and approve on your phone.");next(response.interval);
   }catch{if(!c.signal.aborted){setError("Pairing could not be confirmed. Generate a new code or use password sign-in.");setExpired(true);}}
  }
  void client.request("/v1/device/start","POST",{device:"Android TV"},false,false,c.signal).then(value=>{if(c.signal.aborted)return;const session=pairingStart(value,client.origin);deviceToken=session.deviceToken;deadline=Date.now()+session.expiresIn*1000;setStart({userCode:session.userCode,verificationUri:session.verificationUri,verificationUriComplete:session.verificationUriComplete});setStatus(register?"Scan with your phone to create a free account, then confirm this TV.":"Scan and approve on your phone.");next(session.interval);}).catch(()=>{if(!c.signal.aborted){setError("Phone pairing is not available on this server yet.");setExpired(true);}});
  return()=>{c.abort();if(timer)clearTimeout(timer);if(deviceToken&&!done)void client.request("/v1/device/cancel","POST",{deviceToken},false,false).catch(()=>{});};
 },[client,attempt]);
 return <View style={{gap:px(8),alignItems:"center"}}>
   {start&&!expired?<><QR value={start.verificationUriComplete} size={px(160)}/><Text selectable={false} style={{fontSize:px(23),letterSpacing:px(3),fontWeight:"900",color:color.ink}}>{start.userCode}</Text><Text numberOfLines={1} style={{fontSize:px(12),color:color.muted,maxWidth:"100%"}}>{start.verificationUri}</Text></>:!expired?<Loading label="Creating code…"/>:null}
   <Text style={{fontSize:px(14),color:color.muted,textAlign:"center"}}>{status}</Text><Message text={error}/>
   {expired?<FocusButton label="Generate new code" onPress={()=>setAttempt(n=>n+1)} preferred/>:null}
   <FocusButton label="Use password instead" onPress={onPassword} preferred={!expired}/>
 </View>;
}
