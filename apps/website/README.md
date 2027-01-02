# Static Astro site

From root run pnpm install --frozen-lockfile and pnpm --filter @movirune/website dev. Build with pnpm build. SITE_URL and DISCORD_INVITE are public build inputs. Only set a verified HTTPS invitation. Run node apps/website/releases.mjs to inspect public release assets and verification files before editorial review.

## After founder approval only

On sids recheck port 17650 with ss -ltn and docker ps. It was free during preparation. From apps/website copy .env.example to .env and review values. Run docker compose config, docker compose up -d --build and curl -f http://127.0.0.1:17650/health. Check static routes and logs before routing traffic.

After explicit DNS approval add only movirune.sidalikharef.cc to the existing Cloudflare Tunnel public hostnames with HTTP origin 127.0.0.1:17650 if the connector runs on the host. If containerized, stop here and review connectivity separately. Never change other routes or networks. Verify HTTPS and canonical paths. Roll back by removing only the new hostname and running docker compose down for this project.

## Windows app gallery

Four actual Windows captures provided by the maintainer on 2 January 2027 are displayed on Home and Platforms. They retain the original desktop content and dimensions and were encoded as WebP for efficient delivery. They show the UI only: provider-reported source results do not verify availability, rights or playback. No claim about the exact release build or device certification is inferred.

| Screenshot | Original dimensions | Original PNG SHA-256 |
| --- | --- | --- |
| profiles.webp | 1440×1080 | f150a9909bf5dbbc045422cb809d58834766ee45669fba0a40f46eb943ac659b |
| profile-pin.webp | 1440×1080 | 087197c5897f3b893763e52efbee9029c0556d3bd141995aa14eb3dbf4c1760e |
| title-details.webp | 1437×1080 | ea6be08f0b624ad891e5f5f7de046259e877adc4864c8652d9cbb11072fc69db |
| source-chooser.webp | 1440×1080 | 0d6de27480dea3fece54a1abb6e6b498a7163e34918c363d805457b53fc2a65e |
