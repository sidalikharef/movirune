# Go API · local development only

From apps/api, create a fresh .env from .env.example with a random URL-safe POSTGRES_PASSWORD (openssl rand -hex 32). Keep it private. Run:

```sh
docker compose up --build -d --wait
curl -f http://127.0.0.1:18181/readyz
docker compose down
```

Only the API binds to loopback. PostgreSQL 17 persists in the Compose volume. Compose down retains data. The non-root scratch image has no shell. The health probe assumes port 8080 inside the container. Shutdown drains requests for 12 seconds. Local Compose credentials bootstrap the database owner. Use separate migration and runtime roles, TLS, a secret manager, backups, managed ingress limits and explicit proxy trust before any deployment. No production deployment is configured.

For host development install Go 1.27.4 or newer, point DATABASE_URL at a local PostgreSQL instance, set LISTEN_ADDR (default 127.0.0.1:8080) and CORS_ORIGINS (space-separated exact browser origins, empty by default). Run go run ./cmd/api. Embedded numbered migrations are immutable. Startup fails on checksum drift. Add a new file to roll schema changes forward. Regenerate stable queries with sqlc v1.30.0 generate from apps/api.

Use TEST_DATABASE_URL only for a disposable database. Test accounts persist. The integration suite exercises migrations twice, ownership, PINs, revocation, snapshots, pagination, rollback and vault isolation.

```sh
test -z "$(gofmt -l .)"
go vet ./...
go test -count=1 ./...
go test -race -count=1 ./...
go run golang.org/x/vuln/cmd/govulncheck@v1.11.0 ./...
```

The local limiter uses peer IP fixed minute windows (600 API requests, 20 expensive auth operations, six PIN attempts per account), capped at 4096 counters. Do not trust arbitrary forwarding headers. The process has an eight-connection pool and eight-second handler deadlines. See [contracts](../../apps/api/openapi.yaml).
