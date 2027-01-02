import assert from "node:assert/strict";
import test from "node:test";
import {Client} from "../src/shared/api.ts";

test("TV account client lists and revokes authorized sessions",async()=>{
 const calls=[];const tokens={access:"a".repeat(43),refresh:"r".repeat(43)};
 const responses={
  "POST /v1/login":()=>tokens,
  "GET /v1/me":()=>({account:"a1",session:"s1",email:"owner@example.org",verified:true}),
  "GET /v1/sessions":()=>[{id:"s1",device:"Living room TV",expires_at:"2027-02-01T00:00:00Z",last_active_at:"2027-01-02T09:00:00Z"},{id:"s2",device:"Bedroom TV",expires_at:"2027-02-01T00:00:00Z"}],
  "DELETE /v1/sessions/s2":()=>({ok:true}),
 };
 const store={value:null,async get(){return this.value;},async set(v){this.value=v;},async remove(){this.value=null;}};
 const transport=async(url,init)=>{
  const key=init.method+" "+new URL(url).pathname;calls.push(key);
  const handler=responses[key];if(!handler)throw new Error("unexpected "+key);
  return new Response(JSON.stringify(handler()),{status:200,headers:{"Content-Type":"application/json"}});
 };
 const client=new Client("https://api.test",store,transport,false,"Android TV");
 await client.login("owner@example.org","secret-long-password",true);
 assert.equal((await client.me()).session,"s1");
 const sessions=await client.sessions();
 assert.equal(sessions.length,2);
 assert.equal(sessions[0].last_active_at,"2027-01-02T09:00:00Z");
 assert.deepEqual(await client.revokeSession("s2"),{ok:true});
 assert.deepEqual(calls,["POST /v1/login","GET /v1/me","GET /v1/sessions","DELETE /v1/sessions/s2"]);
});
