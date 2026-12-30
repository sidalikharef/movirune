import { invoke, isTauri } from "@tauri-apps/api/core";
import type { ManifestCatalog, ManifestInfo, ManifestResourceSpec, ProviderConfigField, ResolvedSource, SourceAudioFlags } from "@movirune/api-client";

export type LocalAddon = { origin: string; manifest: ManifestInfo; enabled: boolean };
export type AddonConfigValues = Record<string, string | boolean | string[]>;
export type AddonVideo = { id: string; title: string; season: number; episode: number; released?: string; thumbnail?: string; overview?: string; runtime?: string };
export type AddonMeta = {
  addonId: string; origin: string; provider: string; id: string; originalId: string; type: "movie" | "series";
  name: string; poster: string; background: string; logo: string; description: string; year: string; releaseInfo: string;
  rating: number | null; genres: string[]; runtime: string; videos: AddonVideo[]; raw: Record<string, unknown>;
};
export type AddonCatalogResult = { metas: AddonMeta[]; hasMore: boolean; addonId: string; origin: string; provider: string; catalogId: string; type: "movie" | "series" };
export type AddonSubtitle = { addonId: string; origin: string; id: string; lang: string; url: string };
export type AddonDiagnostic = { manifest: string; compatibility: string; supported: string[]; unsupported: string[]; configuration: string; catalog: string; metadata: string; streams: string; subtitles: string; addonCatalog: string };
export type AddonCatalogIndex = { addonId: string; name: string; version: string; description: string; transportUrl?: string };

const keyPattern = /^[A-Za-z0-9._:-]{1,128}$/;
const semver = /^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}(-[a-zA-Z0-9.-]{1,32})?$/;
const safeName = /^[a-z0-9._-]{1,32}$/;
const safeExtraName = /^[A-Za-z0-9._-]{1,48}$/;
const allowedPermissions = new Set(["metadata.read", "catalog.read", "stream.read", "subtitles.read"]);
const allowedPlatforms = new Set(["linux", "windows", "macos", "android", "ios", "androidtv", "googletv", "vidaa", "webos", "web", "tvos"]);
const allowedConfigTypes = new Set(["text", "url", "number", "boolean", "select", "multiselect", "secret"]);
const supportedResources = new Set(["catalog", "meta", "stream", "subtitles", "addon_catalog"]);
const supportedTypes = new Set(["movie", "series", "anime"]);

