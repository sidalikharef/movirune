import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { demo } from "../packages/api-client/demo";
test("offline metadata resolves artwork and shelf IDs without implying playback", async () => {
  const { items, rows } = await demo.catalogue("en");
  assert.equal(new Set(items.map((x) => x.id)).size, items.length);
  for (const row of Object.values(rows))
    for (const id of row) assert.ok(await demo.details(id, "en"));
  for (const item of items) {
    for (const path of [item.poster, item.backdrop])
      assert.ok(existsSync("apps/desktop/public" + path));
    for (const entry of [item, ...item.episodes])
      assert.deepEqual(await demo.sources(entry.id), []);
  }
});
test("search normalizes whitespace and case, offline misses stay empty", async () => {
  assert.equal((await demo.search("  ORBIT ", "en"))[0].title, "Last Orbit");
  assert.deepEqual(await demo.search("no such title", "en"), []);
  assert.equal(await demo.details("unknown", "en"), undefined);
});
