export type AmbientPalette = { a: string; b: string };

const ALLOWED_IMAGE = /^https:\/\/image\.tmdb\.org\/t\/p\/[a-z0-9]+\/[A-Za-z0-9_-]{1,100}\.(jpg|png)$/;
const STORE = "movirune:ambient:v1";
const MAX_CACHE = 96;
const memoryCache = new Map<string, AmbientPalette>();
let loaded = false;

function loadStore() {
  if (loaded || typeof localStorage === "undefined") return;
  loaded = true;
  try {
    const raw = localStorage.getItem(STORE);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, AmbientPalette>;
    if (!parsed || typeof parsed !== "object") return;
    for (const [key, value] of Object.entries(parsed).slice(-MAX_CACHE)) {
      if (ALLOWED_IMAGE.test(key) && value && typeof value.a === "string" && typeof value.b === "string" && memoryCache.size < MAX_CACHE) {
        memoryCache.set(key, value);
      }
    }
  } catch { /* optional cache */ }
}

function saveStore() {
  if (typeof localStorage === "undefined") return;
  try {
    const values: Record<string, AmbientPalette> = {};
    for (const [key, value] of Array.from(memoryCache.entries()).slice(-MAX_CACHE)) values[key] = value;
    localStorage.setItem(STORE, JSON.stringify(values));
  } catch { /* storage unavailable */ }
}

export function isAmbientImageUrl(value: string): boolean {
  return typeof value === "string" && value.length <= 260 && ALLOWED_IMAGE.test(value);
}

function rgbToHsl(r: number, g: number, b: number) {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0));
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h /= 6;
  }
  return { h: h * 360, s, l };
}

function formatAmbient(h: number, s: number, l: number): string {
  const saturation = Math.round(Math.max(0.24, Math.min(0.55, s)) * 100);
  const lightness = Math.round(Math.max(0.11, Math.min(0.27, l)) * 100);
  return `hsl(${Math.round((h + 360) % 360)} ${saturation}% ${lightness}%)`;
}

/** Deterministic restrained palette from sampled RGBA pixels; returns null for unusable art. */
export function deriveAmbientPalette(pixels: Uint8ClampedArray, width: number, height: number): AmbientPalette | null {
  if (!pixels || width <= 0 || height <= 0 || pixels.length < width * height * 4) return null;
  type Bucket = { count: number; r: number; g: number; b: number; sat: number; hue: number };
  const buckets = new Map<number, Bucket>();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      const r = pixels[offset], g = pixels[offset + 1], b = pixels[offset + 2], a = pixels[offset + 3];
      if (a < 180) continue;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (luma < 18 || luma > 238) continue;
      if (max - min < 12) continue;
      const { h, s } = rgbToHsl(r, g, b);
      if (s < 0.12) continue;
      const key = Math.floor(h / 30) % 12;
      const current = buckets.get(key) ?? { count: 0, r: 0, g: 0, b: 0, sat: 0, hue: h };
      current.count++;
      current.r += r; current.g += g; current.b += b;
      current.sat += s;
      buckets.set(key, current);
    }
  }
  if (!buckets.size) return null;
  const ranked = Array.from(buckets.values()).map((bucket) => {
    const r = bucket.r / bucket.count, g = bucket.g / bucket.count, b = bucket.b / bucket.count;
    const hsl = rgbToHsl(r, g, b);
    return { ...hsl, score: bucket.count * (0.55 + hsl.s * 0.65) };
  }).sort((left, right) => right.score - left.score || right.s - left.s || left.h - right.h);
  const primary = ranked[0];
  const secondary = ranked.find((entry) => {
    const distance = Math.abs(entry.h - primary.h);
    return Math.min(distance, 360 - distance) >= 28;
  }) ?? ranked[1] ?? primary;
  return {
    a: formatAmbient(primary.h, primary.s, primary.l * 0.72),
    b: formatAmbient(secondary.h, secondary.s, secondary.l * 0.62),
  };
}

async function decodePixels(url: string, signal?: AbortSignal): Promise<{ data: Uint8ClampedArray; width: number; height: number } | null> {
  const timeout = typeof AbortSignal !== "undefined" && "timeout" in AbortSignal ? (AbortSignal as unknown as { timeout(ms: number): AbortSignal }).timeout(6000) : undefined;
  const combined = signal && timeout && typeof AbortSignal.any === "function" ? AbortSignal.any([signal, timeout]) : signal ?? timeout;
  const response = await fetch(url, { mode: "cors", credentials: "omit", referrerPolicy: "no-referrer", signal: combined });
  if (!response.ok) return null;
  const length = Number(response.headers.get("content-length") ?? 0);
  if (length > 6_000_000) return null;
  const blob = await response.blob();
  if (blob.size > 6_000_000) return null;
  const canvas = document.createElement("canvas");
  canvas.width = 24;
  canvas.height = 24;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  let source: CanvasImageSource | null = null;
  let objectUrl = "";
  try {
    if (typeof createImageBitmap === "function") {
      source = await createImageBitmap(blob);
    } else {
      objectUrl = URL.createObjectURL(blob);
      const image = new Image();
      image.decoding = "async";
      image.crossOrigin = "anonymous";
      image.src = objectUrl;
      await image.decode();
      source = image;
    }
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    return { data: image.data, width: canvas.width, height: canvas.height };
  } catch {
    return null;
  } finally {
    if (typeof ImageBitmap !== "undefined" && source instanceof ImageBitmap) source.close();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

export async function getAmbientPalette(url: string, signal?: AbortSignal): Promise<AmbientPalette | null> {
  if (!isAmbientImageUrl(url)) return null;
  loadStore();
  const cached = memoryCache.get(url);
  if (cached) {
    memoryCache.delete(url);
    memoryCache.set(url, cached);
    return cached;
  }
  try {
    const pixels = await decodePixels(url, signal);
    if (!pixels) return null;
    const palette = deriveAmbientPalette(pixels.data, pixels.width, pixels.height);
    if (!palette) return null;
    memoryCache.delete(url);
    memoryCache.set(url, palette);
    while (memoryCache.size > MAX_CACHE) memoryCache.delete(memoryCache.keys().next().value!);
    saveStore();
    return palette;
  } catch {
    return null;
  }
}

export function applyAmbientPalette(url: string, palette: AmbientPalette) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.style.setProperty("--mv-ambient-a", palette.a);
  root.style.setProperty("--mv-ambient-b", palette.b);
  root.dataset.ambient = url;
}

export function clearAmbientPalette(url?: string) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (url && root.dataset.ambient !== url) return;
  root.style.removeProperty("--mv-ambient-a");
  root.style.removeProperty("--mv-ambient-b");
  delete root.dataset.ambient;
}