function authorityHasCredentials(url: URL): boolean {
  return url.href.split(/[/?#]/, 3)[2]?.includes("@") === true;
}
function publicHostname(host: string): boolean {
  const value = host.toLowerCase();
  return /^([a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,24}$/.test(value);
}
function safeHomepage(value: string): string | undefined {
  if (!value || value.length > 300 || /[\u0000-\u001f\u007f?#\\]/.test(value)) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || authorityHasCredentials(url) || url.port || !publicHostname(url.hostname) || !value.startsWith("https://" + url.host)) return undefined;
    return value;
  } catch { return undefined; }
}
export function normalizeManifestInput(raw: string): string {
  const value = raw.trim();
  if (!value) return value;
  if (value.toLowerCase().startsWith("stremio://")) {
    const rest = value.slice("stremio://".length).replace(/^\/+/, "");
    // Accept both stremio://host/manifest.json and stremio://https://host/manifest.json forms.
    if (/^https?:\/\//i.test(rest)) return "https://" + rest.replace(/^https?:\/\//i, "");
    return "https://" + rest;
  }
  return value;
}

export function validPublicManifestUrl(raw: string): boolean {
  if (!raw || raw.length > 600 || /[?#\\\s]/.test(raw)) return false;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || raw.includes("@") || url.port || !url.pathname.endsWith("/manifest.json")) return false;
    if (url.origin + url.pathname !== raw) return false;
    const segments = url.pathname.split("/").filter(Boolean);
    if (!segments.length || segments.length > 12 || segments[segments.length - 1] !== "manifest.json" || segments.some((segment) => !/^[A-Za-z0-9._~-]{1,80}$/.test(segment))) return false;
    return publicHostname(url.hostname);
  } catch { return false; }
}

function imageUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 500 || value.startsWith("data:") || /[\s@]/.test(value)) return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || authorityHasCredentials(url) || url.port || url.hash || !publicHostname(url.hostname)) return "";
    return url.href;
  } catch { return ""; }
}

export function validateManifest(value: unknown): ManifestInfo {
  const raw = (value ?? {}) as Record<string, unknown>;
  const str = (key: string) => typeof raw[key] === "string" ? (raw[key] as string).trim() : "";
  const arr = (key: string) => Array.isArray(raw[key]) ? raw[key] as unknown[] : [];
  const id = str("id"), name = str("name"), version = str("version"), description = str("description");
  if (!keyPattern.test(id)) throw Error("Manifest id is missing or invalid.");
  if (!semver.test(version)) throw Error("Manifest version must use semver (for example 1.0.0).");
  if (!name || name.length > 120) throw Error("Manifest name is required and must be under 120 characters.");
  if (description.length > 1500) throw Error("Manifest description is too long.");
  const author = str("author"); if (author.length > 120) throw Error("Manifest author is too long.");
  const rawVersion = typeof raw.manifestVersion === "number" ? raw.manifestVersion : 0;
  if (![0, 1, 2].includes(rawVersion)) throw Error("Only manifest versions 1 and 2 are supported.");
  const types = arr("types").map((item) => typeof item === "string" ? item : "");
  if (!types.length || types.length > 16 || types.some((item) => !safeName.test(item))) throw Error("Manifest types are invalid.");
  if (!types.some((item) => supportedTypes.has(item) || item === "anime")) throw Error("Provider incompatible with Movirune: manifest declares no movie, series, or anime type.");
  const rawResources = arr("resources");
  if (!rawResources.length || rawResources.length > 32) throw Error("Manifest must declare 1–32 resources.");
  const resources: string[] = [];
  const resourceSpecs: ManifestResourceSpec[] = [];
  const unsupportedResources: string[] = [];
  for (const item of rawResources) {
    let resourceName = "";
    let spec: ManifestResourceSpec;
    if (typeof item === "string") { resourceName = item; spec = { name: item }; }
    else if (item && typeof item === "object") {
      const object = item as Record<string, unknown>;
      resourceName = typeof object.name === "string" ? object.name : "";
      const specTypes = Array.isArray(object.types) ? object.types.filter((entry): entry is string => typeof entry === "string") : [];
      const specPrefixes = Array.isArray(object.idPrefixes) ? object.idPrefixes.filter((entry): entry is string => typeof entry === "string") : [];
      if (specTypes.length > 8 || specPrefixes.length > 16 || specTypes.some((entry) => !safeName.test(entry)) || specPrefixes.some((entry) => !keyPattern.test(entry) || entry.length > 32)) throw Error("Manifest contains an invalid resource declaration.");
      spec = { name: resourceName, ...(specTypes.length ? { types: specTypes } : {}), ...(specPrefixes.length ? { idPrefixes: specPrefixes } : {}) };
    } else spec = { name: "" };
    if (!safeName.test(resourceName)) throw Error("Manifest declares an invalid resource name.");
    if (!resources.includes(resourceName)) resources.push(resourceName);
    if (!supportedResources.has(resourceName) && !unsupportedResources.includes(resourceName)) unsupportedResources.push(resourceName);
    resourceSpecs.push(spec);
  }
  const idPrefixes = arr("idPrefixes").map((item) => typeof item === "string" ? item : "");
  if (idPrefixes.length > 16 || idPrefixes.some((item) => !keyPattern.test(item) || item.length > 32)) throw Error("Manifest idPrefixes are invalid.");
  const rawCatalogs = arr("catalogs");
  if (rawCatalogs.length > 32) throw Error("Manifest has too many catalogs.");
  const normalizeCatalogs = (items: unknown[], allowAll = false): ManifestCatalog[] => items.map((item) => {
    const catalog = (item ?? {}) as Record<string, unknown>;
    const catalogId = typeof catalog.id === "string" ? catalog.id : "";
    const catalogType = typeof catalog.type === "string" ? catalog.type : "";
    if (!keyPattern.test(catalogId) || (!types.includes(catalogType) && !(allowAll && /^[A-Za-z0-9._-]{1,32}$/.test(catalogType))) || (typeof catalog.name === "string" && catalog.name.length > 120)) throw Error("Manifest contains an invalid catalog declaration.");
    const rawExtra = Array.isArray(catalog.extra) ? catalog.extra as unknown[] : [];
    if (rawExtra.length > 16) throw Error("Catalog has too many extra parameters.");
    const extra = rawExtra.map((entry) => {
      const field = (entry ?? {}) as Record<string, unknown>;
      const fieldName = typeof field.name === "string" ? field.name : "";
      const options = Array.isArray(field.options) ? field.options : [];
      if (!safeExtraName.test(fieldName) || options.length > 256 || options.some((option) => typeof option !== "string" || !option.trim() || option.length > 120)) throw Error("Catalog extra parameter is invalid.");
      return { name: fieldName, isRequired: Boolean(field.isRequired), ...(options.length ? { options: options as string[] } : {}) };
    });
    return { id: catalogId, type: catalogType, name: typeof catalog.name === "string" ? catalog.name : "", ...(extra.length ? { extra } : {}) };
  });
  const catalogs = normalizeCatalogs(rawCatalogs);
  if (resources.includes("catalog") !== (catalogs.length > 0)) throw Error("Manifest catalog resource and catalog declarations must match.");
  const addonCatalogs = normalizeCatalogs(arr("addonCatalogs"), true);
  const permissions = arr("permissions") as string[];
  if (permissions.length > 16 || permissions.some((item) => !allowedPermissions.has(item))) throw Error("Manifest requests an unsupported permission.");
  const platforms = arr("platforms") as string[];
  if (platforms.length > 12 || platforms.some((item) => !allowedPlatforms.has(item))) throw Error("Manifest declares an unsupported platform.");
  let configSchema = arr("configSchema") as ProviderConfigField[];
  if (!configSchema.length && Array.isArray(raw.config)) {
    configSchema = (raw.config as unknown[]).map((entry) => {
      const field = (entry ?? {}) as Record<string, unknown>;
      const rawType = typeof field.type === "string" ? field.type.toLowerCase() : "text";
      const type = rawType === "password" ? "secret" : rawType === "string" ? "text" : rawType === "bool" ? "boolean" : rawType === "enum" ? "select" : rawType;
      const options = Array.isArray(field.options) ? field.options.map((option) => typeof option === "string" ? option : option && typeof option === "object" && "value" in option ? String((option as { value: unknown }).value) : "") : [];
      return { key: typeof field.key === "string" ? field.key : "", label: typeof field.title === "string" ? field.title : typeof field.key === "string" ? field.key : "", type: type as ProviderConfigField["type"], description: typeof field.description === "string" ? field.description : "", required: Boolean(field.required), secret: type === "secret", options: options.length ? options : undefined };
    });
  }
  if (configSchema.length > 24) throw Error("Manifest has too many configuration fields.");
  const seenKeys = new Set<string>();
  for (const field of configSchema) {
    if (!field || typeof field !== "object" || !keyPattern.test(field.key) || seenKeys.has(field.key) || typeof field.label !== "string" || !field.label.trim() || field.label.length > 120 || (field.description && field.description.length > 300) || !allowedConfigTypes.has(field.type)) throw Error("Manifest contains an invalid configuration field.");
    seenKeys.add(field.key);
    if ((field.type === "select" || field.type === "multiselect") && (!Array.isArray(field.options) || !field.options.length || field.options.length > 32)) throw Error("Configuration select fields need bounded options.");
    if (field.type !== "select" && field.type !== "multiselect" && Array.isArray(field.options) && field.options.length) throw Error("Configuration field has unexpected options.");
    if (Array.isArray(field.options) && field.options.some((option) => typeof option !== "string" || !option.trim() || option.length > 120)) throw Error("Configuration field has an invalid option.");
  }
  const hints = (raw.behaviorHints ?? {}) as Record<string, unknown>;
  return {
    id, name, description, version, manifestVersion: rawVersion || 1, author,
    homepage: safeHomepage(typeof raw.homepage === "string" ? raw.homepage : ""),
    logo: imageUrl(raw.logo) || undefined,
    background: imageUrl(raw.background) || undefined,
    types, resources, unsupportedResources, resourceSpecs, idPrefixes: idPrefixes.length ? idPrefixes : undefined,
    catalogs, addonCatalogs: addonCatalogs.length ? addonCatalogs : undefined, permissions, platforms, configSchema,
    needsConfig: Boolean(hints.configurationRequired) || configSchema.some((field) => field.required),
  };
}

export function addonPlaybackSummary(manifest: ManifestInfo): { declaresStream: boolean; text: string } {
  if (!addonSupports(manifest, "stream")) {
    return { declaresStream: false, text: "No playback streams declared by this provider." };
  }
  return {
    declaresStream: true,
    text: "Declares playback sources. Native playback supports direct HTTPS progressive media and authorized HLS/DASH adaptive streams after transport validation, plus opt-in BitTorrent P2P playback on Linux; external links and YouTube sources are reported as unsupported.",
  };
}

function nativeError(error: unknown): Error {
  if (typeof error === "string" && error.trim()) {
    const match = /^(\d{3}):(.*)$/.exec(error);
    if (match) {
      const code = Number(match[1]);
      const detail = match[2].trim();
      if (code === 400 || code === 467) return Error("Invalid manifest URL. Use a public HTTPS host without credentials, fragments or a custom port.");
      if (code === 460) return Error(detail || "Provider unreachable. DNS failed or the HTTPS connection could not be established.");
      if (code === 461) return Error(detail || "Connection timed out while contacting the provider.");
      if (code === 462) return Error(detail || "The provider's HTTPS certificate could not be verified.");
      if (code === 463) return Error(detail || "The provider returned an invalid response (expected JSON).");
      if (code === 465) return Error(detail || "The provider response is larger than the allowed 512 KB limit.");
      if (code === 466) return Error(detail || "The provider attempted an unsupported redirect.");
      if (code === 469) return Error(detail || "Provider resource not found (HTTP 404).");
      if (code === 468) return Error(detail || "The native provider client could not be initialized.");
      if (code === 501) return Error("Native add-on command is unavailable on this platform or build.");
      return Error(detail || "Provider request failed.");
    }
    return Error(error.slice(0, 240));
  }
  const code = typeof error === "number" ? error : 0;
  if (code === 400 || code === 467) return Error("Invalid manifest URL. Use a public HTTPS host without credentials, fragments or a custom port.");
  if (code === 460) return Error("Provider unreachable. DNS failed or the HTTPS connection could not be established.");
  if (code === 461) return Error("Connection timed out while contacting the provider.");
  if (code === 462) return Error("The provider's HTTPS certificate could not be verified.");
  if (code === 463) return Error("The provider returned an invalid response (expected HTTP 200 JSON).");
  if (code === 465) return Error("The provider response is larger than the allowed 512 KB limit.");
  if (code === 466) return Error("The provider attempted an unsupported redirect.");
  if (code === 469) return Error("Manifest not found (HTTP 404). Check the URL path.");
  if (code === 468) return Error("The native provider client could not be initialized.");
  return Error("Native add-on command is unavailable on this platform or build.");
}

async function fetchJsonNative(url: string): Promise<unknown> {
  let body: string;
  try { body = await invoke<string>("addon_fetch", { url }); }
  catch (error) { throw nativeError(error); }
  try { return JSON.parse(body); } catch { throw Error(`The provider did not return valid JSON (${body.length} bytes).`); }
}

export async function fetchManifestNative(url: string): Promise<ManifestInfo> {
  const normalized = normalizeManifestInput(url);
  if (!validPublicManifestUrl(normalized)) throw Error("Enter a direct HTTPS manifest URL ending in /manifest.json.");
  if (!isTauri()) throw Error("Installing add-ons requires the Movirune desktop application.");
  let body: string;
  try { body = await invoke<string>("addon_fetch", { url: normalized }); }
  catch (error) { throw nativeError(error); }
  if (body.length > 256 * 1024) throw Error("The manifest is larger than the 256 KB limit.");
  let parsed: unknown;
  try { parsed = JSON.parse(body); } catch { throw Error("The provider did not return valid JSON."); }
  return validateManifest(parsed);
}

function accountConfigKey(account?: string) { return "movirune:addon-config:" + (account || "guest"); }
export async function loadAddonConfig(account?: string, origin?: string): Promise<AddonConfigValues> {
  if (!origin) return {};
  if (isTauri()) {
    try {
      const raw = await invoke<string>("addon_config_get", { account: account || "guest", origin });
      const parsed = JSON.parse(raw || "{}");
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as AddonConfigValues : {};
    } catch (error) {
      if (error !== 501) return {};
    }
  }
  try {
    const parsed = JSON.parse(localStorage.getItem(accountConfigKey(account)) || "{}") as Record<string, AddonConfigValues>;
    return parsed[origin] || {};
  } catch { return {}; }
}
export async function saveAddonConfig(account: string | undefined, origin: string, values: AddonConfigValues) {
  if (isTauri()) {
    try {
      await invoke("addon_config_set", { account: account || "guest", origin, values });
      return;
    } catch (error) {
      if (error !== 501) throw error;
    }
  }
  try {
    const parsed = JSON.parse(localStorage.getItem(accountConfigKey(account)) || "{}") as Record<string, AddonConfigValues>;
    parsed[origin] = values;
    localStorage.setItem(accountConfigKey(account), JSON.stringify(parsed));
  } catch { /* storage full */ }
}

function secretScope(account: string | undefined, origin: string) {
  let host = "provider";
  try { host = new URL(origin).hostname; } catch { /* fallback */ }
  return ((account || "guest").replace(/[^A-Za-z0-9._:-]/g, "") || "guest") + ":" + host.slice(0, 120);
}
export async function saveAddonSecret(account: string | undefined, origin: string, key: string, value: string) {
  await invoke("addon_secret_set", { scope: secretScope(account, origin), key, value });
}
export async function lookupAddonSecret(account: string | undefined, origin: string, key: string): Promise<string> {
  try { return await invoke<string>("addon_secret_lookup", { scope: secretScope(account, origin), key }); }
  catch { return ""; }
}
export async function deleteAddonSecret(account: string | undefined, origin: string, key: string) {
  await invoke("addon_secret_delete", { scope: secretScope(account, origin), key }).catch(() => undefined);
}

export async function validateAddonConfig(manifest: ManifestInfo, account: string | undefined, origin: string, values: AddonConfigValues, secrets: Record<string, string>): Promise<string> {
  for (const field of manifest.configSchema ?? []) {
    if (!field.required) continue;
    if (field.type === "secret") {
      const existing = secrets[field.key] || await lookupAddonSecret(account, origin, field.key);
      if (!existing) return field.label + " is required.";
    } else if (field.type === "boolean") continue;
    else if (field.type === "multiselect") { if (!Array.isArray(values[field.key]) || !(values[field.key] as string[]).length) return field.label + " is required."; }
    else if (!String(values[field.key] ?? "").trim()) return field.label + " is required.";
  }
  return "";
}

async function addonQuery(manifest: ManifestInfo, account: string | undefined, origin: string): Promise<URLSearchParams> {
  const values = await loadAddonConfig(account, origin);
  const params = new URLSearchParams();
  for (const field of manifest.configSchema ?? []) {
    const value = field.secret ? await lookupAddonSecret(account, origin, field.key) : values[field.key];
    if (value === undefined || value === null || value === "") continue;
    params.set(field.key, Array.isArray(value) ? value.join(",") : String(value));
  }
  return params;
}

export function addonSourceId(manifestId: string, mediaType: string, originalId: string) {
  return "addon:" + manifestId.replace(/:/g, "~") + ":" + mediaType + ":" + originalId;
}
export function parseAddonSourceId(id: string): { manifestId: string; type: "movie" | "series"; originalId: string } | undefined {
  if (!id.startsWith("addon:")) return undefined;
  const parts = id.split(":");
  if (parts.length < 4) return undefined;
  const manifestId = parts[1].replace(/~/g, ":");
  const type = parts[2];
  if (type !== "movie" && type !== "series") return undefined;
  return { manifestId, type, originalId: parts.slice(3).join(":") };
}

export function addonSupports(manifest: ManifestInfo, resource: string, type?: string, id?: string): boolean {
  if (!manifest.resources.includes(resource)) return false;
  const specs = (manifest.resourceSpecs ?? []).filter((spec) => spec.name === resource);
  const typeMatches = (allowed?: string[]) => !type || !allowed?.length || allowed.includes(type) || (type === "series" && allowed.includes("anime"));
  if (!specs.length) return !type || supportedTypes.has(type) || (type === "series" && manifest.types.includes("anime"));
  return specs.some((spec) => {
    if (!typeMatches(spec.types)) return false;
    if (id && spec.idPrefixes?.length && !spec.idPrefixes.some((prefix) => id.startsWith(prefix))) return false;
    return true;
  });
}

function addonBase(origin: string) { return origin.slice(0, -"/manifest.json".length); }

async function resourceUrl(addon: LocalAddon, path: string, account?: string) {
  const query = await addonQuery(addon.manifest, account, addon.origin);
  const suffix = query.toString();
  return addonBase(addon.origin) + path + (suffix ? "?" + suffix : "");
}

function normalizeMeta(raw: Record<string, unknown>, addon: LocalAddon, fallbackType: "movie" | "series"): AddonMeta {
  const originalId = typeof raw.id === "string" ? raw.id.slice(0, 200) : "";
  if (!originalId || typeof raw.name !== "string" || !raw.name.trim()) throw Error("Provider returned metadata without an id or name.");
  const type = raw.type === "series" || raw.type === "anime" ? "series" : raw.type === "movie" ? "movie" : fallbackType;
  const year = typeof raw.year === "string" || typeof raw.year === "number" ? String(raw.year) : typeof raw.releaseInfo === "string" ? raw.releaseInfo.split("-")[0] : typeof raw.releaseInfo === "string" ? raw.releaseInfo : "";
  const ratingValue = typeof raw.imdbRating === "string" || typeof raw.imdbRating === "number" ? Number(raw.imdbRating) : typeof raw.rating === "number" ? raw.rating : null;
  const videos = (Array.isArray(raw.videos) ? raw.videos as Array<Record<string, unknown>> : []).slice(0, 500).map((video) => ({
    id: typeof video.id === "string" ? video.id.slice(0, 200) : "",
    title: typeof video.title === "string" ? video.title.slice(0, 300) : typeof video.name === "string" ? video.name.slice(0, 300) : "Episode",
    season: typeof video.season === "number" ? video.season : 0,
    episode: typeof video.episode === "number" ? video.episode : typeof video.number === "number" ? video.number : 0,
    released: typeof video.released === "string" ? video.released.slice(0, 40) : typeof video.firstAired === "string" ? video.firstAired.slice(0, 40) : undefined,
    thumbnail: imageUrl(video.thumbnail) || undefined,
    overview: typeof video.overview === "string" ? video.overview.slice(0, 4000) : typeof video.description === "string" ? video.description.slice(0, 4000) : undefined,
    runtime: typeof video.runtime === "string" ? video.runtime : undefined,
  })).filter((video) => video.id);
  const genres = Array.isArray(raw.genres) ? raw.genres.filter((genre): genre is string => typeof genre === "string").slice(0, 20).map((genre) => genre.slice(0, 80)) : [];
  return {
    addonId: addon.manifest.id, origin: addon.origin, provider: addon.manifest.name,
    id: addonSourceId(addon.manifest.id, type, originalId), originalId, type,
    name: raw.name.trim().slice(0, 300),
    poster: imageUrl(raw.poster), background: imageUrl(raw.background), logo: imageUrl(raw.logo),
    description: typeof raw.description === "string" ? raw.description.slice(0, 6000) : "",
    year: year.slice(0, 20), releaseInfo: typeof raw.releaseInfo === "string" ? raw.releaseInfo.slice(0, 60) : "",
    rating: ratingValue !== null && Number.isFinite(ratingValue) && ratingValue >= 0 && ratingValue <= 10 ? ratingValue : null,
    genres, runtime: typeof raw.runtime === "string" ? raw.runtime.slice(0, 40) : "", videos,
    raw,
  };
}

export async function fetchAddonCatalog(addon: LocalAddon, type: "movie" | "series", catalog: ManifestCatalog, extras: Record<string, string | number> = {}, account?: string): Promise<AddonCatalogResult> {
  if (!isTauri()) throw Error("Provider catalogues require the Movirune desktop application.");
  if (!addonSupports(addon.manifest, "catalog", type)) throw Error("This provider does not support " + type + " catalogues.");
  const parts: string[] = [];
  for (const [key, value] of Object.entries(extras)) {
    if (value === undefined || value === null || value === "") continue;
    if (!safeName.test(key)) continue;
    parts.push(key + "=" + encodeURIComponent(String(value)));
  }
  const extraPath = parts.length ? "/" + parts.join("&") : "";
  const url = await resourceUrl(addon, "/catalog/" + type + "/" + encodeURIComponent(catalog.id) + extraPath + ".json", account);
  const reply = await fetchJsonNative(url) as Record<string, unknown>;
  const rawMetas = Array.isArray(reply.metas) ? reply.metas as unknown[] : null;
  if (!rawMetas || rawMetas.length > 250) throw Error("Provider catalogue response is invalid.");
  const metas: AddonMeta[] = [];
  const seen = new Set<string>();
  for (const entry of rawMetas) {
    try {
      const meta = normalizeMeta((entry ?? {}) as Record<string, unknown>, addon, type);
      if (!seen.has(meta.id)) { seen.add(meta.id); metas.push(meta); }
    } catch { /* skip malformed item, isolate provider errors */ }
  }
  const hasMore = rawMetas.length >= 20;
  return { metas, hasMore, addonId: addon.manifest.id, origin: addon.origin, provider: addon.manifest.name, catalogId: catalog.id, type };
}

export async function fetchAddonMeta(addon: LocalAddon, type: "movie" | "series", id: string, account?: string): Promise<AddonMeta> {
  if (!isTauri()) throw Error("Provider metadata requires the Movirune desktop application.");
  if (!addonSupports(addon.manifest, "meta", type, id)) throw Error("This provider does not support metadata for this kind of item.");
  const url = await resourceUrl(addon, "/meta/" + type + "/" + encodeURIComponent(id) + ".json", account);
  const reply = await fetchJsonNative(url) as Record<string, unknown>;
  if (!reply.meta || typeof reply.meta !== "object") throw Error("Provider metadata response is invalid.");
  return normalizeMeta(reply.meta as Record<string, unknown>, addon, type);
}

const languageNameToCode: Record<string, string> = {
  english: "en", eng: "en", japanese: "ja", jpn: "ja", arabic: "ar", ara: "ar", french: "fr", fra: "fr", fre: "fr",
  spanish: "es", spa: "es", german: "de", deu: "de", ger: "de", italian: "it", ita: "it", portuguese: "pt", por: "pt",
  russian: "ru", rus: "ru", korean: "ko", kor: "ko", chinese: "zh", zho: "zh", chi: "zh", mandarin: "zh", cantonese: "yue",
  hindi: "hi", hin: "hi", turkish: "tr", tur: "tr", dutch: "nl", nld: "nl", dut: "nl", polish: "pl", pol: "pl",
  swedish: "sv", swe: "sv", norwegian: "no", nor: "no", danish: "da", dan: "da", finnish: "fi", fin: "fi",
  thai: "th", tha: "th", vietnamese: "vi", vie: "vi", indonesian: "id", ind: "id", czech: "cs", ces: "cs", cze: "cs",
  greek: "el", ell: "el", gre: "el", hebrew: "he", heb: "he", hungarian: "hu", hun: "hu", romanian: "ro", ron: "ro", rum: "ro",
  ukrainian: "uk", ukr: "uk", persian: "fa", farsi: "fa", fas: "fa", per: "fa", urdu: "ur", urd: "ur",
  bengali: "bn", ben: "bn", tamil: "ta", tam: "ta", telugu: "te", tel: "te", malayalam: "ml", mal: "ml",
  kannada: "kn", kan: "kn", marathi: "mr", mar: "mr", punjabi: "pa", pan: "pa", tagalog: "tl", filipino: "tl", fil: "tl",
  malay: "ms", msa: "ms", may: "ms", norwegian_bokmal: "nb", swahili: "sw", swa: "sw", afrikaans: "af", afr: "af",
};
const languageCodeNames: Record<string, string> = {
  en: "English", ja: "Japanese", ar: "Arabic", fr: "French", es: "Spanish", de: "German", it: "Italian", pt: "Portuguese",
  ru: "Russian", ko: "Korean", zh: "Chinese", yue: "Cantonese", hi: "Hindi", tr: "Turkish", nl: "Dutch", pl: "Polish",
  sv: "Swedish", no: "Norwegian", nb: "Norwegian Bokmål", da: "Danish", fi: "Finnish", th: "Thai", vi: "Vietnamese",
  id: "Indonesian", cs: "Czech", el: "Greek", he: "Hebrew", hu: "Hungarian", ro: "Romanian", uk: "Ukrainian", fa: "Persian",
  ur: "Urdu", bn: "Bengali", ta: "Tamil", te: "Telugu", ml: "Malayalam", kn: "Kannada", mr: "Marathi", pa: "Punjabi",
  tl: "Tagalog", ms: "Malay", sw: "Swahili", af: "Afrikaans",
};
export function canonicalLanguage(raw: string): string {
  const value = raw.trim().replace(/^["']|["']$/g, "");
  if (!value || value.length > 40) return "";
  const locale = /^([A-Za-z]{2,3})[-_]([A-Za-z]{2})$/.exec(value);
  if (locale) return locale[1].toLowerCase() + "-" + locale[2].toUpperCase();
  const lower = value.toLowerCase();
  if (/^[a-z]{2}$/.test(lower)) return lower;
  const mapped = languageNameToCode[lower];
  if (mapped) return mapped;
  if (/^[a-z]{3}$/.test(lower)) return lower;
  return value.slice(0, 40);
}
export function languageDisplayName(raw: string): string {
  if (!raw) return "Unknown";
  const match = /^([A-Za-z]{2,3})(?:-([A-Za-z]{2}))?$/.exec(raw);
  if (!match) return raw;
  const base = match[1].toLowerCase();
  const known = languageCodeNames[base] || (match[2] ? base.toUpperCase() : raw.toUpperCase());
  return match[2] ? known + " (" + match[2].toUpperCase() + ")" : known;
}
export function languageFlag(raw: string): string {
  const match = /^[A-Za-z]{2,3}-([A-Za-z]{2})$/.exec(raw);
  if (!match) return "";
  const region = match[1].toUpperCase();
  if (!/^[A-Z]{2}$/.test(region) || region === "UN") return "";
  return String.fromCodePoint(...[...region].map((character) => 0x1f1e6 + character.charCodeAt(0) - 65));
}
export function languageKey(raw: string): string {
  const canonical = canonicalLanguage(raw);
  const base = canonical.split("-")[0].toLowerCase();
  return languageNameToCode[base] || base;
}
function languageList(value: unknown): string[] {
  const parts: string[] = [];
  const push = (item: string) => {
    const text = item.trim().replace(/^["']|["']$/g, "");
    if (!text || /^(multi|dual|unknown|und|original)$/i.test(text)) return;
    const canonical = canonicalLanguage(text);
    if (canonical) parts.push(canonical);
  };
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 16)) if (typeof item === "string") for (const piece of item.split(/[,;/|]/)) push(piece);
  } else if (typeof value === "string") {
    for (const piece of value.split(/[,;/|]/)) push(piece);
  }
  return Array.from(new Set(parts)).slice(0, 16);
}

export function sourceTransport(rawUrl?: string): "progressive" | "hls" | "dash" {
  if (!rawUrl) return "progressive";
  try {
    const path = new URL(rawUrl).pathname.toLowerCase();
    if (/\.m3u8?$/.test(path)) return "hls";
    if (/\.mpd$/.test(path)) return "dash";
  } catch { /* default */ }
  return "progressive";
}
export type SourceMetadata = Pick<ResolvedSource, "resolution" | "hdr" | "videoCodec" | "audioCodec" | "audioChannels" | "size" | "sizeBytes" | "audioLanguages" | "subtitleLanguages" | "flags">;
function streamField(stream: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) if (stream[key] !== undefined && stream[key] !== null && stream[key] !== "") return stream[key];
  return undefined;
}
function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) { value /= 1024; index += 1; }
  return (value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)) + " " + units[index];
}
export function sourceMetadata(stream: Record<string, unknown>): SourceMetadata {
  const behavior = (stream.behaviorHints ?? {}) as Record<string, unknown>;
  const text = [stream.name, stream.title, stream.description, stream.quality, stream.resolution, behavior.filename, behavior.quality, stream.sourceType]
    .filter((value): value is string => typeof value === "string").join(" ");
  const lower = text.toLowerCase();
  let resolution = "";
  const explicitResolution = streamField(stream, ["resolution", "quality", "videoQuality"]);
  if (typeof explicitResolution === "string" || typeof explicitResolution === "number") {
    const raw = String(explicitResolution).trim();
    if (/^(2160|4k|uhd)$/i.test(raw)) resolution = "4K";
    else if (/^\d{3,4}$/.test(raw)) resolution = Number(raw) >= 2160 ? "4K" : raw + "p";
    else if (/^(4k|uhd|2160p|1440p|1080p|720p|576p|480p|360p)$/i.test(raw)) resolution = /^(4k|uhd|2160p)$/i.test(raw) ? "4K" : raw.toLowerCase();
  }
  if (!resolution) {
    const match = /\b(2160p|4k|uhd|1440p|1080p|720p|576p|480p|360p)\b/i.exec(lower);
    if (match) resolution = /2160p|4k|uhd/i.test(match[1]) ? "4K" : match[1].toLowerCase();
  }
  const hdr: string[] = [];
  const rawHdr = streamField(stream, ["hdr", "hdrFormat", "dynamicRange"]);
  let hdrText = text + " " + (Array.isArray(rawHdr) ? rawHdr.join(" ") : typeof rawHdr === "string" ? rawHdr : "");
  if (/dolby\s*vision|\bdv\b/i.test(hdrText)) hdr.push("Dolby Vision");
  hdrText = hdrText.replace(/dolby\s*vision|\bdv\b/ig, " ");
  if (/hdr10\+/i.test(hdrText)) hdr.push("HDR10+");
  hdrText = hdrText.replace(/hdr10\+/ig, " ");
  if (/hdr10\b/i.test(hdrText)) hdr.push("HDR10");
  hdrText = hdrText.replace(/hdr10\b/ig, " ");
  if (/\bhdr\b/i.test(hdrText)) hdr.push("HDR");
  let videoCodec = "";
  const rawVideoCodec = streamField(stream, ["videoCodec", "video_codec"]);
  if (typeof rawVideoCodec === "string") videoCodec = rawVideoCodec.trim().slice(0, 24);
  if (!videoCodec) {
    if (/hevc|x\.?265|\bh\.?265\b/i.test(text)) videoCodec = "HEVC";
    else if (/\bav1\b/i.test(text)) videoCodec = "AV1";
    else if (/\bvp9\b/i.test(text)) videoCodec = "VP9";
    else if (/\bvp8\b/i.test(text)) videoCodec = "VP8";
    else if (/h\.?264|x\.?264|\bavc\b/i.test(text)) videoCodec = "H.264";
    else if (/mpeg-?2/i.test(text)) videoCodec = "MPEG-2";
  }
  let audioCodec = "";
  const rawAudioCodec = streamField(stream, ["audioCodec", "audio_codec"]);
  if (typeof rawAudioCodec === "string") audioCodec = rawAudioCodec.trim().slice(0, 24);
  if (!audioCodec) {
    if (/dts-hd|xet|dts:x/i.test(text)) audioCodec = "DTS-HD";
    else if (/\bdts\b/i.test(text)) audioCodec = "DTS";
    else if (/e-?ac-?3|eac3|\bdd\+\b/i.test(text)) audioCodec = "E-AC-3";
    else if (/ac-?3\b/i.test(text)) audioCodec = "AC-3";
    else if (/\baac\b/i.test(text)) audioCodec = "AAC";
    else if (/\bopus\b/i.test(text)) audioCodec = "Opus";
    else if (/\bflac\b/i.test(text)) audioCodec = "FLAC";
    else if (/\bmp3\b/i.test(text)) audioCodec = "MP3";
  }
  let audioChannels = "";
  const rawChannels = streamField(stream, ["audioChannels", "audio_channels", "channels"]);
  if (typeof rawChannels === "string" || typeof rawChannels === "number") audioChannels = String(rawChannels).trim().slice(0, 16);
  if (!audioChannels) {
    const channels = /\b(7\.1|5\.1|2\.0|1\.0)\b/.exec(text);
    if (channels) audioChannels = channels[1];
  }
  const rawSize = streamField(stream, ["videoSize", "fileSize", "size"]) ?? behavior.videoSize ?? behavior.fileSize;
  let size = "";
  let sizeBytes: number | undefined;
  if (typeof rawSize === "number" && Number.isFinite(rawSize) && rawSize > 0) sizeBytes = rawSize;
  if (!sizeBytes) {
    const sizeMatch = /\b(\d+(?:\.\d+)?)\s*([KMGT]i?B)\b/i.exec(text);
    if (sizeMatch) {
      const multiplier: Record<string, number> = { B: 1, KB: 1024, KIB: 1024, MB: 1024 ** 2, MIB: 1024 ** 2, GB: 1024 ** 3, GIB: 1024 ** 3, TB: 1024 ** 4, TIB: 1024 ** 4 };
      sizeBytes = Math.round(Number(sizeMatch[1]) * (multiplier[sizeMatch[2].toUpperCase()] || 1));
    }
  }
  if (sizeBytes) size = formatBytes(sizeBytes);
  if (sizeBytes === 0) sizeBytes = undefined;
  const explicitAudio = streamField(stream, ["audioLanguages", "audio_languages", "audioLang", "audioLanguage", "audio"]);
  const explicitSubs = streamField(stream, ["subtitleLanguages", "subtitle_languages", "subs", "subtitles", "subLang", "subtitleLanguage"]);
  let audioLanguages = languageList(explicitAudio);
  let subtitleLanguages = languageList(explicitSubs);
  const audioMatch = /(?:audio|language)\s*[:\-]\s*([^·|;()]+)/i.exec(text);
  if (!audioLanguages.length && audioMatch) audioLanguages = languageList(audioMatch[1]);
  const subMatch = /(?:subtitles?|subs?)\s*[:\-]\s*([^·|;()]+)/i.exec(text);
  if (!subtitleLanguages.length && subMatch) subtitleLanguages = languageList(subMatch[1]);
  const flags = new Set<SourceAudioFlags>();
  if (typeof explicitSubs === "boolean" && explicitSubs) flags.add("subtitles");
  if (/dual[\s-]?audio|dual[\s-]?lang/i.test(text)) flags.add("dual");
  if (/multi[\s-]?audio|multi[\s-]?lang/i.test(text)) flags.add("multi");
  if (/\bdubbed\b|\bdub\b/i.test(text)) flags.add("dub");
  if (/\bsubbed\b|\bsubs?\b/i.test(text)) flags.add("sub");
  if (/original[\s-]?audio/i.test(text)) flags.add("original");
  if (subtitleLanguages.length) flags.add("subtitles");
  return {
    ...(resolution ? { resolution } : {}), ...(hdr.length ? { hdr } : {}), ...(videoCodec ? { videoCodec } : {}),
    ...(audioCodec ? { audioCodec } : {}), ...(audioChannels ? { audioChannels } : {}), ...(size ? { size } : {}),
    ...(sizeBytes ? { sizeBytes } : {}), ...(audioLanguages.length ? { audioLanguages } : {}),
    ...(subtitleLanguages.length ? { subtitleLanguages } : {}), ...(flags.size ? { flags: Array.from(flags) } : {}),
  };
}
export function addonStreamRequestId(addon: LocalAddon, type: "movie" | "series", id: string, options: { imdbId?: string; season?: number; episode?: number } = {}): string | undefined {
  const candidates: string[] = [];
  if (id.startsWith("tt")) candidates.push(id);
  if (options.imdbId) candidates.push(options.imdbId);
  if (id.startsWith("addon:")) candidates.push(id);
  else candidates.push(id.startsWith("tmdb:") ? id : "tmdb:" + type + ":" + id);
  for (const candidate of candidates) {
    const withEpisode = type === "series" && options.season !== undefined && options.episode !== undefined && !candidate.endsWith(`:${options.season}:${options.episode}`) ? candidate + ":" + options.season + ":" + options.episode : candidate;
    if (addonSupports(addon.manifest, "stream", type, withEpisode)) return withEpisode;
  }
  return undefined;
}

