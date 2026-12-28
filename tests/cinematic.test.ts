import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatClock,
  nextIndex,
  progressFraction,
  remainingLabel,
  selectContinueWatching,
  sourceTypeLabel,
  trailerUrls,
} from "../apps/desktop/src/cinematic.ts";
import {
  inactivityDelay,
  initialVisibility,
  reduceVisibility,
  PLAYER_TIMING,
  type VisibilityState,
} from "../apps/desktop/src/playerVisibility.ts";
import { demo } from "../packages/api-client/demo.ts";

test("duration and remaining labels handle unknown and long media", () => {
  assert.equal(formatClock(null), "–");
  assert.equal(formatClock(65), "1:05");
  assert.equal(formatClock(3661), "1:01:01");
  assert.equal(remainingLabel({ position: 30, duration: 90, completed: false }), "1 min left");
  assert.equal(remainingLabel({ position: 300, duration: 300, completed: true }), "Completed");
  assert.equal(remainingLabel({ position: 10, duration: 3700, completed: false }), "1h 1m left");
  assert.equal(progressFraction({ position: 50, duration: 200, completed: false }), 0.25);
  assert.equal(progressFraction({ position: 500, duration: 200, completed: false }), 1);
});

test("trailer URLs only accept validated YouTube keys", () => {
  const ok = trailerUrls({ Name: "Official", Key: "abcDEF12345", Site: "YouTube" });
  assert.match(ok.embed ?? "", /^https:\/\/www\.youtube-nocookie\.com\/embed\/abcDEF12345\?/);
  assert.equal(ok.external, "https://www.youtube.com/watch?v=abcDEF12345");
  assert.deepEqual(trailerUrls({ Name: "Bad", Key: "../evil", Site: "YouTube" }), {});
  assert.deepEqual(trailerUrls({ Name: "Vimeo", Key: "abcDEF12345", Site: "Vimeo" }), {});
  assert.equal(sourceTypeLabel({ kind: "https" }), "HTTPS source");
  assert.equal(nextIndex(3, 4), 0);
  assert.equal(nextIndex(0, 0), 0);
});

test("continue watching isolates guest and profile histories and omits completed items", async () => {
  const { items } = await demo.catalogue("en");
  const guest = selectContinueWatching(
    {
      "demo-2": { name: "Sunward", position: 30, duration: 114, completed: false },
      "demo-4": { name: "Far Light", position: 102, duration: 102, completed: true },
      "local:1": { name: "Private clip", position: 24, duration: 50, completed: false },
      "live:ch-guest": { name: "Live News", position: 42, duration: 50, completed: false },
    },
    undefined,
    items,
  );
  assert.deepEqual(guest.map((entry) => entry.id), ["local:1", "demo-2"]);
  assert.equal(guest[0].local, true);
  const profile = selectContinueWatching(
    { "demo-2": { name: "Sunward", position: 30, duration: 114, completed: false } },
    new Map([
      ["demo-0", { position: 42, duration: 128, completed: false, series: "S1 · E2" }],
      ["demo-1", { position: 48, duration: 48, completed: true }],
      ["live:ch-profile", { position: 45, duration: 50, completed: false }],
    ]),
    items,
  );
  assert.deepEqual(profile.map((entry) => entry.id), ["demo-0"]);
  assert.equal(profile[0].name, "Last Orbit");
  assert.equal(profile[0].local, false);
});

test("player visibility shows controls while playing and hides them after inactivity", () => {
  let state: VisibilityState = reduceVisibility(initialVisibility, { type: "phase", phase: "playing" });
  assert.equal(state.controls, true);
  assert.equal(state.cinematicPause, false);
  assert.equal(inactivityDelay(state), PLAYER_TIMING.playingInactivityMs);
  state = reduceVisibility(state, { type: "inactivity" });
  assert.equal(state.controls, false);
  assert.equal(state.cinematicPause, false);
  assert.equal(state.cursor, false);
  assert.equal(inactivityDelay(state), null);
  state = reduceVisibility(state, { type: "activity" });
  assert.equal(state.controls, true);
  assert.equal(state.cursor, true);
  assert.equal(state.cinematicPause, false);
});

test("pausing keeps controls visible instead of showing a cinematic overlay", () => {
  let state: VisibilityState = reduceVisibility(initialVisibility, { type: "phase", phase: "playing" });
  state = reduceVisibility(state, { type: "inactivity" });
  assert.equal(state.controls, false);
  state = reduceVisibility(state, { type: "phase", phase: "paused" });
  assert.equal(state.controls, true);
  assert.equal(state.cinematicPause, false);
  assert.equal(inactivityDelay(state), PLAYER_TIMING.pausedInactivityMs);
  state = reduceVisibility(state, { type: "inactivity" });
  assert.equal(state.controls, true);
  assert.equal(state.cinematicPause, false);
  assert.equal(state.cursor, true);
  assert.equal(inactivityDelay(state), PLAYER_TIMING.pausedInactivityMs);
});

test("mouse activity while paused keeps controls available without resuming playback", () => {
  let state: VisibilityState = reduceVisibility(initialVisibility, { type: "phase", phase: "paused" });
  state = reduceVisibility(state, { type: "inactivity" });
  assert.equal(state.controls, true);
  assert.equal(state.cinematicPause, false);
  state = reduceVisibility(state, { type: "activity" });
  assert.equal(state.phase, "paused");
  assert.equal(state.controls, true);
  assert.equal(state.cinematicPause, false);
  assert.equal(state.cursor, true);
  assert.equal(inactivityDelay(state), PLAYER_TIMING.pausedInactivityMs);
});

test("menus, seeking and focused controls prevent inactivity hiding", () => {
  let state: VisibilityState = reduceVisibility(initialVisibility, { type: "phase", phase: "paused" });
  for (const blocker of [
    { type: "menu", open: true } as const,
    { type: "seeking", active: true } as const,
    { type: "controlFocus", focused: true } as const,
  ]) {
    const next = reduceVisibility(state, blocker);
    assert.equal(inactivityDelay(next), null);
    const after = reduceVisibility(next, { type: "inactivity" });
    assert.equal(after.controls, true);
    assert.equal(after.cinematicPause, false);
  }
  state = reduceVisibility(state, { type: "menu", open: true });
  state = reduceVisibility(state, { type: "inactivity" });
  assert.equal(state.controls, true);
  state = reduceVisibility(state, { type: "menu", open: false });
  assert.equal(state.menuOpen, false);
  assert.equal(state.controls, true);
});

test("window blur hides playing controls, preserves paused controls and teardown resets state", () => {
  let playing: VisibilityState = reduceVisibility(initialVisibility, { type: "phase", phase: "playing" });
  playing = reduceVisibility(playing, { type: "windowFocus", focused: false });
  assert.equal(playing.controls, false);
  assert.equal(playing.cinematicPause, false);
  assert.equal(inactivityDelay(playing), null);
  let paused: VisibilityState = reduceVisibility(initialVisibility, { type: "phase", phase: "paused" });
  paused = reduceVisibility(paused, { type: "windowFocus", focused: false });
  assert.equal(paused.controls, true);
  assert.equal(paused.cinematicPause, false);
  paused = reduceVisibility(paused, { type: "teardown" });
  assert.deepEqual(paused, initialVisibility);
});
