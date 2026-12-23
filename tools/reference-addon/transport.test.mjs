import assert from "node:assert/strict";
import { createReferenceAddonServer } from "./server.mjs";

const storage = new Map();
const secrets = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.has(key) ? storage.get(key) : null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
  key: (index) => Array.from(storage.keys())[index] ?? null,
  get length() { return storage.size; },
};
globalThis.window = globalThis;
globalThis.isTauri = true;
globalThis.__TAURI_INTERNALS__ = {
  invoke: async (command, args) => {
    if (command === "addon_fetch") {
      const response = await fetch(args.url);
      if (!response.ok) throw 460;
      return response.text();
    }
    if (command === "addon_secret_set") { secrets.set(args.scope + "|" + args.key, args.value); return null; }
    if (command === "addon_secret_lookup") {
      const value = secrets.get(args.scope + "|" + args.key);
      if (!value) throw 404;
      return value;
    }
    if (command === "addon_secret_delete") { secrets.delete(args.scope + "|" + args.key); return null; }
    if (command === "addon_config_get") {
      const all = JSON.parse(storage.get("__native_test_addon_config") || "{}");
      return JSON.stringify(all[args.account + "|" + args.origin] || {});
    }
    if (command === "addon_config_set") {
      const all = JSON.parse(storage.get("__native_test_addon_config") || "{}");
      all[args.account + "|" + args.origin] = args.values;
      storage.set("__native_test_addon_config", JSON.stringify(all));
      return null;
    }
    throw 468;
  },
};

