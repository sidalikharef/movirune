/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useEffect,useState} from "react";
import {ActivityIndicator,Alert,Pressable,ScrollView,StyleSheet,Switch,Text,TextInput,View} from "react-native";
import type {Client} from "./api.ts";
import type {DeviceSession,Profile} from "./contracts.ts";
import {Avatar,BackControl} from "./ProfileScreens.tsx";

const c={bg:"#07070c",surface:"#12131a",raised:"#1a1c26",ink:"#f5f3ff",muted:"#a8a6b8",brand:"#8b5cf6",soft:"#c4b5fd",line:"#ffffff1a",error:"#fda4af"};
const avatars=["orbit","ember","aurora","tide","meadow","violet","animals-fox","animals-owl","space-planet","robots-mint","fantasy-dragon","nature-mountain","cartoon-star","abstract-waves"];
const errorText=(e:unknown)=>e instanceof Error?e.message:"Something went wrong.";

export function AccountSecurity({client,profile,back,onProfileChanged,onSignedOut}:{client:Client;profile:Profile;back:()=>void;onProfileChanged:(profile:Profile)=>void;onSignedOut:(message:string)=>void}){
 const [tab,setTab]=useState<"profile"|"security"|"devices">("profile");
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const [name,setName]=useState(profile.name),[avatar,setAvatar]=useState(profile.avatar),[pin,setPin]=useState(""),[removePin,setRemovePin]=useState(false);
 const [currentPassword,setCurrentPassword]=useState(""),[newPassword,setNewPassword]=useState(""),[confirmPassword,setConfirmPassword]=useState("");
 const [deletePassword,setDeletePassword]=useState(""),[deleteConfirm,setDeleteConfirm]=useState("");
 const [sessions,setSessions]=useState<DeviceSession[]>([]),[currentSession,setCurrentSession]=useState(""),[sessionsLoading,setSessionsLoading]=useState(false);
 async function loadSessions(){setSessionsLoading(true);setError("");try{const [rows,me]=await Promise.all([client.sessions(),client.me()]);setSessions(Array.isArray(rows)?rows:[]);setCurrentSession(me.session);}catch(e){setError(errorText(e));}finally{setSessionsLoading(false);}}
 useEffect(()=>{if(tab==="devices")void loadSessions();},[tab]);
 async function saveProfile(){
  if(busy)return;if(!name.trim()){setError("Profile name is required.");return;}
  if(pin&&!/^\d{4}$/.test(pin)){setError("Profile PIN must be 4 digits.");return;}
  setBusy(true);setError("");setNotice("");
  try{await client.updateProfile(profile.id,{name:name.trim(),avatar,maxAge:Math.max(0,profile.max_age),...(removePin?{pin:""}:pin?{pin}:{})});onProfileChanged({...profile,name:name.trim(),avatar,locked:removePin?false:pin?true:profile.locked});setPin("");setRemovePin(false);setNotice("Profile updated.");}
  catch(e){setError(errorText(e));}finally{setBusy(false);}
 }
 async function savePassword(){
  if(busy)return;
  if(newPassword.length<12){setError("New password must be at least 12 characters.");return;}
  if(newPassword!==confirmPassword){setError("New passwords do not match.");return;}
  setBusy(true);setError("");
  try{await client.changePassword(currentPassword,newPassword);Alert.alert("Password updated","All sessions were signed out. Sign in again with your new password.");onSignedOut("Password updated. Sign in again.");}
  catch(e){setError(errorText(e));}finally{setBusy(false);}
 }
 async function removeAccount(){
  if(busy)return;
  if(deleteConfirm.trim()!=="DELETE"){setError("Type DELETE to confirm account deletion.");return;}
  setBusy(true);setError("");
  try{await client.deleteAccount(deletePassword,"DELETE");Alert.alert("Account deleted","Your account, profiles and synced library were permanently deleted.");onSignedOut("Account deleted.");}
  catch(e){setError(errorText(e));}finally{setBusy(false);}
 }
 async function revoke(id:string){
  if(busy)return;setBusy(true);setError("");
  try{await client.revokeSession(id);setSessions(rows=>rows.filter(row=>row.id!==id));}
  catch(e){setError(errorText(e));}finally{setBusy(false);}
 }
 return <View style={s.screen}><ScrollView contentContainerStyle={s.body} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
  <BackControl back={back} label="Account"/>
  <Text style={s.eyebrow}>ACCOUNT & SECURITY</Text><Text style={s.title}>Your account, your control.</Text>
  <View style={s.tabs} accessibilityRole="tablist">{([["profile","Profile"],["security","Security"],["devices","Devices"]] as const).map(([id,label])=><Pressable key={id} accessibilityRole="tab" accessibilityState={{selected:tab===id}} accessibilityLabel={label} onPress={()=>{setTab(id);setError("");setNotice("");}} style={[s.tab,tab===id&&s.tabActive]}><Text style={[s.tabText,tab===id&&s.tabTextActive]}>{label}</Text></Pressable>)}</View>
  {error?<Text accessibilityRole="alert" style={s.error}>{error}</Text>:null}
  {notice?<Text accessibilityLiveRegion="polite" style={s.notice}>{notice}</Text>:null}
  {tab==="profile"&&<View style={s.panel}>
   <View style={s.profileHead}><Avatar profile={{name:name||profile.name,avatar}} size={72}/><View style={s.fill}><Text style={s.cardTitle}>{name||profile.name}</Text><Text style={s.muted}>{profile.system_kind==="kids"?"Kids profile":"Personal profile"}</Text></View></View>
   <Text style={s.label}>Display name</Text><TextInput accessibilityLabel="Profile display name" value={name} onChangeText={setName} maxLength={80} style={s.input} placeholder="Profile name" placeholderTextColor={c.muted}/>
   <Text style={s.label}>Avatar</Text><View style={s.avatarGrid}>{avatars.map(id=><Pressable key={id} accessibilityRole="button" accessibilityLabel={"Avatar "+id} accessibilityState={{selected:avatar===id}} onPress={()=>setAvatar(id)} style={[s.avatarChoice,avatar===id&&s.avatarActive]}><Avatar profile={{name:name||profile.name,avatar:id}} size={46}/></Pressable>)}</View>
   <Text style={s.label}>Profile PIN</Text>{profile.locked&&!removePin?<View style={s.row}><Switch accessibilityLabel="Remove profile PIN" value={removePin} onValueChange={setRemovePin}/><Text style={s.muted}>Remove existing PIN</Text></View>:<TextInput accessibilityLabel="Optional new profile PIN" value={pin} onChangeText={setPin} keyboardType="number-pad" maxLength={4} secureTextEntry style={s.input} placeholder="Optional 4-digit PIN" placeholderTextColor={c.muted}/>}
   <Pressable accessibilityRole="button" disabled={busy||!name.trim()} onPress={()=>void saveProfile()} style={[s.primary,busy&&s.disabled]}><Text style={s.primaryText}>{busy?"Saving…":"Save profile"}</Text></Pressable>
  </View>}
  {tab==="security"&&<>
   <View style={s.panel}><Text style={s.cardTitle}>Change password</Text><Text style={s.muted}>At least 12 characters. Changing your password revokes every active session.</Text>
    <TextInput accessibilityLabel="Current password" value={currentPassword} onChangeText={setCurrentPassword} secureTextEntry autoComplete="current-password" style={s.input} placeholder="Current password" placeholderTextColor={c.muted}/>
    <TextInput accessibilityLabel="New password" value={newPassword} onChangeText={setNewPassword} secureTextEntry autoComplete="new-password" style={s.input} placeholder="New password" placeholderTextColor={c.muted}/>
    <TextInput accessibilityLabel="Confirm new password" value={confirmPassword} onChangeText={setConfirmPassword} secureTextEntry autoComplete="new-password" style={s.input} placeholder="Confirm new password" placeholderTextColor={c.muted}/>
    <Pressable accessibilityRole="button" disabled={busy||!currentPassword||!newPassword} onPress={()=>void savePassword()} style={[s.primary,busy&&s.disabled]}><Text style={s.primaryText}>{busy?"Updating…":"Update password"}</Text></Pressable>
   </View>
   <View style={[s.panel,s.danger]}><Text style={s.dangerTitle}>Delete account</Text><Text style={s.muted}>Permanently delete this account, every profile, synced library and session. This cannot be undone.</Text>
    <TextInput accessibilityLabel="Delete account password" value={deletePassword} onChangeText={setDeletePassword} secureTextEntry autoComplete="current-password" style={s.input} placeholder="Account password" placeholderTextColor={c.muted}/>
    <TextInput accessibilityLabel="Type DELETE to confirm" value={deleteConfirm} onChangeText={setDeleteConfirm} autoCapitalize="characters" style={s.input} placeholder="Type DELETE" placeholderTextColor={c.muted}/>
    <Pressable accessibilityRole="button" disabled={busy||!deletePassword||deleteConfirm.trim()!=="DELETE"} onPress={()=>void removeAccount()} style={[s.dangerButton,(busy||!deletePassword||deleteConfirm.trim()!=="DELETE")&&s.disabled]}><Text style={s.dangerButtonText}>{busy?"Deleting…":"Delete account permanently"}</Text></Pressable>
   </View>
  </>}
  {tab==="devices"&&<View style={s.panel}>
   <View style={s.rowBetween}><Text style={s.cardTitle}>Authorized devices</Text><Pressable accessibilityRole="button" disabled={sessionsLoading} onPress={()=>void loadSessions()} style={s.smallButton}><Text style={s.smallButtonText}>{sessionsLoading?"Loading…":"Refresh"}</Text></Pressable></View>
   <Text style={s.muted}>Active sessions on your account. Revoking a device signs it out immediately.</Text>
   {sessionsLoading&&!sessions.length?<ActivityIndicator color={c.soft} style={s.loader}/>:null}
   {!sessionsLoading&&!sessions.length?<Text style={s.muted}>No active sessions returned.</Text>:null}
   {sessions.map(session=><View key={session.id} style={s.sessionRow}><View style={s.fill}><Text style={s.cardTitle}>{session.device}</Text><Text style={s.small}>{session.id===currentSession?"This device":session.id}</Text><Text style={s.small}>{session.last_active_at?"Last active "+new Date(session.last_active_at).toLocaleString():"Last active unavailable"}</Text><Text style={s.small}>Expires {new Date(session.expires_at).toLocaleString()}</Text></View>{session.id!==currentSession?<Pressable accessibilityRole="button" disabled={busy} onPress={()=>void revoke(session.id)} style={s.smallButton}><Text style={s.smallButtonText}>Revoke</Text></Pressable>:<Text style={s.currentTag}>Current</Text>}</View>)}
  </View>}
  <Text style={s.footer}>Free and open source. No subscription or payment is required.</Text>
 </ScrollView></View>;
}