function mediaUrlSupported(raw: string): { url?: string; reason?: string } {
  if (!raw) return { reason: "Source has no playback URL." };
  let url: URL;
  try { url = new URL(raw); } catch { return { reason: "Source URL is invalid." }; }
  if (url.protocol !== "https:") return { reason: "Insecure HTTP source blocked; only HTTPS is supported." };
  if (raw.includes("@") || (url.port && url.port !== "443")) return { reason: "Source URL uses unsupported credentials or port." };
  const host = url.hostname.toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return { reason: "Private or local source hosts are blocked." };
  return { url: url.href };
}

export function parseTorrentSource(stream: Record<string, unknown>): { infoHash: string; trackers?: string[]; fileHint?: string; fileIdx?: number } | null {
  const rawHash = typeof stream.infoHash === "string" ? stream.infoHash.trim().toLowerCase() : "";
  if (!/^[a-f0-9]{40}$/.test(rawHash)) return null;
  const behavior = (stream.behaviorHints ?? {}) as Record<string, unknown>;
  const rawSources = [
    ...(Array.isArray(stream.sources) ? stream.sources : []),
    ...(Array.isArray(stream.trackers) ? stream.trackers : []),
  ];
  const trackers = rawSources
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.replace(/^tracker:/i, "").trim())
    .filter((item) => item.length <= 512 && /^(https?|udp):\/\//i.test(item) && !/[\u0000-\u001f]/.test(item))
    .slice(0, 16);
  const fileHint = typeof behavior.filename === "string" ? behavior.filename.slice(0, 120) : undefined;
  const rawIdx = typeof stream.fileIdx === "number" ? stream.fileIdx : typeof stream.file_idx === "number" ? stream.file_idx : undefined;
  const fileIdx = rawIdx !== undefined && Number.isSafeInteger(rawIdx) && rawIdx >= 0 && rawIdx < 4096 ? rawIdx : undefined;
  return { infoHash: rawHash, ...(trackers.length ? { trackers } : {}), ...(fileHint ? { fileHint } : {}), ...(fileIdx !== undefined ? { fileIdx } : {}) };
}

