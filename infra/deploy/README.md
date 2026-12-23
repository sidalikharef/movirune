# Backend alpha deployment

This deploys only the Go API and PostgreSQL 17 for the account/synchronization service. It never deploys a frontend, media streaming, transcoding or artwork hosting. Compose project: `movirune-develop`; API binds only loopback (`127.0.0.1:17642` by default) and PostgreSQL has no host port. A Cloudflare Tunnel route maps only `movirune-server.sidalikharef.cc` to the loopback API.

## First deployment

On the server, from `~/deployments/movirune-develop`:

```sh
install -m 600 infra/deploy/compose.yaml compose.yaml
install -m 700 infra/deploy/*.sh .
cp infra/deploy/.env.example .env
# edit .env: set a unique POSTGRES_PASSWORD and API_PORT=17642
chmod 600 .env
./update-develop.sh /path/to/repo/apps/api <full-git-sha>
```

`update-develop.sh` syncs `apps/api` without `.env`, records the commit, builds `movirune-api:<sha>`, starts Compose with health waiting and verifies `/readyz`. `deploy-develop.sh` uses `flock` to block concurrent deployments, records `.current_image` and `.previous_image`, and never changes database volumes.

## Operations

```sh
./status.sh
./backup-db.sh
docker compose -p movirune-develop -f compose.yaml logs --tail=100 api
./rollback.sh   # previous API image only; database schema is not rolled back
```

Install `cron.example` in the deployment user's crontab for daily compressed backups at 03:15 UTC. Daily backups retain seven copies; Sunday copies retain four weekly copies. Restore is intentionally guarded by `CONFIRM_RESTORE=yes` and requires stopping the API and taking a fresh backup first. Validate restores against a disposable PostgreSQL instance. Never reset the live database or run global Docker prune commands.

The API reads optional server-side `TMDB_READ_TOKEN` and `COMMUNITY_MANIFESTS` only from `.env`; leave them empty unless explicitly configured. Keep `CORS_ORIGINS` empty for native-only alpha access and add only exact browser origins if needed. TLS terminates at Cloudflare Tunnel; do not expose PostgreSQL or the loopback API port publicly.

`deploy-develop.sh` and `rollback.sh` persist the selected immutable `API_IMAGE` tag in `.env`; ordinary `docker compose up -d --no-deps --force-recreate api` recreations preserve that image instead of falling back to the local build tag.
