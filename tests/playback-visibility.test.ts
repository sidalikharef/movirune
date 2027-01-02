import test from "node:test";
import assert from "node:assert/strict";
import {
  inactivityDelay,
  initialVisibility,
  PLAYER_TIMING,
  reduceVisibility,
  type VisibilityEvent,
  type VisibilityState,
} from "../apps/desktop/src/playerVisibility.ts";

const apply = (events: VisibilityEvent[], start: VisibilityState = initialVisibility) =>
  events.reduce(reduceVisibility, start);

test("controls hide after inactivity during playback and reveal on activity", () => {
  const playing = apply([{ type: "phase", phase: "playing" }]);
  assert.equal(inactivityDelay(playing), PLAYER_TIMING.playingInactivityMs);
  const hidden = reduceVisibility(playing, { type: "inactivity" });
  assert.equal(hidden.controls, false);
  assert.equal(hidden.cursor, false);
  assert.equal(inactivityDelay(hidden), null);
  const shown = reduceVisibility(hidden, { type: "activity" });
  assert.equal(shown.controls, true);
  assert.equal(shown.cursor, true);
  assert.equal(inactivityDelay(shown), PLAYER_TIMING.playingInactivityMs);
});

test("menus, seeking and keyboard focus keep controls visible", () => {
  const playing = apply([{ type: "phase", phase: "playing" }]);
  for (const blocker of [
    { type: "menu", open: true } as const,
    { type: "seeking", active: true } as const,
    { type: "controlFocus", focused: true } as const,
  ]) {
    const state = reduceVisibility(playing, blocker);
    assert.equal(state.controls, true);
    assert.equal(inactivityDelay(state), null);
    assert.equal(reduceVisibility(state, { type: "inactivity" }).controls, true);
  }
  const menu = apply([{ type: "phase", phase: "playing" }, { type: "menu", open: true }]);
  assert.equal(reduceVisibility(menu, { type: "menu", open: false }).menuOpen, false);
  const seeking = apply([{ type: "phase", phase: "playing" }, { type: "seeking", active: true }]);
  assert.equal(reduceVisibility(seeking, { type: "seeking", active: false }).seeking, false);
  const focused = apply([{ type: "phase", phase: "playing" }, { type: "controlFocus", focused: true }]);
  assert.equal(reduceVisibility(focused, { type: "controlFocus", focused: false }).controls, true);
});

test("paused state and unfocused windows behave safely", () => {
  const paused = apply([{ type: "phase", phase: "paused" }]);
  assert.equal(inactivityDelay(paused), PLAYER_TIMING.pausedInactivityMs);
  assert.equal(reduceVisibility(paused, { type: "inactivity" }).controls, true);
  const unfocused = reduceVisibility(paused, { type: "windowFocus", focused: false });
  assert.equal(unfocused.controls, true);
  assert.equal(inactivityDelay(unfocused), null);
  const playing = apply([{ type: "phase", phase: "playing" }, { type: "windowFocus", focused: false }]);
  assert.equal(playing.controls, false);
  assert.equal(playing.cursor, false);
  assert.equal(playing.windowFocused, false);
  const refocused = reduceVisibility(playing, { type: "windowFocus", focused: true });
  assert.equal(refocused.controls, true);
  assert.equal(refocused.windowFocused, true);
});

test("leaving playback resets controls and ignores stale inactivity", () => {
  const hidden = apply([
    { type: "phase", phase: "playing" },
    { type: "windowFocus", focused: false },
  ]);
  assert.equal(hidden.controls, false);
  const idle = reduceVisibility(hidden, { type: "phase", phase: "idle" });
  assert.equal(idle.controls, true);
  assert.equal(idle.phase, "idle");
  assert.equal(inactivityDelay(idle), null);
  assert.equal(reduceVisibility(idle, { type: "inactivity" }), idle);
  const error = apply([{ type: "phase", phase: "playing" }, { type: "phase", phase: "error" }]);
  assert.equal(error.controls, false);
  assert.equal(error.cursor, false);
  assert.equal(error.menuOpen, false);
  assert.equal(error.seeking, false);
  const reset = reduceVisibility(error, { type: "teardown" });
  assert.deepEqual(reset, initialVisibility);
});

test("loading to playing keeps controls deliberate and menu state resets on phase change", () => {
  const loading = apply([{ type: "phase", phase: "loading" }]);
  assert.equal(loading.controls, true);
  assert.equal(inactivityDelay(loading), null);
  const withMenu = apply([
    { type: "phase", phase: "playing" },
    { type: "menu", open: true },
    { type: "phase", phase: "paused" },
  ]);
  assert.equal(withMenu.menuOpen, true);
  const toLoading = reduceVisibility(withMenu, { type: "phase", phase: "loading" });
  assert.equal(toLoading.controls, true);
  assert.equal(toLoading.menuOpen, false);
  assert.equal(inactivityDelay(toLoading), null);
});