export async function fetchAddonStreams(addon: LocalAddon, type: "movie" | "series", id: string, account?: string): Promise<ResolvedSource[]> {
  if (!isTauri()) return [];
  if (!addonSupports(addon.manifest, "stream", type, id)) return [];
  const url = await resourceUrl(addon, "/stream/" + type + "/" + encodeURIComponent(id) + ".json", account);
  const reply = await fetchJsonNative(url) as Record<string, unknown>;
  if (!reply || typeof reply !== "object" || Array.isArray(reply)) throw Error("Provider stream response is invalid (expected object).");
  if (!("streams" in reply) || reply.streams === undefined || reply.streams === null) return [];
  if (!Array.isArray(reply.streams)) throw Error("Provider stream response is invalid (streams must be an array).");
  const streams = reply.streams.slice(0, 100) as Array<Record<string, unknown>>;
  const out: ResolvedSource[] = [];
  for (const raw of streams) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const stream = raw as Record<string, unknown>;
    const name = String(stream.name || addon.manifest.name).slice(0, 120);
    const detail = String(stream.title || stream.description || "").replace(/\n/g, " · ").slice(0, 260);
    const behavior = (stream.behaviorHints && typeof stream.behaviorHints === "object" && !Array.isArray(stream.behaviorHints)) ? stream.behaviorHints as Record<string, unknown> : {};
    const hints = [typeof behavior.filename === "string" ? behavior.filename.slice(0, 100) : "", behavior.notWebReady === true ? "not marked web-ready" : ""].filter(Boolean).join(" · ");
    const combined = [detail, hints].filter(Boolean).join(" · ");
    const meta = { providerId: addon.manifest.id, metadataSource: "provider" as const, ...sourceMetadata(stream) };
    if (typeof stream.url === "string" && stream.url) {
      const checked = mediaUrlSupported(stream.url);
      if (checked.url) out.push({ provider: addon.manifest.name, name, url: checked.url, kind: "https", detail: combined, transport: sourceTransport(checked.url), ...meta });
      else out.push({ provider: addon.manifest.name, name, kind: "unsupported", detail: [combined, checked.reason].filter(Boolean).join(" · "), ...meta });
    } else if (stream.infoHash) {
      const p2p = parseTorrentSource(stream);
      if (p2p) out.push({ provider: addon.manifest.name, name, kind: "p2p", detail: combined, transport: "p2p", ...p2p, ...meta });
      else out.push({ provider: addon.manifest.name, name, kind: "unsupported", detail: [combined, "P2P/torrent stream has an invalid info hash"].filter(Boolean).join(" · "), ...meta });
    } else if (stream.externalUrl) {
      out.push({ provider: addon.manifest.name, name, kind: "unsupported", detail: [combined, "External link is not a native playback source"].filter(Boolean).join(" · "), ...meta });
    } else if (stream.ytId) {
      out.push({ provider: addon.manifest.name, name, kind: "unsupported", detail: [combined, "YouTube stream sources are not supported"].filter(Boolean).join(" · "), ...meta });
    } else if (combined) {
      out.push({ provider: addon.manifest.name, name, kind: "info", detail: combined, ...meta });
    }
    if (out.length >= 40) break;
  }
  return out;
}

