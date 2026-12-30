/* SPDX-License-Identifier: GPL-3.0-or-later */
const messages:Record<string,string>={
 provider_address:"Provider address or DNS could not be verified.",
 provider_client:"The secure provider client could not initialize.",
 provider_timeout:"Provider request timed out. Try again.",
 provider_tls:"The provider TLS certificate or secure handshake could not be verified.",
 provider_socket:"The provider host resolved, but the secure network connection could not open.",
 provider_connection:"Secure HTTPS connection failed. Check network and provider availability.",
 provider_redirect:"Provider returned an unsupported redirect. Check its installed manifest.",
 provider_denied:"Provider refused access (HTTP 401/403). Check your account or configuration.",
 provider_not_found:"Provider resource not found (HTTP 404/410). Check configuration and title support.",
 provider_rate_limited:"Provider is rate-limiting requests (HTTP 429). Try again later.",
 provider_server_error:"Provider server returned an error (HTTP 5xx). Try again later.",
 provider_http_error:"Provider returned an unexpected HTTP response.",
 provider_encoding:"Provider returned an unsupported encoded response.",
 provider_response:"Provider returned invalid JSON or an unreadable response.",
 provider_too_large:"Provider response exceeds the safe 512 KiB limit.",
};
const generic="Provider lookup failed. Check its configuration and connection.";
export class ProviderLookupError extends Error {
 constructor(code:string){super(Object.hasOwn(messages,code)?messages[code]:generic);this.name="ProviderLookupError";}
}
export function providerLookupMessage(error:unknown){return error instanceof ProviderLookupError?error.message:generic;}
export function parseProviderReply(body:unknown):unknown[]{
 if(typeof body!=="string"||!body)throw new ProviderLookupError("provider_connection");
 if(body.startsWith("error:"))throw new ProviderLookupError(body.slice(6));
 let reply:unknown;
 try{reply=JSON.parse(body);}catch{throw new ProviderLookupError("provider_response");}
 if(!reply||typeof reply!=="object"||Array.isArray(reply))throw new ProviderLookupError("provider_response");
 const {streams,error} = reply as {streams?:unknown;error?:unknown};
 if(error)throw new ProviderLookupError("provider_response");
 // Match the desktop protocol: an absent or null list is a valid empty response.
 if(streams==null)return [];
 if(!Array.isArray(streams))throw new ProviderLookupError("provider_response");
 return streams;
}

// The official account health endpoint is a harmless public diagnostic, not
// a provider or playback source. Never treat arbitrary result JSON as success.
export function parseProviderHealth(body:unknown):void {
 if(typeof body!=="string"||!body)throw new ProviderLookupError("provider_connection");
 if(body.startsWith("error:"))throw new ProviderLookupError(body.slice(6));
 let data:unknown;
 try { data=JSON.parse(body); } catch { throw new ProviderLookupError("provider_response"); }
 if(!data||typeof data!=="object"||(data as {ok?:unknown}).ok!==true)throw new ProviderLookupError("provider_response");
}
