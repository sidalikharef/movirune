/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useEffect,useRef,useState} from "react";
import {AccessibilityInfo,ActivityIndicator,Animated,AppState,Easing,Image,KeyboardAvoidingView,Platform,Pressable,ScrollView,StyleSheet,Switch,Text,TextInput,View} from "react-native";

const c={bg:"#07070c",surface:"#12131a",ink:"#f5f3ff",muted:"#a8a6b8",brand:"#8b5cf6",soft:"#c4b5fd",line:"#ffffff20",error:"#fda4af"};
const brand=require("../assets/brand.png");
const mark=require("../assets/icon.png");

/** One compositor-driven ambient animation; no timer-driven React renders,
 * no network artwork, no artificial startup delay. Stop on background and
 * honor the OS reduced-motion setting. */
export function CinemaBackground(){
  const phase=useRef(new Animated.Value(0)).current;
  const [allowed,setAllowed]=useState(false);
  const [active,setActive]=useState(AppState.currentState==="active");
  useEffect(()=>{
    let live=true;
    AccessibilityInfo.isReduceMotionEnabled().then(value=>{if(live)setAllowed(!value);}).catch(()=>{});
    const reduce=AccessibilityInfo.addEventListener("reduceMotionChanged",value=>setAllowed(!value));
    const app=AppState.addEventListener("change",value=>setActive(value==="active"));
    return()=>{live=false;reduce.remove();app.remove();};
  },[]);
  useEffect(()=>{
    if(!allowed||!active){phase.setValue(0);return;}
    const loop=Animated.loop(Animated.sequence([
      Animated.timing(phase,{toValue:1,duration:5200,easing:Easing.inOut(Easing.sin),useNativeDriver:true,isInteraction:false}),
      Animated.timing(phase,{toValue:0,duration:5200,easing:Easing.inOut(Easing.sin),useNativeDriver:true,isInteraction:false})
    ]));
    loop.start();
    return()=>{loop.stop();phase.stopAnimation();phase.setValue(0);};
  },[phase,allowed,active]);
  const drift=phase.interpolate({inputRange:[0,1],outputRange:[-24,24]});
  const lift=phase.interpolate({inputRange:[0,1],outputRange:[-12,25]});
  const shift=phase.interpolate({inputRange:[0,1],outputRange:[22,-22]});
  return <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={s.background}>
    <Animated.View style={[s.orbitA,{transform:[{translateX:drift},{translateY:lift}]}]}><View style={s.orbitInnerA}/><View style={s.orbitInnerB}/></Animated.View>
    <Animated.View style={[s.orbitB,{transform:[{translateX:shift},{translateY:drift}]}]}><View style={s.orbitInnerA}/></Animated.View>
    <View style={s.orbitC}/>
    <View style={s.veil}/>
  </View>;
}
export function SplashScreen(){
  return <View style={s.scene}>
    <CinemaBackground/>
    <View style={s.splashCenter}>
      <View style={s.markHalo}><Image source={mark} accessibilityLabel="Movirune" style={s.mark}/></View>
      <Image source={brand} accessibilityLabel="Movirune" resizeMode="contain" style={s.splashBrand}/>
      <Text style={s.eyebrow}>YOUR MEDIA. EVERY SCREEN.</Text>
    </View>
    <View style={s.splashFooter}><ActivityIndicator color={c.soft} size="small"/><Text accessibilityLiveRegion="polite" style={s.muted}>Preparing your cinema…</Text></View>
  </View>;
}
type LoginProps={email:string;password:string;remember:boolean;busy:boolean;error:string;setEmail:(s:string)=>void;setPassword:(s:string)=>void;setRemember:(v:boolean)=>void;signIn:()=>void};
export function LoginScreen(p:LoginProps){
  const [visible,setVisible]=useState(false),[focused,setFocused]=useState<"email"|"password"|null>(null);
  const passwordRef=useRef<React.ComponentRef<typeof TextInput>>(null);
  const ready=!!p.email.trim()&&!!p.password&&!p.busy;
  return <View style={s.scene}>
    <CinemaBackground/>
    <KeyboardAvoidingView style={s.fill} behavior={Platform.OS==="ios"?"padding":undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.loginContent} showsVerticalScrollIndicator={false}>
        <View style={s.loginHeader}><View style={s.smallHalo}><Image source={mark} style={s.smallMark} accessibilityLabel="Movirune"/></View><Image source={brand} resizeMode="contain" style={s.loginBrand} accessibilityLabel="Movirune"/></View>
        <Text style={s.eyebrow}>WELCOME TO YOUR CINEMA</Text>
        <Text style={s.title}>Every story.{"\n"}Every screen.</Text>
        <Text style={s.muted}>Sign in once. Pick a profile and continue your journey.</Text>
        <View style={s.form}>
          <Text style={s.fieldLabel}>Email address</Text>
          <View style={[s.field,focused==="email"&&s.focused]}><TextInput accessibilityLabel="Email address" value={p.email} onChangeText={p.setEmail} onFocus={()=>setFocused("email")} onBlur={()=>setFocused(null)} placeholder="you@example.com" placeholderTextColor={c.muted} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} textContentType="emailAddress" autoComplete="email" returnKeyType="next" onSubmitEditing={()=>passwordRef.current?.focus()} style={s.input}/></View>
          <Text style={s.fieldLabel}>Password</Text>
          <View style={[s.field,focused==="password"&&s.focused]}><TextInput ref={passwordRef} accessibilityLabel="Password" value={p.password} onChangeText={p.setPassword} onFocus={()=>setFocused("password")} onBlur={()=>setFocused(null)} placeholder="Enter your password" placeholderTextColor={c.muted} secureTextEntry={!visible} autoCapitalize="none" autoCorrect={false} textContentType="password" autoComplete="current-password" returnKeyType="go" onSubmitEditing={()=>{if(ready)p.signIn();}} style={s.input}/><Pressable accessibilityRole="button" accessibilityLabel={visible?"Hide password":"Show password"} onPress={()=>setVisible(v=>!v)} style={s.reveal}><Text style={s.revealText}>{visible?"Hide":"Show"}</Text></Pressable></View>
          <View style={s.remember}><View style={s.fill}><Text style={s.fieldLabel}>Remember this device</Text><Text style={s.small}>Secure sign-in, never stored passwords.</Text></View><Switch accessibilityLabel="Remember this device" value={p.remember} onValueChange={p.setRemember} trackColor={{true:c.brand,false:"#383747"}} thumbColor="#f5f3ff"/></View>
          {!!p.error&&<Text accessibilityRole="alert" style={s.error}>{p.error}</Text>}
          <Pressable accessibilityRole="button" accessibilityState={{disabled:!ready,busy:p.busy}} disabled={!ready} onPress={p.signIn} style={[s.primary,!ready&&s.disabled]}>
            {p.busy?<ActivityIndicator color={c.ink}/>:<Text style={s.primaryText}>Sign in</Text>}
          </Pressable>
        </View>
        <Text style={s.footer}>Your account and profiles stay in sync with Movirune.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  </View>;
}
const s=StyleSheet.create({
  scene:{flex:1,backgroundColor:c.bg,overflow:"hidden"},fill:{flex:1},
  background:{position:"absolute",top:0,bottom:0,left:0,right:0,overflow:"hidden",backgroundColor:c.bg},
  orbitA:{position:"absolute",width:430,height:430,borderRadius:215,top:-140,right:-185,backgroundColor:"#8b5cf61c",borderWidth:1,borderColor:"#8b5cf649",alignItems:"center",justifyContent:"center"},
  orbitB:{position:"absolute",width:420,height:420,borderRadius:210,bottom:-165,left:-195,backgroundColor:"#6366f11c",borderWidth:1,borderColor:"#6366f147",alignItems:"center",justifyContent:"center"},
  orbitC:{position:"absolute",width:250,height:250,borderRadius:125,bottom:80,right:-190,borderWidth:1,borderColor:"#c4b5fd15"},
  orbitInnerA:{position:"absolute",width:330,height:330,borderRadius:165,borderWidth:1,borderColor:"#c4b5fd25",backgroundColor:"#8b5cf60d"},
  orbitInnerB:{width:230,height:230,borderRadius:115,borderWidth:1,borderColor:"#c4b5fd19",backgroundColor:"#6366f10f"},
  veil:{position:"absolute",top:0,bottom:0,left:0,right:0,backgroundColor:"#07070c50"},
  splashCenter:{flex:1,justifyContent:"center",alignItems:"center",gap:20},markHalo:{width:144,height:144,borderRadius:44,borderWidth:1,borderColor:"#c4b5fd55",backgroundColor:"#8b5cf614",alignItems:"center",justifyContent:"center"},mark:{width:108,height:108,borderRadius:28},
  splashBrand:{width:228,height:65},splashFooter:{alignItems:"center",gap:12,paddingBottom:36},
  loginContent:{flexGrow:1,justifyContent:"center",padding:24,gap:12,paddingBottom:34},
  loginHeader:{flexDirection:"row",alignItems:"center",gap:10,marginBottom:14},smallHalo:{height:54,width:54,borderRadius:18,borderWidth:1,borderColor:c.line,backgroundColor:"#8b5cf616",alignItems:"center",justifyContent:"center"},smallMark:{width:42,height:42,borderRadius:13},loginBrand:{width:166,height:48},
  eyebrow:{color:c.soft,fontSize:11,letterSpacing:1.7,fontWeight:"800"},
  title:{fontSize:36,lineHeight:41,fontWeight:"900",letterSpacing:-1.25,color:c.ink},muted:{color:c.muted,fontSize:14,lineHeight:21},
  form:{backgroundColor:"#12131ae8",borderWidth:1,borderColor:c.line,borderRadius:24,padding:18,gap:9,marginTop:10},
  fieldLabel:{fontSize:13,fontWeight:"700",color:c.ink},field:{flexDirection:"row",minHeight:52,alignItems:"center",backgroundColor:"#0b0c13",borderWidth:1,borderColor:c.line,borderRadius:14,paddingHorizontal:13},focused:{borderColor:c.brand},
  input:{minHeight:50,flex:1,fontSize:16,color:c.ink},reveal:{minHeight:44,minWidth:54,alignItems:"center",justifyContent:"center"},revealText:{fontSize:13,fontWeight:"800",color:c.soft},
  remember:{flexDirection:"row",alignItems:"center",gap:12,paddingVertical:10},small:{color:c.muted,fontSize:12,lineHeight:18},
  primary:{minHeight:52,borderRadius:15,alignItems:"center",justifyContent:"center",backgroundColor:c.brand},primaryText:{color:c.ink,fontWeight:"800",fontSize:16},disabled:{opacity:.45},
  error:{color:c.error,fontSize:13,lineHeight:18},footer:{textAlign:"center",color:c.muted,fontSize:12,lineHeight:18,paddingTop:8}
});
