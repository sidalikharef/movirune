/* SPDX-License-Identifier: GPL-3.0-or-later */
import React,{useState, type ReactNode} from "react";
import {ActivityIndicator,Image,Pressable,StyleSheet,Text,TextInput,View,type TextInputProps,type ViewStyle,type StyleProp} from "react-native";
import type {Profile} from "./shared/contracts";
const avatars:Record<string,number>={
  "abstract-geo":require("../assets/avatars/abstract-geo.jpg"),
  "abstract-mosaic":require("../assets/avatars/abstract-mosaic.jpg"),
  "abstract-waves":require("../assets/avatars/abstract-waves.jpg"),
  "animals-cat":require("../assets/avatars/animals-cat.jpg"),
  "animals-fox":require("../assets/avatars/animals-fox.jpg"),
  "animals-owl":require("../assets/avatars/animals-owl.jpg"),
  "animals-panda":require("../assets/avatars/animals-panda.jpg"),
  "cartoon-cloud":require("../assets/avatars/cartoon-cloud.jpg"),
  "cartoon-monster":require("../assets/avatars/cartoon-monster.jpg"),
  "cartoon-star":require("../assets/avatars/cartoon-star.jpg"),
  "fantasy-dragon":require("../assets/avatars/fantasy-dragon.jpg"),
  "fantasy-unicorn":require("../assets/avatars/fantasy-unicorn.jpg"),
  "fantasy-wizard":require("../assets/avatars/fantasy-wizard.jpg"),
  "kids-balloon":require("../assets/avatars/kids-balloon.jpg"),
  "kids-dino":require("../assets/avatars/kids-dino.jpg"),
  "kids-rainbow":require("../assets/avatars/kids-rainbow.jpg"),
  "nature-leaf":require("../assets/avatars/nature-leaf.jpg"),
  "nature-mountain":require("../assets/avatars/nature-mountain.jpg"),
  "nature-sunset":require("../assets/avatars/nature-sunset.jpg"),
  "robots-amber":require("../assets/avatars/robots-amber.jpg"),
  "robots-blue":require("../assets/avatars/robots-blue.jpg"),
  "robots-mint":require("../assets/avatars/robots-mint.jpg"),
  "space-astronaut":require("../assets/avatars/space-astronaut.jpg"),
  "space-planet":require("../assets/avatars/space-planet.jpg"),
  "space-rocket":require("../assets/avatars/space-rocket.jpg"),
};
export const color={bg:"#08080e",panel:"#141421",panel2:"#1c1930",ink:"#faf7ff",soft:"#c5b5ff",muted:"#b5b1c3",line:"#45405a",purple:"#8b5cf6",focus:"#e3d7ff"};
export function Logo(){return <Image source={require("../assets/brand.png")} accessibilityLabel="Movirune" style={{width:174,height:50}} resizeMode="contain"/>;}
export function Avatar({profile,size=112}:{profile:Profile;size?:number}){const asset=Object.hasOwn(avatars,profile.avatar)?avatars[profile.avatar]:undefined;return <View style={{width:size,height:size,borderRadius:size*.22,backgroundColor:color.panel2,alignItems:"center",justifyContent:"center"}}>{asset?<Image source={asset} style={{width:size,height:size,borderRadius:size*.22}} resizeMode="contain"/>:<Text style={{fontSize:size*.36,color:color.ink,fontWeight:"800"}}>{profile.name.slice(0,1).toUpperCase()}</Text>}</View>;}
export function FocusButton({label,onPress,preferred=false,disabled=false,active=false,style,children,onFocus}:{label:string;onPress:()=>void;preferred?:boolean;disabled?:boolean;active?:boolean;style?:StyleProp<ViewStyle>;children?:ReactNode;onFocus?:()=>void}){
 const [focused,setFocused]=useState(false);
 return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{disabled,selected:active}} disabled={disabled} hasTVPreferredFocus={preferred&&!disabled} onFocus={()=>{setFocused(true);onFocus?.();}} onBlur={()=>setFocused(false)} onPress={onPress} style={[s.button,active&&s.active,style,focused&&s.focus,disabled&&s.disabled]}>
  {children??<Text style={s.action}>{label}</Text>}
 </Pressable>;
}
export function Field(props:TextInputProps){const [focused,setFocused]=useState(false);return <TextInput {...props} placeholderTextColor={color.muted} style={[s.input,focused&&s.focus,props.style]} onFocus={e=>{setFocused(true);props.onFocus?.(e);}} onBlur={e=>{setFocused(false);props.onBlur?.(e);}}/>;}
export function Message({text}:{text?:string|null}){return text?<Text accessibilityRole="alert" style={s.error}>{text}</Text>:null;}
export function Loading({label="Loading…"}:{label?:string}){return <View style={{flexDirection:"row",alignItems:"center",gap:15,paddingVertical:24}}><ActivityIndicator size="large" color={color.soft}/><Text style={s.muted}>{label}</Text></View>;}
export function Heading({title,sub}:{title:string;sub?:string}){return <View style={{gap:4}}><Text style={s.heading}>{title}</Text>{sub?<Text style={s.muted}>{sub}</Text>:null}</View>;}
export const s=StyleSheet.create({button:{paddingHorizontal:18,paddingVertical:12,borderWidth:3,borderColor:"transparent",borderRadius:12,backgroundColor:color.panel2,justifyContent:"center",minHeight:52},focus:{borderColor:color.focus,backgroundColor:"#36285b"},active:{backgroundColor:"#423174"},disabled:{opacity:.5},action:{color:color.ink,fontSize:19,fontWeight:"700"},input:{padding:14,fontSize:22,color:color.ink,borderWidth:3,borderColor:color.line,borderRadius:10,backgroundColor:color.panel,minHeight:58},heading:{fontSize:35,fontWeight:"800",color:color.ink},muted:{color:color.muted,fontSize:19,lineHeight:27},error:{padding:12,color:"#ffc7ba",fontSize:18,backgroundColor:"#50262a",borderRadius:8}});
