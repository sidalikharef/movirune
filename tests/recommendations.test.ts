import assert from "node:assert/strict";
import test from "node:test";
import type { MediaRecord } from "@movirune/api-client";
import { buildTaste, explainRecommendation, historySignature, type RecommendationControls } from "../apps/desktop/src/recommendations.ts";

const controls: RecommendationControls = { enabled: true, hidden: [], reasons: {} };
function media(id: string, kind: "movie" | "tv", genres: string[], extra: Partial<MediaRecord> = {}): MediaRecord {
  return { id, Name: id, Type: kind === "tv" ? "series" : "movie", Genres: genres, Language: "ja", Rating: 8, Date: "2024-01-01", ...extra } as unknown as MediaRecord;
}

test("aggregates episodes by series and favors anime-heavy profile", () => {
  const history = Array.from({ length: 12 }, (_, i) => ({ id: `tmdb:tv:100:s1:e${i + 1}`, name: "Black Clover", position: 1200, duration: 1400, completed: true }));
  history.push({ id: "tmdb:movie:9", name: "Movie", position: 3000, duration: 3000, completed: true });
  const taste = buildTaste(history, {
    "tmdb:tv:100": media("tmdb:tv:100", "tv", ["Animation", "Action", "Fantasy"], { Anime: true, Language: "ja" }),
    "tmdb:movie:9": media("tmdb:movie:9", "movie", ["Comedy"], { Anime: false, Language: "en" }),
  });
  assert.equal(taste.profile, "anime");
  assert.ok((taste.genres.get("animation") ?? 0) > 0);
  assert.ok((taste.genres.get("anime") ?? 0) > 0);
  assert.ok(taste.likedIds.has("tmdb:tv:100"));
});

test("ignores accidental short playback", () => {
  const taste = buildTaste([{ id: "tmdb:movie:1", name: "Oops", position: 5, duration: 7000, completed: false }], {});
  assert.equal(taste.profile, "new");
  assert.equal(taste.likedIds.size, 0);
});

test("history signature changes with meaningful watch", () => {
  const a = historySignature([{ id: "tmdb:movie:1", name: "A", position: 5, duration: 7000, completed: false }], controls);
  const b = historySignature([{ id: "tmdb:movie:1", name: "A", position: 500, duration: 1000, completed: false }], controls);
  assert.notEqual(a, b);
});

test("explanation mentions anime preference", () => {
  const taste = buildTaste([{ id: "tmdb:tv:100:s1:e1", name: "BC", position: 1200, duration: 1400, completed: true }], {
    "tmdb:tv:100": media("tmdb:tv:100", "tv", ["Animation", "Action"], { Anime: true }),
  });
  const reason = explainRecommendation(media("tmdb:tv:200", "tv", ["Animation", "Action"], { Anime: true }), taste);
  assert.match(reason, /anime|Because/i);
});

test("hidden ids are excluded from signature impact only through controls", () => {
  const hidden: RecommendationControls = { enabled: true, hidden: ["tmdb:movie:1"], reasons: {} };
  const a = historySignature([], controls);
  const b = historySignature([], hidden);
  assert.notEqual(a, b);
});
