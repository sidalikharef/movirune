/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useEffect,useRef,useState} from "react";
import {AccessibilityInfo,ActivityIndicator,Animated,AppState,Easing,Image,KeyboardAvoidingView,Linking,Platform,Pressable,ScrollView,StyleSheet,Switch,Text,TextInput,View,useWindowDimensions} from "react-native";

const c={bg:"#07070c",surface:"#12131a",ink:"#f5f3ff",muted:"#a8a6b8",brand:"#8b5cf6",soft:"#c4b5fd",line:"#ffffff20",error:"#fda4af"};

const mark=require("../assets/icon.png");

/** One compositor-driven ambient animation; no timer-driven React renders,
 * no network artwork, no artificial startup delay. Stop on background and
 * honor the OS reduced-motion setting. */
export function CinemaBackground({enabled=true}:{enabled?:boolean}){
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
    if(!enabled||!allowed||!active){phase.setValue(0);return;}
    const loop=Animated.loop(Animated.sequence([
      Animated.timing(phase,{toValue:1,duration:5200,easing:Easing.inOut(Easing.sin),useNativeDriver:true,isInteraction:false}),
      Animated.timing(phase,{toValue:0,duration:5200,easing:Easing.inOut(Easing.sin),useNativeDriver:true,isInteraction:false})
    ]));
    loop.start();
    return()=>{loop.stop();phase.stopAnimation();phase.setValue(0);};
  },[phase,allowed,active,enabled]);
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
      <Text style={s.wordmark}>movirune</Text>
      <Text style={s.eyebrow}>YOUR MEDIA. EVERY SCREEN.</Text>
    </View>
    <View style={s.splashFooter}><ActivityIndicator color={c.soft} size="small"/><Text accessibilityLiveRegion="polite" style={s.muted}>Preparing your cinema…</Text></View>
  </View>;
}
const intro=[
 {tag:"01 · DISCOVER",title:"Cinema without boundaries.",copy:"Browse movies, series and anime in one beautiful, lightweight catalogue.",icons:[require("../assets/nav/movies.png"),require("../assets/nav/series.png"),require("../assets/nav/anime.png")]},
 {tag:"02 · YOUR LIBRARY",title:"Your stories, everywhere.",copy:"Choose your profile, find titles and continue watching across devices.",icons:[require("../assets/nav/discover.png"),require("../assets/nav/search.png"),require("../assets/nav/library.png")]},
 {tag:"03 · OPEN SOURCE",title:"Built for the love of cinema.",copy:"Movirune is an independent open-source player by Sid-Ali Kharef. Bring your authorized media and enjoy your own cinema.",icons:[require("../assets/nav/play.png"),require("../assets/nav/tv.png"),require("../assets/nav/library.png")]}
] as const;
export function IntroScreens({done}:{done:()=>void}){
 const [index,setIndex]=useState(0);const scroll=useRef<React.ComponentRef<typeof ScrollView>>(null);
 const {width}=useWindowDimensions();
 function advance(){if(index===2){done();return;}const n=index+1;setIndex(n);scroll.current?.scrollTo({x:n*width,animated:true});}
 return <View style={s.scene}><CinemaBackground/>
  <View style={s.introTop}><View style={s.introBrand}><Image source={mark} style={s.smallMark}/><Text style={s.wordmark}>movirune</Text></View><Pressable accessibilityRole="button" onPress={done} style={s.reveal}><Text style={s.revealText}>Skip</Text></Pressable></View>
  <ScrollView ref={scroll} horizontal pagingEnabled showsHorizontalScrollIndicator={false} onMomentumScrollEnd={event=>setIndex(Math.max(0,Math.min(2,Math.round(event.nativeEvent.contentOffset.x/width))))} style={s.fill}>
   {intro.map((page,i)=><View key={page.tag} style={[s.introPage,{width}]} accessibilityElementsHidden={i!==index} importantForAccessibility={i!==index?"no-hide-descendants":"auto"}><View style={s.introArt}>{page.icons.map((icon,j)=><View key={j} style={[s.introTile,j===1&&s.introTileCenter]}><Image source={icon} style={s.introIcon}/></View>)}</View><Text style={s.eyebrow}>{page.tag}</Text><Text style={s.introTitle}>{page.title}</Text><Text style={s.introCopy}>{page.copy}</Text></View>)}
  </ScrollView>
  <View style={s.introFooter}><View style={s.dots}>{intro.map((p,i)=><View key={p.tag} style={[s.dot,i===index&&s.activeDot]}/>)}</View><Pressable accessibilityRole="button" onPress={advance} style={s.primary}><Text style={s.primaryText}>{index===2?"Get started":"Continue"}</Text></Pressable><Text style={s.footer}>Free & open source • Your account, your profiles</Text></View>
 </View>;
}
export function LoadingState({message}:{message:string}){
 return <View accessibilityLiveRegion="polite" style={s.loading}><View style={s.loadingMark}><Image source={mark} style={s.loadingIcon}/><ActivityIndicator color={c.soft}/></View><Text style={s.muted}>{message}</Text></View>;
}
type LoginProps={email:string;password:string;remember:boolean;busy:boolean;error:string;setEmail:(s:string)=>void;setPassword:(s:string)=>void;setRemember:(v:boolean)=>void;signIn:()=>void;register:(name:string,email:string,password:string)=>void;showIntro:()=>void;recoverEmail:(email:string)=>Promise<{deliveryAvailable:boolean}>;completeRecovery:(token:string,password:string)=>Promise<void>};
export function LoginScreen(p:LoginProps){
  const [mode,setMode]=useState<"login"|"register">("login");
  const [visible,setVisible]=useState(false),[focused,setFocused]=useState<string|null>(null);
  const [name,setName]=useState(""),[confirm,setConfirm]=useState(""),[acceptTerms,setAcceptTerms]=useState(false);
  const [localError,setLocalError]=useState(""),[info,setInfo]=useState("");
  const [recoveryMode,setRecoveryMode]=useState(false),[recoveryStep,setRecoveryStep]=useState<"request"|"complete">("request");
  const [recoveryToken,setRecoveryToken]=useState(""),[recoveryPassword,setRecoveryPassword]=useState("");
  const [recoveryBusy,setRecoveryBusy]=useState(false),[recoveryMessage,setRecoveryMessage]=useState("");
  useEffect(()=>{setLocalError("");},[p.email,p.password,name,confirm,acceptTerms]);
  const emailRef=useRef<React.ComponentRef<typeof TextInput>>(null);
  const passwordRef=useRef<React.ComponentRef<typeof TextInput>>(null);
  const confirmRef=useRef<React.ComponentRef<typeof TextInput>>(null);
  const register= mode==="register";
  const ready=!!p.email.trim()&&!!p.password&&!p.busy&&(!register||(!!name.trim()&&p.password.length>=12&&p.password===confirm&&acceptTerms));
  function switchMode(next:"login"|"register"){
    setMode(next);setLocalError("");setInfo("");setConfirm("");setAcceptTerms(false);p.setPassword("");setVisible(false);
  }
  function submit(){
    if(p.busy)return;
    if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.email.trim())){setLocalError("Enter a valid email address.");return;}
    if(!p.password){setLocalError("Enter your password.");return;}
    if(register){
      if(!name.trim()){setLocalError("Enter a display name.");return;}
      if(name.trim().length>80){setLocalError("Display name must be 80 characters or fewer.");return;}
      if(p.password.length<12){setLocalError("Password must be at least 12 characters.");return;}
      if(p.password!==confirm){setLocalError("Passwords do not match.");return;}
      if(!acceptTerms){setLocalError("Accept the Terms of Service and Privacy Policy to create an account.");return;}
      setLocalError("");
      p.register(name.trim(),p.email.trim(),p.password);
      return;
    }
    setLocalError("");
    p.signIn();
  }
  const shownError=localError||p.error;
  async function requestRecovery(){
    if(recoveryBusy)return;
    if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.email.trim())){setRecoveryMessage("Enter a valid email address.");return;}
    setRecoveryBusy(true);setRecoveryMessage("");
    try{
      const result=await p.recoverEmail(p.email.trim());
      if(!result.deliveryAvailable)setRecoveryMessage("Password recovery email is not configured on this server. Contact the administrator.");
      else{setRecoveryStep("complete");setRecoveryMessage("If that email exists, a single-use recovery code was sent. It expires in 30 minutes.");}
    }catch(error){setRecoveryMessage(error instanceof Error?error.message:"Recovery request failed.");}
    finally{setRecoveryBusy(false);}
  }
  async function completeRecovery(){
    if(recoveryBusy)return;
    const code=recoveryToken.trim();
    if(code.length!==43){setRecoveryMessage("Enter the 43-character recovery code from your email.");return;}
    if(recoveryPassword.length<12){setRecoveryMessage("Use a new password of at least 12 characters.");return;}
    setRecoveryBusy(true);setRecoveryMessage("");
    try{
      await p.completeRecovery(code,recoveryPassword);
      setRecoveryMode(false);setRecoveryStep("request");setRecoveryToken("");setRecoveryPassword("");
      setRecoveryMessage("");setInfo("Password updated. All existing sessions were signed out. Sign in with your new password.");p.setPassword("");
    }catch(error){setRecoveryMessage(error instanceof Error?error.message:"Password update failed.");}
    finally{setRecoveryBusy(false);}
  }
  if(recoveryMode)return <View style={s.scene}>
    <CinemaBackground/>
    <KeyboardAvoidingView style={s.fill} behavior={Platform.OS==="ios"?"padding":undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.loginContent} showsVerticalScrollIndicator={false}>
        <View style={s.loginHeader}><Image source={mark} style={s.smallMark} accessibilityLabel="Movirune"/><Text style={s.wordmark}>movirune</Text></View>
        <Text style={s.eyebrow}>ACCOUNT RECOVERY</Text>
        <Text style={s.title}>{recoveryStep==="request"?"Reset your password.":"Choose a new password."}</Text>
        <Text style={s.muted}>{recoveryStep==="request"?"Request a single-use recovery code for your account email.":"Enter the code from your email and choose a new password."}</Text>
        <View style={s.form}>
          {recoveryStep==="request"?
            <><Text style={s.fieldLabel}>Email address</Text><View style={[s.field,focused==="recovery-email"&&s.focused]}><TextInput accessibilityLabel="Email address" value={p.email} onChangeText={p.setEmail} onFocus={()=>setFocused("recovery-email")} onBlur={()=>setFocused(null)} placeholder="you@example.com" placeholderTextColor={c.muted} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} textContentType="emailAddress" autoComplete="email" style={s.input}/></View></>
            :<><Text style={s.fieldLabel}>Recovery code</Text><View style={[s.field,focused==="recovery-token"&&s.focused]}><TextInput accessibilityLabel="Recovery code" value={recoveryToken} onChangeText={value=>setRecoveryToken(value.replace(/\s+/g,""))} onFocus={()=>setFocused("recovery-token")} onBlur={()=>setFocused(null)} placeholder="43-character code from email" placeholderTextColor={c.muted} autoCapitalize="none" autoCorrect={false} autoComplete="one-time-code" maxLength={43} style={s.input}/></View>
              <Text style={s.fieldLabel}>New password</Text><View style={[s.field,focused==="recovery-password"&&s.focused]}><TextInput accessibilityLabel="New password" value={recoveryPassword} onChangeText={setRecoveryPassword} onFocus={()=>setFocused("recovery-password")} onBlur={()=>setFocused(null)} placeholder="At least 12 characters" placeholderTextColor={c.muted} secureTextEntry autoCapitalize="none" autoCorrect={false} textContentType="newPassword" autoComplete="new-password" style={s.input}/></View>
              <Text style={s.hint}>Resetting your password signs out every device session. Saved profiles and library stay with your account.</Text></>}
          {recoveryMessage?<Text accessibilityRole="status" style={s.info}>{recoveryMessage}</Text>:null}
          <Pressable accessibilityRole="button" accessibilityState={{disabled:recoveryBusy}} disabled={recoveryBusy} onPress={()=>void (recoveryStep==="request"?requestRecovery():completeRecovery())} style={[s.primary,recoveryBusy&&s.disabled]}>
            {recoveryBusy?<ActivityIndicator color={c.ink}/>:<Text style={s.primaryText}>{recoveryStep==="request"?"Send recovery code":"Update password"}</Text>}
          </Pressable>
        </View>
        {recoveryStep==="complete"&&<Pressable accessibilityRole="button" onPress={()=>{setRecoveryStep("request");setRecoveryMessage("");}} style={s.reveal}><Text style={s.revealText}>Send a new code</Text></Pressable>}
        <Pressable accessibilityRole="button" onPress={()=>{setRecoveryMode(false);setRecoveryStep("request");setRecoveryToken("");setRecoveryPassword("");setRecoveryMessage("");}} style={s.reveal}><Text style={s.revealText}>Back to sign in</Text></Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  </View>;
  return <View style={s.scene}>
    <CinemaBackground/>
    <KeyboardAvoidingView style={s.fill} behavior={Platform.OS==="ios"?"padding":undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.loginContent} showsVerticalScrollIndicator={false}>
        <View style={s.loginHeader}><Image source={mark} style={s.smallMark} accessibilityLabel="Movirune"/><Text style={s.wordmark}>movirune</Text></View>
        <Text style={s.eyebrow}>YOUR PERSONAL CINEMA</Text>
        <Text style={s.title}>{register?"Create your free account":"Welcome back."}</Text>
        <Text style={s.muted}>{register?"Movirune is free and open source. No subscription or payment is required.":"Sign in to continue watching."}</Text>
        <View style={s.modeRow} accessibilityRole="tablist">
          <Pressable accessibilityRole="tab" accessibilityState={{selected:mode==="login"}} onPress={()=>switchMode("login")} style={[s.modeButton,mode==="login"&&s.modeActive]}><Text style={[s.modeText,mode==="login"&&s.modeTextActive]}>Sign in</Text></Pressable>
          <Pressable accessibilityRole="tab" accessibilityState={{selected:mode==="register"}} onPress={()=>switchMode("register")} style={[s.modeButton,mode==="register"&&s.modeActive]}><Text style={[s.modeText,mode==="register"&&s.modeTextActive]}>Create free account</Text></Pressable>
        </View>
        <View style={s.form}>
          {register&&<><Text style={s.fieldLabel}>Display name</Text><View style={[s.field,focused==="name"&&s.focused]}><TextInput accessibilityLabel="Display name" value={name} onChangeText={setName} onFocus={()=>setFocused("name")} onBlur={()=>setFocused(null)} placeholder="How your first profile appears" placeholderTextColor={c.muted} maxLength={80} autoComplete="name" textContentType="name" returnKeyType="next" onSubmitEditing={()=>emailRef.current?.focus()} style={s.input}/></View></>}
          <Text style={s.fieldLabel}>Email address</Text>
          <View style={[s.field,focused==="email"&&s.focused]}><TextInput ref={emailRef} accessibilityLabel="Email address" value={p.email} onChangeText={p.setEmail} onFocus={()=>setFocused("email")} onBlur={()=>setFocused(null)} placeholder="you@example.com" placeholderTextColor={c.muted} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} textContentType="emailAddress" autoComplete="email" returnKeyType="next" onSubmitEditing={()=>passwordRef.current?.focus()} style={s.input}/></View>
          <Text style={s.fieldLabel}>Password</Text>
          <View style={[s.field,focused==="password"&&s.focused]}><TextInput ref={passwordRef} accessibilityLabel="Password" value={p.password} onChangeText={p.setPassword} onFocus={()=>setFocused("password")} onBlur={()=>setFocused(null)} placeholder={register?"At least 12 characters":"Enter your password"} placeholderTextColor={c.muted} secureTextEntry={!visible} autoCapitalize="none" autoCorrect={false} textContentType={register?"newPassword":"password"} autoComplete={register?"new-password":"current-password"} returnKeyType={register?"next":"go"} onSubmitEditing={()=>{if(register)confirmRef.current?.focus();else if(ready)submit();}} style={s.input}/><Pressable accessibilityRole="button" accessibilityLabel={visible?"Hide password":"Show password"} onPress={()=>setVisible(v=>!v)} style={s.reveal}><Text style={s.revealText}>{visible?"Hide":"Show"}</Text></Pressable></View>
          {register&&<><Text style={s.hint}>Use 12–256 characters. A password manager passphrase is ideal.</Text><Text style={s.fieldLabel}>Confirm password</Text><View style={[s.field,focused==="confirm"&&s.focused]}><TextInput ref={confirmRef} accessibilityLabel="Confirm password" value={confirm} onChangeText={setConfirm} onFocus={()=>setFocused("confirm")} onBlur={()=>setFocused(null)} placeholder="Repeat your password" placeholderTextColor={c.muted} secureTextEntry={!visible} autoCapitalize="none" autoCorrect={false} textContentType="newPassword" autoComplete="new-password" returnKeyType="go" onSubmitEditing={()=>{if(ready)submit();}} style={s.input}/></View>
          <Pressable accessibilityRole="checkbox" accessibilityState={{checked:acceptTerms}} accessibilityLabel="Accept Terms of Service and Privacy Policy" onPress={()=>setAcceptTerms(v=>!v)} style={s.termsRow}><View style={[s.checkbox,acceptTerms&&s.checkboxChecked]}>{acceptTerms&&<Text style={s.checkboxMark}>✓</Text>}</View><Text style={s.termsText}>I accept the Terms of Service and Privacy Policy when creating a new account.</Text></Pressable>
          <View style={s.linkRow}><Pressable accessibilityRole="link" onPress={()=>void Linking.openURL("https://movirune.sidalikharef.cc/terms")} style={s.reveal}><Text style={s.revealText}>Terms of Service</Text></Pressable><Text style={s.muted}>·</Text><Pressable accessibilityRole="link" onPress={()=>void Linking.openURL("https://movirune.sidalikharef.cc/privacy")} style={s.reveal}><Text style={s.revealText}>Privacy Policy</Text></Pressable></View>
          <Text style={s.hint}>Email verification is not configured on this alpha service yet; your account is created and usable immediately.</Text></>}
          <View style={s.remember}><View style={s.fill}><Text style={s.fieldLabel}>Remember this device</Text><Text style={s.small}>Secure sign-in, never stored passwords.</Text></View><Switch accessibilityLabel="Remember this device" value={p.remember} onValueChange={p.setRemember} trackColor={{true:c.brand,false:"#383747"}} thumbColor="#f5f3ff"/></View>
          {shownError?<Text accessibilityRole="alert" style={s.error}>{shownError}</Text>:null}
          {info?<Text accessibilityRole="status" style={s.info}>{info}</Text>:null}
          <Pressable accessibilityRole="button" accessibilityState={{disabled:!ready,busy:p.busy}} disabled={!ready} onPress={submit} style={[s.primary,!ready&&s.disabled]}>
            {p.busy?<ActivityIndicator color={c.ink}/>:<Text style={s.primaryText}>{register?"Create free account":"Sign in"}</Text>}
          </Pressable>
        </View>
        {!register&&<Pressable accessibilityRole="button" onPress={()=>{setRecoveryMode(true);setRecoveryStep("request");setRecoveryMessage("");setLocalError("");setInfo("");}} style={s.reveal}><Text style={s.revealText}>Forgot password?</Text></Pressable>}
        <Text style={s.footer}>{register?"Create an account and choose a profile to start watching.":"Your account and profiles stay in sync with Movirune."}</Text><Pressable accessibilityRole="button" onPress={p.showIntro} style={s.reveal}><Text style={s.revealText}>App tour</Text></Pressable>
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
  loginContent:{flexGrow:1,justifyContent:"center",padding:26,gap:9,paddingBottom:32},
  loginHeader:{flexDirection:"row",alignItems:"center",justifyContent:"center",gap:6,marginBottom:20},smallHalo:{height:54,width:54,borderRadius:18,borderWidth:1,borderColor:c.line,backgroundColor:"#8b5cf616",alignItems:"center",justifyContent:"center"},smallMark:{width:42,height:42,borderRadius:13},wordmark:{fontSize:28,fontWeight:"800",letterSpacing:-.85,color:c.ink},loginBrand:{width:166,height:48},
  eyebrow:{color:c.soft,fontSize:11,letterSpacing:1.7,fontWeight:"800"},
  title:{fontSize:32,lineHeight:38,fontWeight:"900",letterSpacing:-1.25,color:c.ink},muted:{color:c.muted,fontSize:14,lineHeight:21},
  form:{gap:12,marginTop:15},
  fieldLabel:{fontSize:13,fontWeight:"700",color:c.ink},field:{flexDirection:"row",minHeight:52,alignItems:"center",backgroundColor:"#0b0c13",borderWidth:1,borderColor:c.line,borderRadius:14,paddingHorizontal:13},focused:{borderColor:c.brand},
  input:{minHeight:50,flex:1,fontSize:16,color:c.ink},reveal:{minHeight:44,minWidth:54,alignItems:"center",justifyContent:"center"},revealText:{fontSize:13,fontWeight:"800",color:c.soft},
  remember:{flexDirection:"row",alignItems:"center",gap:12,paddingVertical:10},small:{color:c.muted,fontSize:12,lineHeight:18},
  primary:{minHeight:52,borderRadius:15,alignItems:"center",justifyContent:"center",backgroundColor:c.brand},primaryText:{color:c.ink,fontWeight:"800",fontSize:16},disabled:{opacity:.45},
  error:{color:c.error,fontSize:13,lineHeight:18},footer:{textAlign:"center",color:c.muted,fontSize:12,lineHeight:18,paddingTop:8},
  introTop:{paddingHorizontal:22,paddingTop:12,flexDirection:"row",justifyContent:"space-between",alignItems:"center"},introBrand:{flexDirection:"row",alignItems:"center",gap:5},
  introPage:{paddingHorizontal:26,justifyContent:"center",gap:13,paddingVertical:18},introArt:{height:194,flexDirection:"row",alignItems:"center",justifyContent:"center",marginBottom:18,gap:9},
  introTile:{width:78,height:114,backgroundColor:"#18152e",borderWidth:1,borderColor:"#8b5cf644",borderRadius:20,alignItems:"center",justifyContent:"center"},introTileCenter:{height:146,width:102,backgroundColor:"#241b49",borderColor:"#8b5cf6"},
  introIcon:{width:42,height:42,tintColor:c.soft},introTitle:{fontSize:36,lineHeight:41,fontWeight:"900",letterSpacing:-1,color:c.ink},introCopy:{color:c.muted,fontSize:16,lineHeight:24},
  introFooter:{paddingHorizontal:26,paddingBottom:20,gap:15},dots:{flexDirection:"row",gap:6,justifyContent:"center"},dot:{width:7,height:7,borderRadius:6,backgroundColor:"#545064"},activeDot:{width:24,backgroundColor:c.brand},loading:{minHeight:92,alignItems:"center",justifyContent:"center",gap:10},loadingMark:{flexDirection:"row",alignItems:"center",gap:10},loadingIcon:{width:34,height:34,borderRadius:10},
  modeRow:{flexDirection:"row",gap:6,padding:4,borderRadius:14,backgroundColor:"#ffffff0a",borderWidth:1,borderColor:c.line,marginTop:16},
  modeButton:{flex:1,minHeight:44,borderRadius:11,alignItems:"center",justifyContent:"center",paddingHorizontal:8},
  modeActive:{backgroundColor:"#ffffff18"},
  modeText:{color:c.muted,fontSize:13,fontWeight:"700"},modeTextActive:{color:c.ink},
  hint:{color:c.muted,fontSize:12,lineHeight:18},
  termsRow:{flexDirection:"row",alignItems:"flex-start",gap:10,paddingVertical:6},
  checkbox:{width:22,height:22,borderRadius:7,borderWidth:1,borderColor:c.line,alignItems:"center",justifyContent:"center",backgroundColor:"#0b0c13",marginTop:1},
  checkboxChecked:{backgroundColor:c.brand,borderColor:c.brand},
  checkboxMark:{color:c.ink,fontSize:15,fontWeight:"900",lineHeight:18},
  termsText:{flex:1,color:c.muted,fontSize:12,lineHeight:18},
  linkRow:{flexDirection:"row",alignItems:"center",gap:6},
  info:{color:c.soft,fontSize:12,lineHeight:18,padding:10,borderRadius:10,borderWidth:1,borderColor:c.line,backgroundColor:"#8b5cf614"}
});