export async function fetchAddonSubtitles(addon: LocalAddon, type: "movie" | "series", id: string, account?: string): Promise<AddonSubtitle[]> {
  if (!isTauri()) return [];
  if (!addonSupports(addon.manifest, "subtitles", type, id)) return [];
  const url = await resourceUrl(addon, "/subtitles/" + type + "/" + encodeURIComponent(id) + ".json", account);
  const reply = await fetchJsonNative(url) as Record<string, unknown>;
  if (!reply || typeof reply !== "object" || Array.isArray(reply)) throw Error("Provider subtitle response is invalid.");
  if (!("subtitles" in reply) || reply.subtitles === undefined || reply.subtitles === null) return [];
  if (!Array.isArray(reply.subtitles)) throw Error("Provider subtitle response is invalid.");
  const out: AddonSubtitle[] = [];
  for (const raw of (reply.subtitles as unknown[]).slice(0, 100)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    const rawUrl = typeof entry.url === "string" ? entry.url : "";
    const checked = mediaUrlSupported(rawUrl);
    if (!checked.url) continue;
    out.push({ addonId: addon.manifest.id, origin: addon.origin, id: String(entry.id || "").slice(0, 120), lang: String(entry.lang || "").slice(0, 24), url: checked.url });
  }
  return out;
}

