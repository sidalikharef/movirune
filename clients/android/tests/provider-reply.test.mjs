/* SPDX-License-Identifier: GPL-3.0-or-later */
import {test} from "node:test";
import assert from "node:assert/strict";
import {parseProviderHealth,parseProviderReply,providerLookupMessage} from "../src/providerReply.ts";
test("accepts valid JSON stream arrays and desktop-compatible empty lists",()=>{
 const fixture={name:"Owned sample",url:"https://media.example.invalid/sample.mp4"};
 assert.deepEqual(parseProviderReply(JSON.stringify({streams:[fixture]})),[fixture]);
 for(const body of ['{}','{"streams":null}','{"streams":[]}'])assert.deepEqual(parseProviderReply(body),[]);
});
test("native failures are distinguished without leaking provider content or configuration",()=>{
 for(const [code,pattern] of [["provider_denied",/401\/403/],["provider_timeout",/timed out/],["provider_not_found",/404\/410/],["provider_rate_limited",/429/],["provider_redirect",/redirect/],["provider_address",/DNS/],["provider_too_large",/512 KiB/]])assert.throws(()=>parseProviderReply("error:"+code),pattern);
 assert.throws(()=>parseProviderReply("error:https://provider.example.invalid/private-secret"),/Provider lookup failed/);
 assert.doesNotMatch(providerLookupMessage(Error("https://provider.example.invalid/private-secret")),/private-secret/);
 for(const body of ["<html>private secret</html>",'{"streams":{}}','{"error":"private secret"}','null','[]'])assert.throws(()=>parseProviderReply(body),/invalid JSON|unreadable response/);
});

test("distinguishes native TLS and socket failures; diagnostic requires exact health response",()=>{
 assert.throws(()=>parseProviderReply("error:provider_tls"),/TLS certificate/);
 assert.throws(()=>parseProviderReply("error:provider_socket"),/secure network connection/);
 assert.doesNotThrow(()=>parseProviderHealth('{"ok":true}'));
 for(const body of ['{"ok":false}', '{}', 'null', '<html>private</html>'])assert.throws(()=>parseProviderHealth(body),/invalid JSON|unreadable response/);
 assert.throws(()=>parseProviderHealth("error:provider_tls"),/TLS certificate/);
});
