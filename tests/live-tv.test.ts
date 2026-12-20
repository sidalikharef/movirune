import test from "node:test";
import assert from "node:assert/strict";
import { countryFlag, languageLabel, matchEpgChannel, nowNext, parseM3u, parseXmltv, parseXmltvTime, programmesForChannel } from "../apps/desktop/src/liveTv.ts";

test("parses M3U channels and preserves catchup-free metadata", () => {
  const playlist = `#EXTM3U\n#EXTINF:-1 tvg-id="news.fr" tvg-name="News FR" tvg-logo="https://img.example/news.png" group-title="News" tvg-language="French" tvg-country="FR" tvg-chno="12",News One\nhttps://stream.example/news.m3u8\n#EXTINF:-1,No URL\nnot-a-url\n`;
  const result = parseM3u(playlist, "src1");
  assert.equal(result.channels.length, 1);
  assert.equal(result.skipped, 1);
  const channel = result.channels[0];
  assert.equal(channel.name, "News One");
  assert.equal(channel.tvgId, "news.fr");
  assert.equal(channel.group, "News");
  assert.equal(channel.number, "12");
  assert.equal(channel.language, "French");
  assert.equal(channel.country, "FR");
  assert.ok(channel.id.startsWith("ch-"));
  assert.equal(channel.sourceId, "src1");
});

test("parses XMLTV with timezone and now/next", () => {
  const xml = `<tv><channel id="news.fr"><display-name>News One</display-name></channel><programme start="20261220120000 +0100" stop="20261220130000 +0100" channel="news.fr"><title>Midday &amp; News</title><desc>Headlines</desc><category>News</category></programme></tv>`;
  const epg = parseXmltv(xml);
  assert.equal(epg.channels["news.fr"], "News One");
  assert.equal(epg.programmes.length, 1);
  const program = epg.programmes[0];
  assert.equal(program.title, "Midday & News");
  assert.equal(program.start, Date.UTC(2026, 11, 20, 11, 0, 0));
  assert.equal(program.end, Date.UTC(2026, 11, 20, 12, 0, 0));
  assert.equal(parseXmltvTime("20261220120000 +0100"), Date.UTC(2026, 11, 20, 11));
  const channel = {
    id: "ch-1", sourceId: "src", name: "Anything", url: "https://stream.example/a.m3u8", tvgId: "news.fr",
  };
  const epgId = matchEpgChannel(channel, epg);
  assert.equal(epgId, "news.fr");
  const at = Date.UTC(2026, 11, 20, 11, 30);
  assert.equal(nowNext(epg.programmes, epgId, at).now?.title, "Midday & News");
  assert.equal(programmesForChannel(epg.programmes, epgId, Date.UTC(2026, 11, 20), Date.UTC(2026, 11, 21)).length, 1);
});

test("verified quality badges and country/language presentation are explicit", () => {
  const parsed = parseM3u(`#EXTM3U\n#EXTINF:-1 tvg-quality="hd" tvg-country="FR" tvg-language="fr",HD Channel\nhttps://stream.example/a.m3u8\n#EXTINF:-1 tvg-quality="ultra" tvg-country="US",Unknown Quality\nhttps://stream.example/b.m3u8\n`, "src");
  assert.equal(parsed.channels[0].quality, "HD");
  assert.equal(parsed.channels[1].quality, undefined);
  assert.equal(countryFlag("FR"), "🇫🇷");
  assert.equal(countryFlag("France"), "🇫🇷");
  assert.equal(countryFlag("Unknown"), "");
  assert.equal(languageLabel("fr"), "French");
  assert.equal(languageLabel("French"), "French");
});

test("manual EPG mapping overrides automatic matching", () => {
  const epg = parseXmltv(`<tv><channel id="other"><display-name>Different</display-name></channel></tv>`);
  epg.programmes.push({ channelId: "other", start: 1, end: 2, title: "Mapped" });
  const channel = { id: "ch-1", sourceId: "src", name: "Local", url: "https://stream.example/a.m3u8" };
  assert.equal(matchEpgChannel(channel, epg), null);
  assert.equal(matchEpgChannel(channel, epg, { "ch-1": "other" }), "other");
});
