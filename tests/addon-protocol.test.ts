import test from "node:test";
import assert from "node:assert/strict";
import { addonPlaybackSummary, fetchManifestNative, fetchAddonStreams, addonSourceId, addonStreamRequestId, addonSupports, canonicalLanguage, languageDisplayName, languageFlag, normalizeManifestInput, parseAddonSourceId, parseTorrentSource, sourceMetadata, sourceTransport, validPublicManifestUrl, validateManifest } from "../apps/desktop/src/addonTransport.ts";

test("Stremio manifest compatibility, unknown optional resources and config mapping", () => {
  const manifest = validateManifest({
    id: "org.example.stremio",
    version: "2.1.0",
    name: "Stremio Compatible",
    description: "test",
    types: ["movie", "series", "tv"],
    idPrefixes: ["tt"],
    resources: ["catalog", "meta", "subtitles", "addon_catalog", { name: "stream", types: ["movie"], idPrefixes: ["tt"] }, "optional_x"],
    catalogs: [{ type: "movie", id: "top", name: "Top", extra: [{ name: "search", isRequired: false }, { name: "skip", isRequired: false }] }],
    addonCatalogs: [{ type: "all", id: "official", name: "Official" }],
    config: [{ key: "token", type: "password", title: "Token" }, { key: "mode", type: "enum", title: "Mode", options: ["a", "b"] }],
    behaviorHints: { configurationRequired: false },
  });
  assert.deepEqual(manifest.unsupportedResources, ["optional_x"]);
  assert.ok(manifest.resources.includes("addon_catalog"));
  assert.equal(manifest.resourceSpecs?.length, 6);
  assert.equal(manifest.idPrefixes?.[0], "tt");
  assert.equal(manifest.addonCatalogs?.[0].id, "official");
  assert.equal(manifest.catalogs?.[0].extra?.[0].name, "search");
  assert.equal(manifest.configSchema?.[0].type, "secret");
  assert.equal(manifest.configSchema?.[1].type, "select");
  assert.equal(manifest.needsConfig, false);
  assert.equal(addonSupports(manifest, "stream", "movie", "tt123"), true);
  assert.equal(addonSupports(manifest, "stream", "series", "tt123"), false);
  assert.equal(addonSupports(manifest, "optional_x"), true);
  assert.equal(validPublicManifestUrl("https://catalog.example/configured/path/manifest.json"), true);
  assert.equal(validPublicManifestUrl("https://127.0.0.1/manifest.json"), false);
  assert.equal(validPublicManifestUrl("http://catalog.example/manifest.json"), false);
  const id = addonSourceId("org.example:stremio", "series", "tt123:1:2");
  assert.deepEqual(parseAddonSourceId(id), { manifestId: "org.example:stremio", type: "series", originalId: "tt123:1:2" });
});

test("manifest URL normalization accepts stremio scheme and rejects unsafe forms", () => {
  assert.equal(normalizeManifestInput(" stremio://catalog.example/manifest.json "), "https://catalog.example/manifest.json");
  assert.equal(normalizeManifestInput("stremio://https://catalog.example/manifest.json"), "https://catalog.example/manifest.json");
  assert.equal(normalizeManifestInput("https://catalog.example/manifest.json"), "https://catalog.example/manifest.json");
  assert.equal(validPublicManifestUrl(normalizeManifestInput("stremio://catalog.example/manifest.json")), true);
  assert.equal(validPublicManifestUrl(normalizeManifestInput("stremio://127.0.0.1/manifest.json")), false);
  assert.equal(validPublicManifestUrl(normalizeManifestInput("stremio://catalog.example/manifest.json?bad=1")), false);
});

