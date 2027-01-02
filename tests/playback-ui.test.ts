import test from "node:test";
import assert from "node:assert/strict";
import {
  bufferingIndicatorVisible,
  canSeek,
  derivedVisibilityPhase,
  loadingOverlayVisible,
  loadingPhase,
  nativeStateLabel,
  seekIndicatorVisible,
  snapshotBelongsToSession,
  videoReady,
} from "../apps/desktop/src/playbackUi.ts";

test("loading overlay stays until first native video frame", () => {
  const connecting = { state: "connecting", first_frame: false };
  const initializing = { state: "initializing", first_frame: false };
  const playing = { state: "playing", first_frame: true };
  assert.equal(loadingOverlayVisible(connecting, true, false, false), true);
  assert.equal(loadingOverlayVisible(initializing, true, false, false), true);
  assert.equal(loadingOverlayVisible(playing, true, false, false), false);
  assert.equal(videoReady(connecting), false);
  assert.equal(videoReady(initializing), false);
  assert.equal(videoReady(playing), true);
  assert.equal(loadingPhase({ failed: false, hasSnapshot: false, launchStage: "resolving" }), "resolving");
  assert.equal(loadingPhase({ failed: false, hasSnapshot: true, nativeState: "connecting", launchStage: "connecting" }), "connecting");
  assert.equal(loadingPhase({ failed: false, hasSnapshot: true, nativeState: "initializing", launchStage: "connecting" }), "initializing");
  assert.equal(loadingPhase({ failed: false, hasSnapshot: true, nativeState: "ready", launchStage: "connecting" }), "first_frame");
  assert.equal(loadingPhase({ failed: false, hasSnapshot: true, nativeState: "playing", launchStage: "connecting" }), "first_frame");
  assert.equal(loadingPhase({ failed: true, hasSnapshot: true, nativeState: "playing", launchStage: "connecting" }), "failed");
});

test("native playback states map to deterministic labels and visibility", () => {
  assert.equal(nativeStateLabel({ state: "buffering" }), "Buffering");
  assert.equal(nativeStateLabel({ state: "buffering", rebuffering: true }), "Rebuffering");
  assert.equal(nativeStateLabel({ state: "initializing" }), "Initializing video");
  assert.equal(nativeStateLabel({ state: "seeking" }), "Seeking");
  assert.equal(nativeStateLabel({ state: "playing" }), "Playing");
  assert.equal(derivedVisibilityPhase({ state: "playing", first_frame: true }), "playing");
  assert.equal(derivedVisibilityPhase({ state: "paused", first_frame: true, paused: true }), "paused");
  assert.equal(derivedVisibilityPhase({ state: "buffering", first_frame: true }), "loading");
  assert.equal(derivedVisibilityPhase({ state: "initializing", first_frame: false }), "loading");
  assert.equal(bufferingIndicatorVisible({ state: "buffering", buffering: true }), true);
  assert.equal(bufferingIndicatorVisible({ state: "paused", buffering: true, paused: true }), false);
  assert.equal(bufferingIndicatorVisible({ state: "playing", buffering: false }), false);
});

test("seek controls require an explicit seekable timeline", () => {
  assert.equal(canSeek({ duration: 600, seekable: true, state: "playing" }), true);
  assert.equal(canSeek({ duration: 600, seekable: null, state: "playing" }), true);
  assert.equal(canSeek({ duration: 600, seekable: false, state: "playing" }), false);
  assert.equal(canSeek({ duration: null, state: "playing" }), false);
  assert.equal(canSeek({ duration: 0, state: "playing" }), false);
  assert.equal(seekIndicatorVisible({ state: "seeking" }, false), true);
  assert.equal(seekIndicatorVisible({ state: "playing" }, true), true);
  assert.equal(seekIndicatorVisible({ state: "playing" }, false), false);
});

test("stale sessions are ignored and pending sessions wait for confirmation", () => {
  assert.equal(snapshotBelongsToSession(undefined, { session: 1 }), "pending");
  assert.equal(snapshotBelongsToSession(2, { session: 1 }), "stale");
  assert.equal(snapshotBelongsToSession(2, { session: 2 }), "accept");
  assert.equal(snapshotBelongsToSession(0, { session: 99 }), "accept");
  assert.equal(snapshotBelongsToSession(2, {}), "accept");
});