export async function fetchAddonCatalogIndex(addon: LocalAddon, type: string, id: string, account?: string): Promise<AddonCatalogIndex[]> {
  if (!isTauri()) return [];
  if (!addonSupports(addon.manifest, "addon_catalog")) return [];
  const url = await resourceUrl(addon, "/addon_catalog/" + encodeURIComponent(type) + "/" + encodeURIComponent(id) + ".json", account);
  const reply = await fetchJsonNative(url) as { addons?: unknown[] };
  if (!reply || !Array.isArray(reply.addons) || reply.addons.length > 100) throw Error("Provider addon catalogue response is invalid.");
  const out: AddonCatalogIndex[] = [];
  for (const rawEntry of reply.addons) {
    const entry = (rawEntry ?? {}) as Record<string, unknown>;
    const manifest = entry.manifest && typeof entry.manifest === "object" ? entry.manifest as Record<string, unknown> : entry;
    const entryId = typeof manifest.id === "string" ? manifest.id : typeof entry.id === "string" ? entry.id : "";
    if (!entryId) continue;
    out.push({
      addonId: entryId.slice(0, 128),
      name: String(manifest.name || entry.transportName || entryId).slice(0, 120),
      version: String(manifest.version || "").slice(0, 40),
      description: String(manifest.description || "").slice(0, 400),
      transportUrl: typeof entry.transportUrl === "string" && entry.transportUrl.startsWith("https://") ? entry.transportUrl.slice(0, 500) : undefined,
    });
  }
  return out;
}