test("manifest review sanitizes remote URLs and distinguishes playback compatibility", () => {
  const base = {
    id: "org.example.review", version: "1.0.0", name: "Review", types: ["movie"], resources: ["catalog"], catalogs: [{ type: "movie", id: "all" }],
  };
  const sanitized = validateManifest({ ...base, homepage: "http://localhost/home", logo: "https://127.0.0.1/logo.png", background: "https://user@example.org/bg.jpg" });
  assert.equal(sanitized.homepage, undefined);
  assert.equal(sanitized.logo, undefined);
  assert.equal(sanitized.background, undefined);
  const safe = validateManifest({ ...base, homepage: "https://catalog.example/provider", logo: "https://cdn.catalog.example/logo.png" });
  assert.equal(safe.homepage, "https://catalog.example/provider");
  assert.equal(safe.logo, "https://cdn.catalog.example/logo.png");
  assert.equal(addonPlaybackSummary(validateManifest(base)).declaresStream, false);
  const stream = validateManifest({ ...base, resources: ["stream"], catalogs: [] });
  assert.equal(addonPlaybackSummary(stream).declaresStream, true);
  assert.match(addonPlaybackSummary(stream).text, /direct HTTPS progressive media and authorized HLS\/DASH/i);
  assert.match(addonPlaybackSummary(stream).text, /opt-in BitTorrent P2P playback on Linux/i);
  assert.match(addonPlaybackSummary(stream).text, /external links and YouTube/i);
  assert.equal(validPublicManifestUrl("https://provider.example/a/../manifest.json"), false);
});

test("source metadata only reports provider-declared technical and language data", () => {
  const meta = sourceMetadata({
    name: "1080p HEVC HDR10+ Dual Audio", title: "English subtitles · DTS 5.1",
    url: "https://media.example/video.mkv", videoSize: 1288490188,
    audioLanguages: ["ja-JP", "en"], subtitleLanguages: ["ar", "fr"],
    videoCodec: "HEVC", audioCodec: "DTS", audioChannels: "5.1", flags: ["dual", "subtitles"],
  });
  assert.equal(meta.resolution, "1080p");
  assert.deepEqual(meta.hdr, ["HDR10+"]);
  assert.equal(meta.videoCodec, "HEVC");
  assert.equal(meta.audioCodec, "DTS");
  assert.equal(meta.audioChannels, "5.1");
  assert.equal(meta.size, "1.2 GB");
  assert.equal(meta.sizeBytes, 1288490188);
  assert.deepEqual(meta.audioLanguages, ["ja-JP", "en"]);
  assert.deepEqual(meta.subtitleLanguages, ["ar", "fr"]);
  assert.deepEqual(meta.flags?.sort(), ["dual", "subtitles"]);
  const sparse = sourceMetadata({ title: "Unlabelled source", url: "https://media.example/video.mp4" });
  assert.equal(sparse.resolution, undefined);
  assert.equal(sparse.videoCodec, undefined);
  assert.equal(sparse.audioLanguages, undefined);
  assert.equal(sparse.sizeBytes, undefined);
  assert.equal(sourceMetadata({ title: "4K AV1 121.5 MB", videoSize: 0 }).resolution, "4K");
  assert.equal(sourceMetadata({ title: "4K AV1 121.5 MB" }).size, "122 MB");
});
test("language helpers preserve regions and never invent country flags", () => {
  assert.equal(canonicalLanguage("Japanese"), "ja");
  assert.equal(canonicalLanguage("ja-JP"), "ja-JP");
  assert.equal(canonicalLanguage("pt_br"), "pt-BR");
  assert.equal(languageDisplayName("ja-JP"), "Japanese (JP)");
  assert.equal(languageDisplayName("ar"), "Arabic");
  assert.equal(languageFlag("ja-JP"), "🇯🇵");
  assert.equal(languageFlag("ja"), "");
  assert.equal(languageFlag("en"), "");
});
test("stream candidate requests prefer provider-declared IMDb IDs and preserve episodes", () => {
  const manifest = validateManifest({
    id: "org.example.streams", version: "1.0.0", name: "Streams", types: ["movie", "series"], resources: [{
      name: "stream", types: ["movie", "series"], idPrefixes: ["tt"],
    }],
  });
  const addon = { origin: "https://provider.example/manifest.json", manifest, enabled: true };
  assert.equal(addonStreamRequestId(addon, "series", "tmdb:tv:100", { imdbId: "tt0000100", season: 2, episode: 3 }), "tt0000100:2:3");
  assert.equal(addonStreamRequestId(addon, "movie", "tmdb:movie:1", { imdbId: "tt0000001" }), "tt0000001");
  assert.equal(addonStreamRequestId(addon, "movie", "tmdb:movie:1"), undefined);
});

