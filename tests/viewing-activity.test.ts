import test from "node:test";
import assert from "node:assert/strict";
import { ViewingActivityRecorder, activityMediaKind } from "../apps/desktop/src/activity.ts";

test("activity kind distinguishes movies, episodes, series, local and addon items", () => {
  assert.equal(activityMediaKind("tmdb:movie:10"), "movie");
  assert.equal(activityMediaKind("tmdb:tv:10"), "series");
  assert.equal(activityMediaKind("tmdb:tv:10:s1:e2"), "episode");
  assert.equal(activityMediaKind("local:abc"), "local");
  assert.equal(activityMediaKind("addon:org.example:movie:1"), "addon");
});

test("viewing recorder counts only confirmed active wall-clock intervals", () => {
  const recorder = new ViewingActivityRecorder("tmdb:movie:10", 100, "12345678-1234-4234-8234-123456789abc");
  assert.equal(recorder.build(), null, "no activity before confirmed playback");
  recorder.tick(true, 0);
  recorder.tick(true, 5000);
  recorder.tick(false, 9000);
  recorder.tick(true, 20000);
  recorder.tick(true, 26000);
  assert.deepEqual(recorder.build(), {
    sessionKey: "12345678-1234-4234-8234-123456789abc",
    item: "tmdb:movie:10",
    mediaKind: "movie",
    watchedSeconds: 11,
    duration: 100,
    completed: false,
  });
  assert.equal(recorder.build()?.watchedSeconds, 11, "paused and inactive intervals never accrue time");
});

test("viewing recorder caps at media duration and ignores clock jumps", () => {
  const recorder = new ViewingActivityRecorder("tmdb:tv:10:s1:e1", 10, "22345678-1234-4234-8234-123456789abc");
  recorder.tick(true, 0);
  recorder.tick(true, 9000);
  recorder.tick(true, 99000);
  assert.equal(recorder.build()?.watchedSeconds, 9, "long clock jump ignored");
  recorder.tick(true, 103000);
  assert.equal(recorder.build()?.watchedSeconds, 10, "clamped to duration");
  recorder.markCompleted();
  assert.equal(recorder.build()?.completed, true);
  assert.equal(recorder.build()?.mediaKind, "episode");
});
