/* SPDX-License-Identifier: GPL-3.0-or-later */
import test from "node:test";
import assert from "node:assert/strict";
import {decidePeerPermission,grantPeerPermission,hasPeerPermission,peerConsentKey} from "../src/peerConsentPolicy.ts";
test("explicit local consent is profile-scoped, persistent, and revocable",async()=>{
 const storage=new Map();let prompts=0,accept=false;
 const read=async k=>storage.get(k)??null,write=async(k,v)=>{storage.set(k,v);};
 const confirm=async()=>{prompts++;return accept;};
 const run=id=>decidePeerPermission(id,()=>true,read,write,confirm);
 assert.equal(await run("profile-a"),false);
 assert.equal(storage.size,0);
 accept=true;
 assert.equal(await run("profile-a"),true);
 assert.equal(await run("profile-a"),true);
 assert.equal(prompts,2);
 assert.equal(await run("profile-b"),true);
 assert.equal(prompts,3);
 storage.delete(peerConsentKey("profile-a"));accept=false;
 assert.equal(await run("profile-a"),false);
 assert.equal(prompts,4);
 assert.equal(await run("profile-b"),true);
});
test("unknown value, cancelled navigation and storage errors fail closed",async()=>{
 let writes=0;let active=true;
 assert.equal(await decidePeerPermission("a",()=>active,async()=>"legacy",async()=>{writes++;},async()=>{active=false;return true;}),false);
 assert.equal(writes,0);
 await assert.rejects(decidePeerPermission("a",()=>true,async()=>null,async()=>{throw Error("unavailable");},async()=>true),/unavailable/);
 assert.equal(await decidePeerPermission("",()=>true,async()=>null,async()=>{},async()=>true),false);
});

test("shared P2P preference reads and grants without prompting repeatedly",async()=>{
 const storage=new Map();let active=true;
 const read=async k=>storage.get(k)??null,write=async(k,v)=>{storage.set(k,v);};
 assert.equal(await hasPeerPermission("p",()=>active,read),false);
 assert.equal(await grantPeerPermission("p",()=>active,write),true);
 assert.equal(await hasPeerPermission("p",()=>active,read),true);
 assert.equal(await hasPeerPermission("p",()=>false,read),false);
});
