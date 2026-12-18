import { test } from "node:test";
import assert from "node:assert/strict";
import { action, move } from "../packages/tv-navigation/index";
test("legacy remote codes and back", () => {
  assert.equal(action("", 13), "Enter");
  assert.equal(action("", 461), "Back");
  assert.equal(action("Escape", 0), "Back");
});
test("directions stop at edges", () => {
  assert.deepEqual(
    [37, 38, 39, 40].map((code) => move(1, action("", code), 3)),
    [0, 0, 2, 2],
  );
  assert.equal(move(0, "ArrowLeft", 3), 0);
  assert.equal(move(2, "ArrowRight", 3), 2);
});
import { gridMove, restoreFocus, tvSpacing } from "../packages/tv-navigation/index";
test("grid navigation clamps rows and columns", () => {
  assert.equal(gridMove(0, "ArrowRight", 4, 10), 1);
  assert.equal(gridMove(3, "ArrowRight", 4, 10), 4);
  assert.equal(gridMove(1, "ArrowDown", 4, 10), 5);
  assert.equal(gridMove(8, "ArrowDown", 4, 10), 9);
  assert.equal(gridMove(2, "ArrowUp", 4, 10), 0);
  assert.equal(gridMove(0, "ArrowLeft", 4, 10), 0);
  assert.equal(gridMove(5, "ArrowDown", 0, 10), 0);
});
test("focus restoration prefers existing targets and fallback", () => {
  assert.equal(restoreFocus("poster-2", ["poster-1", "poster-2"], "home"), "poster-2");
  assert.equal(restoreFocus("gone", ["poster-1", "watchlist"], "watchlist"), "watchlist");
  assert.equal(restoreFocus("gone", ["poster-1"], "watchlist"), "poster-1");
  assert.equal(restoreFocus("gone", [], "home"), "");
});
test("TV spacing scales with viewport size", () => {
  assert.equal(tvSpacing(1280), 24);
  assert.equal(tvSpacing(1920), 32);
  assert.equal(tvSpacing(720), 16);
});