test("source transport classification accepts HTTPS adaptive media and rejects non-HTTPS elsewhere", () => {
  assert.equal(sourceTransport("https://cdn.example/master.m3u8?token=1"), "hls");
  assert.equal(sourceTransport("https://cdn.example/manifest.mpd"), "dash");
  assert.equal(sourceTransport("https://cdn.example/video.mkv"), "progressive");
});

test("torrent stream metadata validates info hashes, tracker schemes and file hints", () => {
  const hash = "0123456789abcdef0123456789abcdef01234567";
  const parsed = parseTorrentSource({
    infoHash: hash.toUpperCase(),
    sources: ["tracker:https://tracker.example/announce", "tracker:udp://tracker.example:80/announce", "dht:" + hash, "tracker:http://tracker.example/announce", "tracker:javascript:alert(1)"],
    trackers: ["https://backup.example/announce"],
    behaviorHints: { filename: "Example.S02E01.1080p.mkv" },
    fileIdx: 2,
  });
  assert.deepEqual(parsed, { infoHash: hash, trackers: ["https://tracker.example/announce", "udp://tracker.example:80/announce", "http://tracker.example/announce", "https://backup.example/announce"], fileHint: "Example.S02E01.1080p.mkv", fileIdx: 2 });
  assert.equal(parseTorrentSource({ infoHash: "not-a-hash" }), null);
  assert.equal(parseTorrentSource({ infoHash: hash, sources: ["tracker:file:///etc/passwd"], trackers: ["tracker:" + "a".repeat(600)] })?.trackers, undefined);
});

test("native Windows-style IPC uses the normalized manifest and same authorized source transport", async () => {
  const globals = globalThis as unknown as { window?: unknown; isTauri?: boolean };
  const originalWindow = globals.window;
  const originalTauri = globals.isTauri;
  const requested: string[] = [];
  const origin = "https://provider.example/manifest.json";
  const fixture = {
    id: "org.example.fixture", name: "Original Example", version: "1.0.0",
    description: "Synthetic protocol fixture", types: ["movie"], resources: ["stream"],
    idPrefixes: ["test:"], catalogs: [],
  };
  globals.isTauri = true;
  globals.window = { __TAURI_INTERNALS__: {
    invoke: async (command: string, args: { url?: string }) => {
      if (command === "addon_config_get") return "{}";
      assert.equal(command, "addon_fetch");
      requested.push(args.url ?? "");
      if (args.url === origin) return JSON.stringify(fixture);
      if (args.url === "https://provider.example/stream/movie/test%3Aexample.json") {
        return JSON.stringify({ streams: [
          { name: "Authorized synthetic", url: "https://media.example/original-fixture.mp4" },
          { name: "Private destination", url: "https://127.0.0.1/private.mp4" }
        ] });
      }
      throw "400:invalid request";
    },
  } };
  try {
    const candidate = await fetchManifestNative("stremio://provider.example/manifest.json");
    assert.equal(candidate.id, fixture.id);
    const result = await fetchAddonStreams({ origin, manifest: candidate, enabled: true }, "movie", "test:example");
    assert.deepEqual(requested, [origin, "https://provider.example/stream/movie/test%3Aexample.json"]);
    assert.equal(result[0]?.kind, "https");
    assert.equal(result[0]?.url, "https://media.example/original-fixture.mp4");
    assert.equal(result[1]?.kind, "unsupported");
  } finally {
    if (originalWindow === undefined) delete globals.window; else globals.window = originalWindow;
    if (originalTauri === undefined) delete globals.isTauri; else globals.isTauri = originalTauri;
  }
});