const { validateManifest, saveAddonConfig, saveAddonSecret, fetchAddonCatalog, fetchAddonMeta, fetchAddonStreams, fetchAddonSubtitles, fetchAddonCatalogIndex, loadAddonConfig } = await import("../../apps/desktop/src/addonTransport.ts");
const server = createReferenceAddonServer({ quiet: true, publicOrigin: "https://reference.example.test" });
await new Promise((resolve) => server.server.listen(0, "127.0.0.1", resolve));
const { port } = server.server.address();
const origin = "http://127.0.0.1:" + port + "/manifest.json";
try {
  const manifestRaw = await (await fetch(origin)).json();
  const manifest = validateManifest(manifestRaw);
  assert.deepEqual(manifest.unsupportedResources, ["custom_preview"]);
  assert.ok(manifest.resources.includes("addon_catalog"));
  const addon = { origin, manifest, enabled: true };
  await saveAddonConfig("acct-test", origin, { display_label: "Configured" });
  await saveAddonSecret("acct-test", origin, "token", "test-reference-token");
  const first = await fetchAddonCatalog(addon, "movie", manifest.catalogs[0], {}, "acct-test");
  assert.equal(first.metas.length, 20);
  assert.equal(first.hasMore, true);
  assert.equal(first.metas[0].name, "Big Buck Bunny");
  const second = await fetchAddonCatalog(addon, "movie", manifest.catalogs[0], { skip: 20 }, "acct-test");
  assert.equal(second.metas.length, 4);
  assert.equal(second.hasMore, false);
  const search = await fetchAddonCatalog(addon, "movie", manifest.catalogs[0], { search: "Big Buck" }, "acct-test");
  assert.equal(search.metas.length, 1);
  const meta = await fetchAddonMeta(addon, "series", "tt9000002", "acct-test");
  assert.equal(meta.videos.length, 2);
  assert.equal(meta.videos[0].season, 1);
  const movieStreams = await fetchAddonStreams(addon, "movie", "tt9000001", "acct-test");
  const progressive = movieStreams.find((source) => source.transport === "progressive" && source.url?.startsWith("https://test-videos.co.uk/"));
  assert.ok(progressive && progressive.resolution === "360p" && progressive.audioCodec === "AAC" && progressive.audioLanguages?.[0] === "en-US");
  assert.ok(movieStreams.some((source) => source.kind === "https" && source.transport === "hls" && source.url?.endsWith(".m3u8")), "HLS adaptive streams are classified as supported transports");
  assert.ok(movieStreams.some((source) => source.kind === "p2p" && source.transport === "p2p" && source.infoHash === "0123456789abcdef0123456789abcdef01234567"), "BitTorrent streams are classified as opt-in P2P sources");
  assert.ok(movieStreams.some((source) => /configured credential/.test(source.detail ?? "")));
  const episodeStreams = await fetchAddonStreams(addon, "series", "tt9000002:1:2", "acct-test");
  assert.equal(episodeStreams[0].kind, "https");
  assert.match(episodeStreams[0].url ?? "", /sintel/);
  const subtitles = await fetchAddonSubtitles(addon, "movie", "tt9000001", "acct-test");
  assert.equal(subtitles.length, 1);
  assert.match(subtitles[0].url, /\.srt$/);
  const catalogIndex = await fetchAddonCatalogIndex(addon, "all", "official", "acct-test");
  assert.equal(catalogIndex[0].addonId, "org.movirune.reference.extra");
  assert.equal(Object.keys(await loadAddonConfig("acct-test", origin)).length, 1);
  assert.ok(server.requests.every((entry) => !entry.path.includes("token") && !entry.path.includes("Configured")));

  const mock = (await import('node:http')).createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/manifest.json') return res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify({id:'org.test.mock',version:'1.0.0',name:'Mock',resources:['stream','subtitles'],types:['movie'],catalogs:[]}));
    if (u.pathname === '/stream/movie/tt1.json') return res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify({streams:[]}));
    if (u.pathname === '/stream/movie/tt2.json') return res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify({streams:null}));
    if (u.pathname === '/stream/movie/tt3.json') return res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify({streams:[{name:'Bad'}, {url:'https://cdn.example.com/a.mp4', title:'Good', extraField:{nested:true}}, {externalUrl:'https://example.com/watch'}]}));
    if (u.pathname === '/stream/movie/tt4.json') return res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify({streams:{bad:true}}));
    if (u.pathname === '/stream/movie/tt5.json') return res.writeHead(200, {'content-type':'application/json'}).end('not json');
    if (u.pathname === '/subtitles/movie/tt1.json') return res.writeHead(200, {'content-type':'application/json'}).end(JSON.stringify({subtitles:[{id:'s1',lang:'en',url:'https://cdn.example.com/a.srt',extra:1}, null, {id:'bad'}]}));
    res.writeHead(404).end('no');
  });
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
  const mockOrigin = 'http://127.0.0.1:' + mock.address().port + '/manifest.json';
  const mockManifest = validateManifest(await (await fetch(mockOrigin)).json());
  const mockAddon = { origin: mockOrigin, manifest: mockManifest, enabled: true };
  assert.deepEqual(await fetchAddonStreams(mockAddon, 'movie', 'tt1', 'acct-test'), []);
  assert.deepEqual(await fetchAddonStreams(mockAddon, 'movie', 'tt2', 'acct-test'), []);
  const mixed = await fetchAddonStreams(mockAddon, 'movie', 'tt3', 'acct-test');
  assert.ok(mixed.some(s => s.kind === 'https' && s.url === 'https://cdn.example.com/a.mp4'));
  assert.ok(mixed.some(s => s.kind === 'unsupported' && /External link/.test(s.detail || '')));
  assert.ok(!mixed.some(s => s.name === 'Bad' && s.kind === 'info'));
  await assert.rejects(() => fetchAddonStreams(mockAddon, 'movie', 'tt4', 'acct-test'), /Provider stream response is invalid/);
  await assert.rejects(() => fetchAddonStreams(mockAddon, 'movie', 'tt5', 'acct-test'), /did not return valid JSON/);
  const subs = await fetchAddonSubtitles(mockAddon, 'movie', 'tt1', 'acct-test');
  assert.equal(subs.length, 1);
  assert.equal(subs[0].lang, 'en');
  await new Promise((resolve) => mock.close(resolve));
  console.log("Client add-on transport integration checks passed");
} finally {
  await new Promise((resolve) => server.server.close(resolve));
}