export async function resolveAddonStreams(addons: LocalAddon[], kind: "movie" | "series", id: string, account?: string, options: { imdbId?: string; season?: number; episode?: number } = {}): Promise<ResolvedSource[]> {
  if (!isTauri()) return [];
  const out: ResolvedSource[] = [];
  for (const addon of addons) {
    if (!addon.enabled || !addon.manifest.resources.includes("stream")) continue;
    try {
      const requestId = addonStreamRequestId(addon, kind, id, options);
      if (!requestId) continue;
      const sources = await fetchAddonStreams(addon, kind, requestId, account);
      out.push(...sources);
      if (out.length >= 40) return out.slice(0, 40);
    } catch { /* isolate provider failure */ }
  }
  return out;
}

export async function testAddon(addon: LocalAddon, account?: string, values?: AddonConfigValues, secrets: Record<string, string> = {}): Promise<AddonDiagnostic> {
  if (values === undefined) values = await loadAddonConfig(account, addon.origin);
  const result: AddonDiagnostic = {
    manifest: "Not checked", compatibility: addon.manifest.resources.filter((resource) => supportedResources.has(resource)).length ? "Compatible" : "Incompatible",
    supported: addon.manifest.resources.filter((resource) => supportedResources.has(resource)),
    unsupported: addon.manifest.unsupportedResources ?? addon.manifest.resources.filter((resource) => !supportedResources.has(resource)),
    configuration: "Not required", catalog: "Not checked", metadata: "Not checked", streams: "Not checked", subtitles: "Not checked", addonCatalog: "Not checked",
  };
  if (!isTauri()) return { ...result, manifest: "Desktop app required" };
  try {
    const manifest = await fetchManifestNative(addon.origin);
    addon = { ...addon, manifest };
    result.manifest = "Accessible · " + manifest.name + " v" + manifest.version;
    result.compatibility = "Compatible";
    result.supported = manifest.resources.filter((resource) => supportedResources.has(resource));
    result.unsupported = manifest.unsupportedResources ?? manifest.resources.filter((resource) => !supportedResources.has(resource));
  } catch (error) { result.manifest = "Failed: " + (error instanceof Error ? error.message : "unknown error"); result.compatibility = "Manifest unavailable"; }
  if ((addon.manifest.configSchema ?? []).length) {
    const issue = await validateAddonConfig(addon.manifest, account, addon.origin, values, secrets);
    result.configuration = issue ? "Invalid: " + issue : "Valid";
  }
  try {
    const catalog = (addon.manifest.catalogs ?? []).find((entry) => (entry.type === "movie" || entry.type === "series") && addonSupports(addon.manifest, "catalog", entry.type));
    if (catalog && (catalog.type === "movie" || catalog.type === "series")) {
      const page = await fetchAddonCatalog(addon, catalog.type, catalog, {}, account);
      result.catalog = page.metas.length + " item(s)";
      const first = page.metas[0];
      if (first && addonSupports(addon.manifest, "meta", first.type, first.originalId)) {
        try {
          const meta = await fetchAddonMeta(addon, first.type, first.originalId, account);
          result.metadata = "Resolved · " + meta.name.slice(0, 60);
          if (addonSupports(addon.manifest, "stream", meta.type, meta.originalId)) {
            try {
              const streams = await fetchAddonStreams(addon, meta.type, meta.originalId, account);
              result.streams = streams.length ? streams.length + " source(s)" : "No sources returned";
            } catch (error) { result.streams = "Failed: " + (error instanceof Error ? error.message : "unknown error"); }
          } else result.streams = "Unsupported";
          if (addonSupports(addon.manifest, "subtitles", meta.type, meta.originalId)) {
            try {
              const subtitles = await fetchAddonSubtitles(addon, meta.type, meta.originalId, account);
              result.subtitles = subtitles.length ? subtitles.length + " subtitle(s)" : "No subtitles returned";
            } catch (error) { result.subtitles = "Failed: " + (error instanceof Error ? error.message : "unknown error"); }
          } else result.subtitles = "Unsupported";
        } catch (error) { result.metadata = "Failed: " + (error instanceof Error ? error.message : "unknown error"); }
      } else result.metadata = first ? "Unsupported id prefix or type" : "No catalogue item to probe";
    } else result.catalog = "No supported catalogue declared";
  } catch (error) { result.catalog = "Failed: " + (error instanceof Error ? error.message : "unknown error"); }
  const addonCatalog = (addon.manifest.addonCatalogs ?? [])[0];
  if (addonCatalog && addonSupports(addon.manifest, "addon_catalog")) {
    try {
      const entries = await fetchAddonCatalogIndex(addon, addonCatalog.type, addonCatalog.id, account);
      result.addonCatalog = entries.length + " addon(s)";
    } catch (error) { result.addonCatalog = "Failed: " + (error instanceof Error ? error.message : "unknown error"); }
  } else result.addonCatalog = "Unsupported";
  return result;
}


