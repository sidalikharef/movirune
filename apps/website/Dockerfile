# Multi-stage production image for the Movirune marketing website.
#
# Stage 1: build the Astro static site.
# Stage 2: serve the static output with an unprivileged nginx.
FROM node:22-alpine AS build
WORKDIR /repo
RUN npm install -g pnpm@10.33.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/website apps/website
COPY packages packages
COPY docs docs
COPY assets assets
ARG SITE_URL=https://movirune.sidalikharef.cc
ARG DISCORD_INVITE
ENV ASTRO_TELEMETRY_DISABLED=1 \
    NODE_ENV=production
RUN pnpm install --frozen-lockfile && pnpm --filter @movirune/website build

FROM nginxinc/nginx-unprivileged:stable-alpine
COPY --from=build /repo/apps/website/out /usr/share/nginx/html
COPY apps/website/nginx.conf /etc/nginx/nginx.conf
USER 101
HEALTHCHECK CMD wget -qO- http://127.0.0.1:8080/health || exit 1
