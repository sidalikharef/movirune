import test from "node:test";
import assert from "node:assert/strict";
import { capabilitiesFor, createConnectBridge, idlePlayback, playbackForServer } from "../apps/desktop/src/connect.ts";

test("connect playback payload is bounded and strips unsafe fields", () => {
  const raw = playbackForServer({
    item: "tmdb:movie:42\u0000", mediaType: "movie", title: "  Le Voyage  ", subtitle: "S1 E2",
    backdrop: "https://image.tmdb.org/t/p/w780/backdrop.jpg", state: "playing",
    position: 500, duration: 100, volume: 1.4, muted: true,
    audioTracks: [{ id: 1, label: " Français ", selected: true }, { id: 1, label: "duplicate" }, { id: 2, label: "bad\u0000label" }],
    subtitleTracks: [{ id: 0, label: "Off" }],
  });
  assert.equal(raw.state, "playing");
  assert.equal(raw.title, "Le Voyage");
  assert.equal(raw.item, "tmdb:movie:42");
  assert.equal(raw.position, 100);
  assert.equal(raw.volume, 1);
  assert.equal(raw.backdrop, "https://image.tmdb.org/t/p/w780/backdrop.jpg");
  assert.deepEqual(raw.audioTracks, [{ id: 1, label: "Français", selected: true }, { id: 2, label: "bad label" }]);
  assert.deepEqual(raw.subtitleTracks, [{ id: 0, label: "Off" }]);
  const unsafe = playbackForServer({
    ...idlePlayback(), state: "hacked" as never, title: "line\nbreak", backdrop: "https://evil.example/x.jpg",
    poster: "http://image.tmdb.org/t/p/w500/poster.jpg", position: Number.NaN, duration: Number.POSITIVE_INFINITY, volume: -2,
    audioTracks: [{ id: 10000, label: "too large" }],
  });
  assert.equal(unsafe.state, "idle");
  assert.equal(unsafe.title, "line break");
  assert.equal(unsafe.backdrop, undefined);
  assert.equal(unsafe.poster, undefined);
  assert.equal(unsafe.position, 0);
  assert.equal(unsafe.duration, 0);
  assert.equal(unsafe.volume, 0);
  assert.equal(unsafe.audioTracks, undefined);
  assert.deepEqual(playbackForServer(null), idlePlayback());
});

test("connect capabilities reflect active playback and profile restrictions", () => {
  const bridge = createConnectBridge();
  const handler = async () => ({ status: "completed" as const });
  assert.deepEqual(capabilitiesFor(bridge, false), {
    play: false, pause: false, resume: false, stop: false, seek: false, volume: false, mute: false,
    nextEpisode: false, previousEpisode: false, audioTracks: false, subtitleTracks: false, handoff: false,
  });
  bridge.handler = handler;
  bridge.snapshot = { ...idlePlayback(), state: "playing", duration: 120, audioTracks: [{ id: 1, label: "English" }] };
  bridge.seekable = true;
  bridge.nextEpisode = true;
  const caps = capabilitiesFor(bridge, false);
  assert.equal(caps.play, true);
  assert.equal(caps.seek, true);
  assert.equal(caps.nextEpisode, true);
  assert.equal(caps.previousEpisode, false);
  assert.equal(caps.audioTracks, true);
  assert.equal(caps.subtitleTracks, false);
  assert.equal(capabilitiesFor(bridge, true).play, false);
  bridge.snapshot = idlePlayback();
  assert.equal(capabilitiesFor(bridge, false).pause, false);
});
