import { test } from "node:test";
import assert from "node:assert/strict";
import { FrameBudgetQueue } from "../apps/desktop/src/frameBudget";

test("artwork reveals are prioritized, capped per display frame and cancelable", () => {
  const frames = new Map<number, () => void>();
  let nextId = 0;
  const queue = new FrameBudgetQueue<string>(3, callback => { frames.set(++nextId, callback); return nextId; }, id => { frames.delete(id); });
  const runFrame = () => { const entry = frames.entries().next().value!; frames.delete(entry[0]); entry[1](); };
  const revealed: string[] = [];
  for (let i = 0; i < 12; i++) queue.add(String(i), i, () => revealed.push(String(i)));
  queue.add("5", 99, () => revealed.push("updated"));
  queue.remove("11");
  assert.equal(frames.size, 1);
  runFrame();
  assert.deepEqual(revealed, ["updated", "10", "9"]);
  assert.equal(frames.size, 1);
  for (const key of ["0", "1", "2", "3", "4", "6", "7", "8"]) queue.remove(key);
  assert.equal(frames.size, 0, "abandoned artwork cancels the scheduled frame");
  queue.add("new", 0, () => revealed.push("new"));
  runFrame();
  assert.deepEqual(revealed, ["updated", "10", "9", "new"]);
  assert.equal(frames.size, 0);
});