const s=StyleSheet.create({
 screen:{flex:1,backgroundColor:c.bg},body:{padding:22,gap:14,paddingBottom:38},fill:{flex:1,minWidth:0},
 eyebrow:{color:c.soft,fontSize:11,fontWeight:"800",letterSpacing:1.6},title:{color:c.ink,fontSize:29,fontWeight:"900",letterSpacing:-.6,lineHeight:35},
 tabs:{flexDirection:"row",gap:8},tab:{flex:1,minHeight:42,borderRadius:99,borderWidth:1,borderColor:c.line,backgroundColor:c.surface,alignItems:"center",justifyContent:"center"},tabActive:{backgroundColor:"#8b5cf62b",borderColor:c.brand},tabText:{color:c.muted,fontSize:13,fontWeight:"700"},tabTextActive:{color:c.ink,fontWeight:"800"},
 panel:{borderWidth:1,borderColor:c.line,borderRadius:18,backgroundColor:c.surface,padding:15,gap:11},danger:{borderColor:"#fda4af40",backgroundColor:"#1a1218"},dangerTitle:{color:c.error,fontSize:18,fontWeight:"800"},
 profileHead:{flexDirection:"row",alignItems:"center",gap:12},cardTitle:{color:c.ink,fontSize:16,fontWeight:"800"},muted:{color:c.muted,fontSize:13,lineHeight:19},small:{color:c.muted,fontSize:12,lineHeight:17},label:{color:c.soft,fontSize:12,fontWeight:"800",letterSpacing:.8},
 input:{minHeight:46,borderWidth:1,borderColor:c.line,backgroundColor:c.raised,borderRadius:12,paddingHorizontal:12,color:c.ink,fontSize:15},inputMultiline:{minHeight:80},
 avatarGrid:{flexDirection:"row",flexWrap:"wrap",gap:8},avatarChoice:{padding:3,borderRadius:14,borderWidth:2,borderColor:"transparent"},avatarActive:{borderColor:c.brand},
 row:{flexDirection:"row",alignItems:"center",gap:9},rowBetween:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:10},
 primary:{minHeight:46,borderRadius:13,backgroundColor:c.brand,alignItems:"center",justifyContent:"center"},primaryText:{color:c.ink,fontWeight:"800",fontSize:15},disabled:{opacity:.45},
 dangerButton:{minHeight:46,borderRadius:13,backgroundColor:"#fda4af20",borderWidth:1,borderColor:"#fda4af55",alignItems:"center",justifyContent:"center"},dangerButtonText:{color:c.error,fontWeight:"800",fontSize:14},
 error:{color:c.error,fontSize:13,lineHeight:19},notice:{color:"#86efac",fontSize:13,lineHeight:19},loader:{marginVertical:10},
 sessionRow:{flexDirection:"row",alignItems:"center",gap:10,borderWidth:1,borderColor:c.line,borderRadius:13,padding:11,backgroundColor:c.raised},
 smallButton:{minHeight:36,paddingHorizontal:12,borderRadius:10,borderWidth:1,borderColor:c.line,backgroundColor:c.raised,justifyContent:"center"},smallButtonText:{color:c.ink,fontSize:12,fontWeight:"700"},currentTag:{color:"#86efac",fontSize:12,fontWeight:"800"},
 footer:{color:c.muted,fontSize:11,textAlign:"center",lineHeight:17}
});
