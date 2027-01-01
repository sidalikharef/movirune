import assert from "node:assert/strict";
import test from "node:test";
import { deriveAmbientPalette, isAmbientImageUrl } from "../apps/desktop/src/ambient.ts";

function image(width: number, height: number, colors: Array<[number, number, number, number]>) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const [r, g, b, a] = colors[i % colors.length]!;
    data.set([r, g, b, a], i * 4);
  }
  return data;
}

test("ambient palette extracts restrained dark colors from artwork pixels", () => {
  const palette = deriveAmbientPalette(image(8, 8, [[220, 80, 40, 255], [40, 110, 210, 255], [90, 20, 160, 255]]), 8, 8);
  assert.ok(palette);
  assert.match(palette.a, /^hsl\(\d+ \d+% (11|12|13|14|15|16|17|18|19|20|21|22|23|24|25|26|27)%\)$/);
  assert.match(palette.b, /^hsl\(\d+ \d+% (11|12|13|14|15|16|17|18|19|20|21|22|23|24|25|26|27)%\)$/);
  assert.notEqual(palette.a, palette.b);
});
test("ambient palette falls back when artwork has no usable color", () => {
  assert.equal(deriveAmbientPalette(image(4, 4, [[0, 0, 0, 255], [128, 128, 128, 255], [255, 255, 255, 255]]), 4, 4), null);
  assert.equal(deriveAmbientPalette(new Uint8ClampedArray(0), 0, 0), null);
});
test("ambient extraction only accepts TMDB artwork paths", () => {
  assert.equal(isAmbientImageUrl("https://image.tmdb.org/t/p/w342/abc_123.jpg"), true);
  assert.equal(isAmbientImageUrl("http://image.tmdb.org/t/p/w342/abc.jpg"), false);
  assert.equal(isAmbientImageUrl("https://example.com/poster.jpg"), false);
  assert.equal(isAmbientImageUrl("https://image.tmdb.org/t/p/w342/../x.jpg"), false);
});
