import assert from "node:assert/strict";
import test from "node:test";
import {Client} from "../src/api.ts";

function fixtureClient(){
 const calls=[];let tokens={access:"a".repeat(43),refresh:"r".repeat(43)};
 const responses={
  "POST /v1/login":()=>({access:tokens.access,refresh:tokens.refresh}),
  "POST /v1/register":()=>({access:tokens.access,refresh:tokens.refresh}),
  "GET /v1/me":()=>({account:"a1",session:"s1",email:"owner@example.org",verified:true}),
  "GET /v1/sessions":()=>[{id:"s1",device:"Android",expires_at:"2027-02-01T00:00:00Z"},{id:"s2",device:"Android TV",expires_at:"2027-02-01T00:00:00Z"}],
  "DELETE /v1/sessions/s2":()=>({ok:true}),
  "POST /v1/profiles":()=>({id:"p2"}),
  "PUT /v1/profiles/p1":()=>({id:"p1"}),
  "PUT /v1/password":()=>({ok:true}),
  "DELETE /v1/account":()=>({ok:true}),
 };
 const store={value:null,async get(){return this.value;},async set(v){this.value=v;},async remove(){this.value=null;}};
 const transport=async(url,init)=>{
  const parsed=new URL(url);const key=init.method+" "+parsed.pathname;
  calls.push({key,body:init.body?JSON.parse(init.body):undefined,authorization:init.headers?.Authorization});
  const handler=responses[key];if(!handler)throw new Error("unexpected "+key);
  return new Response(JSON.stringify(handler()),{status:200,headers:{"Content-Type":"application/json"}});
 };
 const client=new Client("https://api.test",store,transport,false,"Android");
 return {client,calls,store};
}

test("Android account management uses bounded profile, password, deletion and session endpoints",async()=>{
 const {client,calls,store}=fixtureClient();
 await client.login("owner@example.org","secret-long-password",true);
 assert.deepEqual(await client.me(),{account:"a1",session:"s1",email:"owner@example.org",verified:true});
 assert.equal((await client.sessions()).length,2);
 assert.deepEqual(await client.revokeSession("s2"),{ok:true});
 assert.deepEqual(await client.createProfile("Nova","orbit","1234",21),{id:"p2"});
 assert.deepEqual(await client.updateProfile("p1",{name:"Alex","avatar":"animals-fox",maxAge:21,pin:""}),{id:"p1"});
 assert.deepEqual(calls.find(call=>call.key==="POST /v1/profiles").body,{name:"Nova",avatar:"orbit",pin:"1234",maxAge:21});
 assert.deepEqual(calls.find(call=>call.key==="PUT /v1/profiles/p1").body,{name:"Alex",avatar:"animals-fox",pin:"",maxAge:21});
 assert.equal(calls.find(call=>call.key==="POST /v1/profiles").authorization,"Bearer "+"a".repeat(43));
 await client.changePassword("old-long-password","new-long-password");
 assert.equal(store.value,null,"password change clears remembered refresh token");
 assert.equal(calls.find(call=>call.key==="PUT /v1/password").body.current,"old-long-password");
 await assert.rejects(()=>client.sessions(),/Sign in required/);
 await client.login("owner@example.org","new-long-password",false);
 await client.deleteAccount("new-long-password","DELETE");
 assert.equal(calls.find(call=>call.key==="DELETE /v1/account").body.confirm,"DELETE");
 assert.equal(store.value,null,"account deletion clears stored credentials");
});
