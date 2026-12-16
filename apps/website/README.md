# Static Next.js site

From root run pnpm install --frozen-lockfile and pnpm --filter @movirune/website dev. Build with pnpm build. SITE_URL and DISCORD_INVITE are public build inputs. Only set a verified HTTPS invitation. Run node apps/website/releases.mjs to inspect public release assets and verification files before editorial review.

## After founder approval only

On sids recheck port 17650 with ss -ltn and docker ps. It was free during preparation. From apps/website copy .env.example to .env and review values. Run docker compose config, docker compose up -d --build and curl -f http://127.0.0.1:17650/health. Check static routes and logs before routing traffic.

After explicit DNS approval add only movirune.sidalikharef.cc to the existing Cloudflare Tunnel public hostnames with HTTP origin 127.0.0.1:17650 if the connector runs on the host. If containerized, stop here and review connectivity separately. Never change other routes or networks. Verify HTTPS and canonical paths. Roll back by removing only the new hostname and running docker compose down for this project.
