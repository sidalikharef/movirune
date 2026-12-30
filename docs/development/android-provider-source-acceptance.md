# Android provider HTTPS acceptance

The phone and Android TV share the Android native provider module. An enabled
provider badge only confirms the account/profile configuration: it does not
prove its manifest or source endpoint was fetched. A connection error occurs
before a player, codec, or media download is invoked.

## Change

Declarative HTTPS JSON now uses the platform's TLS verifier through the existing
Media3 OkHttp 4.12.0 dependency, independent of Rust/JNI playback initialization.
No additional providers, credentials or media sources are included. The
network boundary remains strict: validated public DNS records pinned to the
requested host, HTTPS, no proxies, redirects, cookies or authentication, and
a maximum 512 KiB UTF-8 body. Mixed/private DNS answers fail closed. Provider
TLS, DNS, socket, timeout, HTTP and response failures are reported as separate
sanitized codes. Rust continues to own playback transport; Media3 owns decoding.

The mobile and TV Expo clients both expose **About → Test source HTTPS**.
This makes a read-only request to the official account service's public
`/healthz` endpoint using the same native provider transport. This is not a
provider result or playback test and does not alter viewing history.

## Validation

- Host Kotlin/JVM tests exercise the production source policy, including a
  real private-CA TLS server with synthetic JSON, untrusted-cert rejection,
  redirect refusal, public-only DNS, bounded response reads, and error
  sanitization. The test server is loopback and test-only; production
  `fetch()` always rejects private addresses.
- Phone and TV TypeScript and source-policy suites must pass.
- Physical Android SDK/NDK build and IRIS 32-bit ARMv7 TV acceptance remain
  required. The cloud host cannot resolve the official public domain directly
  without its proxy; production prohibits proxies. No actual provider's media,
  credentials or configuration was fetched for these tests.

## Physical device acceptance order

1. Build the standalone phone or ARMv7 TV client (not Expo Go), install the
   new APK and sign in with your existing account.
2. Open About and run Test source HTTPS. If it fails, capture the sanitized
   category only. Check device Wi-Fi, DNS, date/time and certificate trust.
3. On an adult profile, query a user-configured provider for authorized
   media. Confirm that an enabled badge, empty result, rejected result and
   connection failure are distinct. Inspect the displayed category; never
   log the configured URL or tokens. Do not relax TLS or redirect protections.
4. Separately test the bundled original silent clip. Then test a known
   authorized playable source: first frame, seek, resume, pause, subtitle
   and audio behavior as applicable, followed by player disposal and
   checkpoint persistence. A successful HTTPS probe is not proof of media
   playback.
5. Repeat on physical phone and TV. Windows desktop uses a separate native
   HTTPS implementation; test independently there before claiming parity.

For a fully native successor, keep this transport isolated from the UI,
share it across the phone and d-pad TV entry points, preserve existing
account contracts and the backend, and establish the above gates before
replacing the Expo clients. Keep the existing clients until accepted.
