import assert from "node:assert/strict";
import { createReferenceAddonServer } from "./server.mjs";

const addon = createReferenceAddonServer({ quiet: true });
await new Promise((resolve) => addon.server.listen(0, "127.0.0.1", resolve));
const { port } = addon.server.address();
const base = "http://127.0.0.1:" + port;
try {
  const manifestResponse = await fetch(base + "/manifest.json");
  assert.equal(manifestResponse.status, 200);
  assert.equal(manifestResponse.headers.get("content-type"), "application/json; charset=utf-8");
  const manifest = await manifestResponse.json();
  assert.equal(manifest.id, "org.movirune.reference");
  assert.ok(manifest.resources.includes("catalog") && manifest.resources.includes("meta") && manifest.resources.includes("stream") && manifest.resources.includes("subtitles") && manifest.resources.includes("addon_catalog"));
  assert.ok(manifest.config.some((field) => field.type === "password"));
  const firstPage = await (await fetch(base + "/catalog/movie/open-films.json")).json();
  assert.equal(firstPage.metas.length, 20);
  const secondPage = await (await fetch(base + "/catalog/movie/open-films/skip=20.json")).json();
  assert.equal(secondPage.metas.length, 4);
  assert.equal(secondPage.metas[0].id, "tt9001019");
  const searched = await (await fetch(base + "/catalog/movie/open-films/search=big%20buck.json")).json();
  assert.equal(searched.metas[0].name, "Big Buck Bunny");
  const meta = await (await fetch(base + "/meta/series/tt9000002.json")).json();
  assert.equal(meta.meta.videos.length, 2);
  const streams = await (await fetch(base + "/stream/movie/tt9000001.json?token=test&display_label=Check")).json();
  assert.ok(streams.streams.some((stream) => stream.url.startsWith("https://test-videos.co.uk/")) && streams.streams.some((stream) => stream.url.endsWith(".m3u8")));
  const episode = await (await fetch(base + "/stream/series/tt9000002%3A1%3A2.json")).json();
  assert.ok(episode.streams[0].url.includes("sintel"));
  const subtitles = await (await fetch(base + "/subtitles/movie/tt9000001.json")).json();
  assert.match(subtitles.subtitles[0].url, /\/subs\/movie-tt9000001-en\.srt$/);
  const sub = await fetch(subtitles.subtitles[0].url);
  assert.equal(sub.status, 200);
  assert.match(await sub.text(), /reference subtitle/);
  const links = await (await fetch(base + "/addon_catalog/all/official.json")).json();
  assert.equal(links.addons[0].id, "org.movirune.reference.extra");
  assert.ok(addon.requests.every((entry) => !entry.path.includes("token")), "server logs never record query secrets");
  console.log("Reference add-on protocol checks passed");
} finally {
  await new Promise((resolve) => addon.server.close(resolve));
}
