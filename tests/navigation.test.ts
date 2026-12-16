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
