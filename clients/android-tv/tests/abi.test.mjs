/* SPDX-License-Identifier: GPL-3.0-or-later */
import {test} from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
const require=createRequire(import.meta.url);
const {androidAbis}=require("../plugins/tv-requirements.cjs");
test("TV supports ARMv7 independently or in universal builds",()=>{
 assert.equal(androidAbis(),"armeabi-v7a,arm64-v8a,x86_64");
 assert.equal(androidAbis("armeabi-v7a"),"armeabi-v7a");
 for(const abi of ["","x86","armeabi","armeabi-v7a,armeabi-v7a","armeabi-v7a,"])assert.throws(()=>androidAbis(abi));
});
test("selected ABI is shared by Rust build and Gradle packaging",()=>{
 const script=readFileSync(new URL("../../android/scripts/build-peer-android.sh",import.meta.url),"utf8"),gradle=readFileSync(new URL("../../android/modules/movirune-transport/android/build.gradle",import.meta.url),"utf8");
 assert.match(script,/armv7-linux-androideabi; linker=armv7a-linux-androideabi24-clang; elf_class=ELF32/);
 assert.match(script,/MOVIRUNE_ANDROID_ABIS:-arm64-v8a,x86_64/);
 assert.match(gradle,/rootProject.findProperty\('reactNativeArchitectures'\)/);
 assert.match(gradle,/abiFilters\(\*nativeAbis\)/);
 assert.match(gradle,/nativeAbis.each/);
});
