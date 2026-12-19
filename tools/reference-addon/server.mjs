#!/usr/bin/env node
// Standalone Movirune/Stremio-compatible reference add-on for local development and integration tests.
// Never deploy this test provider to the production Movirune account server.
import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const movirune = "org.movirune.reference";
const bunny = "https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/360/Big_Buck_Bunny_360_10s_1MB.mp4";
const sintel = "https://media.w3.org/2010/05/sintel/trailer.mp4";
const artwork = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 300 450'%3E%3Crect width='300' height='450' fill='%2315132a'/%3E%3Cpath d='M60 300l70-110 50 70 40-50 50 90z' fill='%238b5cf6'/%3E%3Ccircle cx='215' cy='105' r='34' fill='%23fde68a'/%3E%3C/svg%3E";

function movies(base) {
  const main = [
    { id: "tt9000001", type: "movie", name: "Big Buck Bunny", poster: artwork, background: artwork, description: "Openly licensed Blender Foundation short used as a reference playback fixture (CC BY 3.0).", releaseInfo: "2008", year: "2008", imdbRating: "8.0", genres: ["Animation", "Short"], runtime: "10 min" },
    { id: "tt9000003", type: "movie", name: "Sintel", poster: artwork, background: artwork, description: "Open movie trailer from the Blender Foundation used as a reference HTTPS playback fixture (CC BY 3.0).", releaseInfo: "2010", year: "2010", imdbRating: "7.7", genres: ["Animation", "Fantasy"], runtime: "1 min" },
  ];
  for (let index = 1; index <= 22; index += 1) {
    main.push({ id: "tt900" + String(1000 + index), type: "movie", name: "Reference Open Short " + String(index).padStart(2, "0"), poster: artwork, background: artwork, description: "Synthetic reference catalogue item " + index + " for pagination and search tests. Not a real production title.", releaseInfo: String(2000 + index), year: String(2000 + index), imdbRating: "6.5", genres: ["Test Catalogue"], runtime: "10 min" });
  }
  return main;
}

function manifest() {
  return {
    id: movirune,
    version: "1.0.0",
    name: "Movirune Reference Provider",
    description: "Standalone development provider with openly licensed test media, catalogues, search, pagination, episodes, subtitles, configuration and HTTPS playback.",
    types: ["movie", "series"],
    idPrefixes: ["tt"],
    resources: ["catalog", "meta", "stream", "subtitles", "addon_catalog", { name: "custom_preview", types: ["movie"] }],
    catalogs: [
      { type: "movie", id: "open-films", name: "Open Films", extra: [{ name: "search", isRequired: false }, { name: "skip", isRequired: false }] },
      { type: "series", id: "open-series", name: "Open Series", extra: [{ name: "search", isRequired: false }, { name: "skip", isRequired: false }] },
    ],
    addonCatalogs: [{ type: "all", id: "official", name: "Reference Add-ons" }],
    config: [
      { key: "display_label", type: "text", title: "Display label", default: "Reference" },
      { key: "token", type: "password", title: "Optional reference token", required: false },
    ],
    behaviorHints: { configurationRequired: false },
  };
}

const series = [
  { id: "tt9000002", type: "series", name: "Pioneer Shorts", poster: artwork, background: artwork, description: "Reference series fixture with two openly licensed test episodes.", releaseInfo: "2024", year: "2024", imdbRating: "8.2", genres: ["Anthology"], videos: [
    { id: "tt9000002:1:1", title: "First Light", season: 1, episode: 1, released: "2024-01-01", thumbnail: artwork, overview: "First reference episode using Big Buck Bunny." },
    { id: "tt9000002:1:2", title: "Second Reel", season: 1, episode: 2, released: "2024-01-08", thumbnail: artwork, overview: "Second reference episode using Sintel." },
  ] },
];

function endpoint(basePath, suffix = "") { return basePath.replace(/\/manifest\.json$/, "") + suffix; }

