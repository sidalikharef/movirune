# Go API · local development only

From apps/api, create a fresh .env from .env.example with a random URL-safe POSTGRES_PASSWORD (openssl rand -hex 32). Keep it private. Run:

```sh
docker compose up --build -d --wait
curl -f http://127.0.0.1:18181/readyz
docker compose down
```

Behind a trusted local reverse proxy or Cloudflare Tunnel set `TRUSTED_PROXY_IP_HEADER=CF-Connecting-IP` so per-client rate limits use the proxy-validated client address only when the direct peer is loopback; forwarded headers from direct non-loopback peers are ignored. Only the API binds to loopback. PostgreSQL 17 persists in the Compose volume. Compose down retains data. The non-root scratch image has no shell. The health probe assumes port 8080 inside the container. Shutdown drains requests for 12 seconds. Local Compose credentials bootstrap the database owner. Use separate migration and runtime roles, TLS, a secret manager, backups, managed ingress limits and explicit proxy trust before any deployment. No production deployment is configured.

For host development install Go 1.27.5 or newer, point DATABASE_URL at a local PostgreSQL instance, set LISTEN_ADDR (default 127.0.0.1:8080) and CORS_ORIGINS (space-separated exact browser origins, empty by default). Run go run ./cmd/api. Embedded numbered migrations are immutable. Startup fails on checksum drift. Add a new file to roll schema changes forward. Regenerate stable queries with sqlc v1.30.0 generate from apps/api.

Use TEST_DATABASE_URL only for a disposable database. Test accounts persist. The integration suite exercises migrations twice, ownership, PINs, revocation, snapshots, pagination, rollback and vault isolation.

```sh
test -z "$(gofmt -l .)"
go vet ./...
go test -count=1 ./...
go test -race -count=1 ./...
go run golang.org/x/vuln/cmd/govulncheck@v1.11.0 ./...
```

The local limiter uses peer IP fixed minute windows (600 API requests, 20 expensive auth operations, six PIN attempts per account), capped at 4096 counters. Do not trust arbitrary forwarding headers. The process has an eight-connection pool and eight-second handler deadlines. See [contracts](../../apps/api/openapi.yaml).

## Browser acceptance

For a disposable Compose project include both http://127.0.0.1:5173 and http://127.0.0.1:15173 separated by a space in CORS_ORIGINS. Run the API as above. From the repository root run pnpm build, pnpm exec playwright install chromium and node tests/accounts.mjs. This creates real test records. To try the UI run pnpm --filter @movirune/desktop dev --host 127.0.0.1 and open Profiles at http://127.0.0.1:5173. The loopback browser build defaults to port 18181. Other browser hosts require VITE_MOVIRUNE_API set to the HTTPS API origin at build time. This is public configuration. Tauri has no account access.

In Profiles choose Show sessions to list or revoke other sessions. With a selected profile open Add-ons, install TVmaze and submit a series title. Verify another profile starts without the connector. Disable or uninstall it to prevent new requests. Search terms are shared with TVmaze only when submitted. Run MOVIRUNE_LIVE_TVMAZE=1 node tests/accounts.mjs against the disposable project for a live lookup. Ordinary CI keeps the external lookup disabled.

For manual acceptance use a disposable account. Under Profiles select a profile and expand Manage. Rename it, set a PIN, reject a wrong PIN, then unlock it. Try removing the PIN, cancel a deletion and verify the profile remains. Confirm deletion only for disposable test data. Under Account security change a test password and confirm other sessions lose access. Verify signing in with the new password.

## CI dependencies

Local Compose keeps the usual Docker Hub defaults. Validation selects the Docker Official Images mirror on public ECR for PostgreSQL and the Go builder. When updating a pin, compare the OCI index digests from docker buildx imagetools inspect on docker.io/library and public.ecr.aws/docker/library for the identical version tag. Update both CI references and local version defaults together. Verify the Linux cargo-deny archive against the SHA-256 digest published on the EmbarkStudios GitHub release before updating its pinned workflow command. The same advisory and license checks remain required.

## Browser discovery

After reviewing [provider requirements](../architecture/providers.md), set TMDB_READ_TOKEN only in the private apps/api/.env file to an authorized TMDB API read access token. Recreate the local API container to apply the configuration. Never pass the token to Vite. Sign in, select a profile, open Discover and choose Live discovery. Credits and shelf settings controls the visible rows. The live setting lasts for the active profile session. Offline demo restores the fictional catalogue. Without the token the UI explains configuration and links to Add-ons for TVmaze.
