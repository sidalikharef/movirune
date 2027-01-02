/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useCallback,useEffect,useRef,useState,type ReactNode} from "react";
import {ActivityIndicator,BackHandler,Pressable,StatusBar,StyleSheet,Text,View,useTVEventHandler} from "react-native";
import {color,FocusButton,usePx,useTVLayout} from "./TVUI";
import {fractions,loadingLabel,timeLabel,type PlaybackPhase} from "./playback-display";
type Props={
 title:string; children:ReactNode;phase:PlaybackPhase;firstFrame:boolean;remoteLabel?:string;
 playing:boolean;playIntent?:boolean;position:number;duration:number;buffered:number;
 error?:string;busy?:boolean;canSeek?:boolean;audio?:boolean;subtitles?:boolean;
 onPlayPause:()=>void;onSeek:(seconds:number)=>void;onRetry?:()=>void;
 onAudio?:()=>void;onSubtitles?:()=>void;onLeave:()=>void;onSave?:()=>void;canSave?:boolean;
};
const IDLE_MS=4000,STALL_MS=22000;
/** Full-bleed media surface with a remote-first transient control layer.
 * No permanent title, action rail or modal consent overlay. */
export function CinemaPlayer(p:Props){
 const px=usePx(),layout=useTVLayout();
 const [visible,setVisible]=useState(true),[menu,setMenu]=useState(false),[stalled,setStalled]=useState(false);
 const timer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const canHide=p.phase==="ready"&&p.firstFrame&&p.playing&&!p.busy&&!p.error&&!menu;
 const clear=useCallback(()=>{if(timer.current!==null){clearTimeout(timer.current);timer.current=null;}},[]);
 const reveal=useCallback(()=>{setVisible(true);clear();if(canHide)timer.current=setTimeout(()=>setVisible(false),IDLE_MS);},[canHide,clear]);
 useEffect(()=>{reveal();return clear;},[reveal,clear]);
 useTVEventHandler(event=>{if(event.eventType!=="focus"&&event.eventType!=="blur"&&event.eventType!=="longSelect")reveal();});
 useEffect(()=>{
  const sub=BackHandler.addEventListener("hardwareBackPress",()=>{if(p.busy)return true;reveal();setMenu(v=>!v);return true;});
  return()=>sub.remove();
 },[p.busy,reveal]);
 const ref=useRef({time:Date.now(),position:0,buffered:0,phase:p.phase});
 useEffect(()=>{
  const now=Date.now(),old=ref.current;
  if(old.phase!==p.phase||p.position!==old.position||p.buffered>old.buffered){
   ref.current={time:now,position:p.position,buffered:p.buffered,phase:p.phase};setStalled(false);
  }
 },[p.phase,p.position,p.buffered]);
 useEffect(()=>{
  if((p.phase!=="opening"&&p.phase!=="buffering")||p.playIntent===false){setStalled(false);return;}
  const id=setInterval(()=>{if(Date.now()-ref.current.time>=STALL_MS)setStalled(true);},1000);
  return()=>clearInterval(id);
 },[p.phase,p.playIntent]);
 const {played,buffered}=fractions(p.position,p.buffered,p.duration);
 const status=p.phase==="buffering"&&p.playIntent===false?"":loadingLabel(p.phase,p.firstFrame,stalled);
 const controlsVisible=visible||menu||Boolean(p.error)||p.busy||p.phase==="ended";
 const ready=p.phase==="ready"||p.phase==="ended";
 const control=(label:string,action:()=>void,preferred=false,disabled=false)=>
  <FocusButton key={label} label={label} preferred={preferred} disabled={disabled} onFocus={reveal} onPress={()=>{reveal();action();}}
   style={{backgroundColor:preferred?"#6852c7":"#222430",minHeight:px(46),paddingHorizontal:px(16),borderRadius:px(24)}}><Text style={{fontSize:px(15),fontWeight:"800",color:"#fff"}}>{label}</Text></FocusButton>;
 return <View style={styles.root}><StatusBar hidden/>{p.children}
  {p.remoteLabel?<View pointerEvents="none" style={[styles.remote,{top:px(18),right:px(24),paddingHorizontal:px(12),paddingVertical:px(6),borderRadius:px(20)}]}><Text style={{color:color.soft,fontSize:px(13),fontWeight:"800"}}>{p.remoteLabel}</Text></View>:null}
  {!controlsVisible?<Pressable accessibilityRole="button" accessibilityLabel="Show playback controls" focusable hasTVPreferredFocus onPress={reveal} style={StyleSheet.absoluteFill}/>:null}
  {status&&!p.error?<View pointerEvents="none" style={[styles.status,{padding:px(15),borderRadius:px(14),maxWidth:layout.inner*.68}]}>
   {stalled?<Text style={{color:"#f0c77f",fontSize:px(25),fontWeight:"900"}}>!</Text>:<ActivityIndicator color={color.soft} size="large"/>}<Text style={{color:"#fff",fontSize:px(20),fontWeight:"800",textAlign:"center"}}>{status}</Text>
   <Text style={{color:color.muted,fontSize:px(13),textAlign:"center"}}>{stalled?"No progress recently. Open the controls to retry or switch sources.":p.firstFrame&&p.buffered>p.position?"Buffered ahead: "+timeLabel(p.buffered-p.position):"Checking the media connection and decoder."}</Text>
  </View>:null}
  {controlsVisible?<View style={styles.chrome} pointerEvents="box-none">
   <View style={[styles.top,{paddingHorizontal:layout.gutter,paddingTop:px(21)}]} pointerEvents="none">
    <Text numberOfLines={1} style={{color:"white",fontSize:px(22),fontWeight:"900",maxWidth:"80%"}}>{p.title}</Text><Text style={{fontSize:px(11),letterSpacing:2,fontWeight:"800",color:color.soft}}>MOVIRUNE</Text>
   </View>
   {p.error?<View style={[styles.error,{marginHorizontal:layout.gutter,padding:px(15),borderRadius:px(12)}]}><Text accessibilityRole="alert" style={{color:"#ffe2da",fontSize:px(16),fontWeight:"700",textAlign:"center"}}>{p.error}</Text></View>:null}
   {!menu?<View style={[styles.bottom,{paddingHorizontal:layout.gutter,paddingBottom:px(22),gap:px(10)}]}>
    <View style={{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:px(12)}}><Text style={{color:"#fff",fontSize:px(14),fontWeight:"700"}}>{timeLabel(p.position)}</Text>
     <View style={{height:px(5),flex:1,backgroundColor:"#ffffff35",borderRadius:px(4),overflow:"hidden"}}><View style={{position:"absolute",left:0,top:0,bottom:0,width:buffered+"%",backgroundColor:"#ffffff65"}}/><View style={{position:"absolute",left:0,top:0,bottom:0,width:played+"%",backgroundColor:color.soft}}/></View>
     <Text style={{color:"#fff",fontSize:px(14),fontWeight:"700"}}>{p.duration>0?timeLabel(p.duration):"—"}</Text>
    </View>
    <View style={{flexDirection:"row",alignItems:"center",justifyContent:"center",gap:px(8),flexWrap:"wrap"}}>
     {control("↶ 10s",()=>p.onSeek(-10),false,!ready||!p.canSeek||!!p.busy)}
     {control(p.phase==="ended"?"⟳ Replay":(p.playIntent??p.playing)?"Ⅱ Pause":"▶ Play",p.onPlayPause,ready,!ready&&!p.firstFrame||!!p.busy)}
     {control("10s ↷",()=>p.onSeek(10),false,!ready||!p.canSeek||!!p.busy)}
     {p.audio&&p.onAudio?control("Audio",p.onAudio,false,!!p.busy):null}
     {p.subtitles&&p.onSubtitles?control("Subtitles",p.onSubtitles,false,!!p.busy):null}
     {(p.error||stalled)&&p.onRetry?control("Retry",p.onRetry,!ready,!!p.busy):null}
     {control("More · Exit",()=>setMenu(true),!ready&&!(p.error||stalled),!!p.busy)}
    </View>
    <Text style={{color:"#c5c6d4",fontSize:px(11),textAlign:"center"}}>D-pad to navigate · OK to select · Back for playback options</Text>
   </View>:<View style={[styles.exit,{padding:px(20),borderRadius:px(16),gap:px(9),width:Math.min(layout.inner,px(470))}]}>
    <Text style={{color:"#fff",fontSize:px(23),fontWeight:"900"}}>Playback options</Text>
    <Text style={{color:color.muted,fontSize:px(13)}}>Choose whether to keep your confirmed watch progress.</Text>
    {control("Continue watching",()=>setMenu(false),true,!!p.busy)}
    {p.onSave?control(p.busy?"Saving…":"Save progress and exit",p.onSave,false,!p.canSave||!!p.busy):null}
    {p.onRetry?control("Retry current source",()=>{setMenu(false);p.onRetry!();},false,!!p.busy):null}
    {control("Exit / choose another source",p.onLeave,false,!!p.busy)}
   </View>}
  </View>:null}
 </View>;
}
const styles=StyleSheet.create({
 root:{flex:1,backgroundColor:"#000",justifyContent:"center",alignItems:"center"},
 chrome:{...StyleSheet.absoluteFill,justifyContent:"space-between",alignItems:"center"},
 top:{width:"100%",flexDirection:"row",alignItems:"center",justifyContent:"space-between",backgroundColor:"#0009",paddingBottom:18},
 bottom:{width:"100%",backgroundColor:"#08090ee8",paddingTop:18},
 status:{position:"absolute",alignSelf:"center",alignItems:"center",gap:8,backgroundColor:"#11131be8",borderColor:"#39364a",borderWidth:1},
 error:{backgroundColor:"#612f34eb",alignSelf:"stretch"},
 exit:{position:"absolute",top:"18%",alignSelf:"center",backgroundColor:"#151722f5",borderWidth:1,borderColor:"#3d3c53",alignItems:"stretch"},
 remote:{position:"absolute",backgroundColor:"#2a1f4be6",borderWidth:1,borderColor:"#b8a4ff66"}
});