export function createReferenceAddonServer({ publicOrigin, cert, key, quiet = false } = {}) {
  let origin = publicOrigin;
  const requests = [];
  function handle(req, res) {
    const parsed = new URL(req.url, "http://localhost");
    const pathname = parsed.pathname;
    requests.push({ method: req.method, path: pathname });
    const send = (status, value, type = "application/json; charset=utf-8") => {
      res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
      res.end(type.startsWith("application/json") ? JSON.stringify(value) : value);
    };
    const currentOrigin = origin || "http://localhost";
    const basePath = pathname.endsWith("/manifest.json") ? pathname : "";
    if (req.method === "GET" && (pathname === "/manifest.json" || pathname.endsWith("/manifest.json"))) return send(200, manifest());
    if (req.method === "GET" && pathname === "/health") return send(200, { ok: true });
    const catalogMatch = /^(.*)\/catalog\/(movie|series)\/([^/]+)(?:\/([^/]+))?\.json$/.exec(pathname);
    if (req.method === "GET" && catalogMatch) {
      const [, prefix, type, id, rawExtra] = catalogMatch;
      if ((type === "movie" && id !== "open-films") || (type === "series" && id !== "open-series")) return send(404, { error: "catalog_not_found" });
      const extras = {};
      for (const part of (rawExtra ?? "").split("&")) {
        const split = part.indexOf("=");
        if (split > 0) extras[decodeURIComponent(part.slice(0, split))] = decodeURIComponent(part.slice(split + 1));
      }
      const query = decodeURIComponent(parsed.searchParams.get("search") || extras.search || "").toLowerCase();
      const skip = Math.max(0, Number(extras.skip || parsed.searchParams.get("skip") || 0) || 0);
      const all = type === "movie" ? movies(prefix) : series;
      const filtered = query ? all.filter((item) => item.name.toLowerCase().includes(query)) : all;
      return send(200, { metas: filtered.slice(skip, skip + 20) });
    }
    const metaMatch = /^(.*)\/meta\/(movie|series)\/([^/]+)\.json$/.exec(pathname);
    if (req.method === "GET" && metaMatch) {
      const [, , type, rawId] = metaMatch;
      const id = decodeURIComponent(rawId);
      const item = (type === "movie" ? movies("") : series).find((entry) => entry.id === id);
      return item ? send(200, { meta: item }) : send(404, { error: "meta_not_found" });
    }
    const streamMatch = /^(.*)\/stream\/(movie|series)\/([^/]+)\.json$/.exec(pathname);
    if (req.method === "GET" && streamMatch) {
      const [, , type, rawId] = streamMatch;
      const id = decodeURIComponent(rawId);
      const token = parsed.searchParams.get("token") || "";
      const label = parsed.searchParams.get("display_label") || "Reference";
      const configured = token ? " · configured credential" : "";
      if (type === "movie" && id === "tt9000001") return send(200, { streams: [
        { name: "Movirune Reference", title: "HTTPS · Big Buck Bunny · 360p" + configured, url: bunny, behaviorHints: { filename: "BigBuckBunny.mp4" }, audioLanguages: ["en-US"], subtitleLanguages: ["en"], videoCodec: "H264", audioCodec: "AAC", audioChannels: "2.0", videoSize: 991017 },
        { name: "HLS adaptive sample", title: "HTTPS HLS adaptive stream", url: "https://test-videos.co.uk/vids/bigbuckbunny/hls/360/Big_Buck_Bunny_360.m3u8", audioLanguages: ["en-US"] },
        { name: "P2P sample", title: "Authorized P2P metadata format is not supported yet", infoHash: "0123456789abcdef0123456789abcdef01234567" },
      ] });
      if (type === "movie" && id === "tt9000003") return send(200, { streams: [{ name: "Movirune Reference", title: "HTTPS · Sintel trailer" + configured, url: sintel, behaviorHints: { filename: "Sintel.mp4" } }] });
      if (type === "series" && id === "tt9000002:1:1") return send(200, { streams: [{ name: "Movirune Reference", title: "S01E01 · HTTPS · Big Buck Bunny" + configured, url: bunny }] });
      if (type === "series" && id === "tt9000002:1:2") return send(200, { streams: [{ name: "Movirune Reference", title: "S01E02 · HTTPS · Sintel" + configured, url: sintel }] });
      return send(200, { streams: [{ name: "Reference Info", description: "No playable source for " + type + " " + id.slice(0, 80) }] });
    }
    const subtitlesMatch = /^(.*)\/subtitles\/(movie|series)\/([^/]+)\.json$/.exec(pathname);
    if (req.method === "GET" && subtitlesMatch) {
      const [, prefix, type, rawId] = subtitlesMatch;
      const id = decodeURIComponent(rawId);
      const base = currentOrigin;
      const sub = `${base.replace(/\/$/, "")}/subs/${type}-${encodeURIComponent(id)}-en.srt`;
      return send(200, { subtitles: [{ id: "en", url: sub, lang: "en" }] });
    }
    if (req.method === "GET" && /\/subs\/.*-en\.srt$/.test(pathname)) {
      return send(200, "1\n00:00:00,000 --> 00:00:03,000\nMovirune reference subtitle track.\n\n", "application/x-subrip; charset=utf-8");
    }
    const addonCatalogMatch = /^(.*)\/addon_catalog\/([^/]+)\/([^/]+)\.json$/.exec(pathname);
    if (req.method === "GET" && addonCatalogMatch) {
      if (parsed.searchParams.get("fail") === "1") return send(503, { error: "unavailable" });
      return send(200, { addons: [{ id: "org.movirune.reference.extra", name: "Reference Extra", version: "1.0.0", description: "Example linked add-on entry returned by addon_catalog.", transportName: "Reference", transportUrl: "https://example.invalid/manifest.json" }] });
    }
    if (req.method === "GET" && pathname === "/") {
      return send(200, "Movirune reference add-on. Use /manifest.json", "text/plain; charset=utf-8");
    }
    return send(404, { error: "not_found" });
  }
  let server;
  if (cert && key) {
    server = https.createServer({ cert: fs.readFileSync(cert), key: fs.readFileSync(key) }, handle);
  } else {
    server = http.createServer(handle);
  }
  server.on("listening", () => {
    const address = server.address();
    if (!origin && address && typeof address === "object") origin = (cert && key ? "https" : "http") + "://127.0.0.1:" + address.port;
    if (!quiet) console.log("Reference add-on listening at " + origin + "/manifest.json");
  });
  return { server, requests, origin: () => origin };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = Object.fromEntries(process.argv.slice(2).join(" ").split("--").filter(Boolean).map((part) => { const [key, ...rest] = part.trim().split(" "); return [key, rest.join(" ").trim()]; }));
  const port = Number(args.port || process.env.PORT || 8787);
  const host = args.host || "127.0.0.1";
  const addon = createReferenceAddonServer({ publicOrigin: args["public-origin"], cert: args.cert, key: args.key });
  addon.server.listen(port, host);
}