export type AddonTvChannel = {
  id: string;
  name: string;
  url: string;
  tvgId?: string;
  tvgName?: string;
  logo?: string;
  group?: string;
  language?: string;
  country?: string;
  quality?: "HD" | "4K";
};

function publicHttpsMedia(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value || value.length > 4096 || /[\u0000-\u001f\u007f\s]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
    if (!publicHostname(url.hostname)) return null;
    return url.toString();
  } catch { return null; }
}

export async function fetchAddonTvChannels(
  addon: LocalAddon,
  catalog: ManifestCatalog,
  account?: string,
): Promise<{ channels: AddonTvChannel[]; epgUrl?: string }> {
  if (!isTauri()) throw Error("Live TV add-on catalogues require the Movirune desktop application.");
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(catalog.type) || !["tv", "live"].includes(catalog.type)) {
    throw Error("This add-on does not expose a Live TV catalogue.");
  }
  if (!addon.manifest.resources.includes("catalog")) throw Error("This add-on does not declare catalogue support.");
  const catalogUrl = await resourceUrl(addon, "/catalog/" + catalog.type + "/" + encodeURIComponent(catalog.id) + ".json", account);
  const reply = await fetchJsonNative(catalogUrl) as Record<string, unknown>;
  const metas = Array.isArray(reply.metas) ? (reply.metas as unknown[]).slice(0, 120) : [];
  if (!metas.length) throw Error("The add-on returned no Live TV channels.");
  const channels: AddonTvChannel[] = [];
  let epgUrl = publicHttpsMedia(reply.epgUrl) || undefined;
  for (const entry of metas) {
    const meta = (entry ?? {}) as Record<string, unknown>;
    const id = typeof meta.id === "string" ? meta.id.slice(0, 200) : "";
    const name = typeof meta.name === "string" ? meta.name.slice(0, 200).trim() : "";
    if (!id || !name) continue;
    let streamUrl = publicHttpsMedia(meta.url) || undefined;
    if (!streamUrl && addon.manifest.resources.includes("stream")) {
      try {
        const streamUrlResponse = await resourceUrl(addon, "/stream/" + catalog.type + "/" + encodeURIComponent(id) + ".json", account);
        const streamsReply = await fetchJsonNative(streamUrlResponse) as Record<string, unknown>;
        const streams = Array.isArray(streamsReply.streams) ? streamsReply.streams as Array<Record<string, unknown>> : [];
        for (const stream of streams.slice(0, 20)) {
          const candidate = publicHttpsMedia(stream.url);
          if (candidate) { streamUrl = candidate; break; }
        }
      } catch { /* Isolate missing stream for this channel. */ }
    }
    if (!streamUrl) continue;
    if (!epgUrl) {
      const candidate = publicHttpsMedia(meta.epgUrl);
      if (candidate) epgUrl = candidate;
    }
    const rawQuality = typeof meta.quality === "string" ? meta.quality.trim().toLowerCase() : "";
    const quality = ["4k", "uhd", "2160p"].includes(rawQuality) ? "4K" as const : ["hd", "fhd", "1080p", "720p"].includes(rawQuality) ? "HD" as const : undefined;
    const genres = Array.isArray(meta.genres) ? meta.genres.filter((value): value is string => typeof value === "string") : [];
    channels.push({
      id,
      name,
      url: streamUrl,
      tvgId: typeof meta.tvgId === "string" ? meta.tvgId.slice(0, 160) : undefined,
      tvgName: typeof meta.tvgName === "string" ? meta.tvgName.slice(0, 200) : undefined,
      logo: imageUrl(meta.logo) || undefined,
      group: (typeof meta.group === "string" ? meta.group : genres[0])?.slice(0, 120),
      language: typeof meta.language === "string" ? meta.language.slice(0, 80) : undefined,
      country: typeof meta.country === "string" ? meta.country.slice(0, 80) : undefined,
      quality,
    });
  }
  if (!channels.length) throw Error("The add-on returned no playable HTTPS Live TV channels.");
  return { channels, epgUrl };
}
