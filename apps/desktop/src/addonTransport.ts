import { invoke, isTauri } from "@tauri-apps/api/core";
import type { ManifestInfo, ProviderConfigField, ResolvedSource } from "@movirune/api-client";

export type LocalAddon = { origin: string; manifest: ManifestInfo; enabled: boolean };
export type AddonConfigValues = Record<string, string | boolean | string[]>;

const keyPattern = /^[A-Za-z0-9._:-]{1,128}$/;
const semver = /^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}(-[a-zA-Z0-9.-]{1,32})?$/;
const allowedPermissions = new Set(["metadata.read", "catalog.read", "stream.read", "subtitles.read"]);
const allowedPlatforms = new Set(["linux", "windows", "macos", "android", "ios", "androidtv", "googletv", "vidaa", "webos", "web", "tvos"]);
const allowedConfigTypes = new Set(["text", "url", "number", "boolean", "select", "multiselect", "secret"]);

export function validPublicManifestUrl(raw: string): boolean {
  if (!raw || raw.length > 300 || /[?#\\\s]/.test(raw)) return false;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || raw.includes("@") || url.port || url.pathname !== "/manifest.json") return false;
    if (url.origin + url.pathname !== raw) return false;
    const host = url.hostname.toLowerCase();
    return Boolean(host) && host.includes(".") && !host.endsWith(".local") && !host.endsWith(".internal") && !/^\d+\.\d+\.\d+\.\d+$/.test(host);
  } catch { return false; }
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
  if (!types.length || types.length > 8 || types.some((item) => item !== "movie" && item !== "series")) throw Error("Manifest types must be movie and/or series.");
  const rawResources = arr("resources");
  if (!rawResources.length || rawResources.length > 16) throw Error("Manifest must declare 1–16 resources.");
  const resources: string[] = [];
  for (const item of rawResources) {
    const resourceName = typeof item === "string" ? item : (item && typeof item === "object" && typeof (item as { name?: unknown }).name === "string" ? (item as { name: string }).name : "");
    if (!["catalog", "meta", "stream", "subtitles"].includes(resourceName)) throw Error("Manifest declares an unsupported resource: " + (resourceName || "unknown"));
    if (!resources.includes(resourceName)) resources.push(resourceName);
  }
  const rawCatalogs = arr("catalogs");
  if (rawCatalogs.length > 32) throw Error("Manifest has too many catalogs.");
  const catalogs: ManifestInfo["catalogs"] = [];
  for (const item of rawCatalogs) {
    const catalog = (item ?? {}) as Record<string, unknown>;
    const catalogId = typeof catalog.id === "string" ? catalog.id : "";
    const catalogType = typeof catalog.type === "string" ? catalog.type : "";
    if (!keyPattern.test(catalogId) || !types.includes(catalogType) || (typeof catalog.name === "string" && catalog.name.length > 120)) throw Error("Manifest contains an invalid catalog declaration.");
    catalogs.push({ id: catalogId, type: catalogType, name: typeof catalog.name === "string" ? catalog.name : "" });
  }
  if (resources.includes("catalog") !== (catalogs.length > 0)) throw Error("Manifest catalog resource and catalog declarations must match.");
  const permissions = arr("permissions") as string[];
  if (permissions.length > 16 || permissions.some((item) => !allowedPermissions.has(item))) throw Error("Manifest requests an unsupported permission.");
  const platforms = arr("platforms") as string[];
  if (platforms.length > 12 || platforms.some((item) => !allowedPlatforms.has(item))) throw Error("Manifest declares an unsupported platform.");
  const configSchema = arr("configSchema") as ProviderConfigField[];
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
    homepage: typeof raw.homepage === "string" ? raw.homepage : undefined,
    types, resources, catalogs, permissions, platforms, configSchema,
    needsConfig: Boolean(hints.configurationRequired),
  };
}

export async function fetchManifestNative(url: string): Promise<ManifestInfo> {
  if (!validPublicManifestUrl(url)) throw Error("Enter a direct HTTPS manifest URL ending in /manifest.json.");
  if (!isTauri()) throw Error("Installing add-ons requires the Movirune desktop application.");
  let body: string;
  try { body = await invoke<string>("addon_fetch", { url }); }
  catch (error) {
    const code = typeof error === "number" ? error : 0;
    if (code === 400 || code === 467) throw Error("Invalid manifest URL. Use a public HTTPS host without credentials, fragments or a custom port.");
    if (code === 460) throw Error("Provider unreachable. DNS failed or the HTTPS connection could not be established.");
    if (code === 461) throw Error("Connection timed out while contacting the provider.");
    if (code === 462) throw Error("The provider's HTTPS certificate could not be verified.");
    if (code === 463) throw Error("The provider returned an invalid response (expected HTTP 200 JSON).");
    if (code === 465) throw Error("The provider response is larger than the allowed 512 KB limit.");
    if (code === 466) throw Error("The provider attempted an unsupported redirect.");
    if (code === 469) throw Error("Manifest not found (HTTP 404). Check the URL path.");
    if (code === 468) throw Error("The native provider client could not be initialized.");
    throw Error("Native add-on command is unavailable on this platform or build.");
  }
  if (body.length > 256 * 1024) throw Error("The manifest is larger than the 256 KB limit.");
  let parsed: unknown;
  try { parsed = JSON.parse(body); } catch { throw Error("The provider did not return valid JSON."); }
  return validateManifest(parsed);
}

function accountConfigKey(account?: string) { return "movirune:addon-config:" + (account || "guest"); }
export function loadAddonConfig(account?: string, origin?: string): AddonConfigValues {
  try {
    const parsed = JSON.parse(localStorage.getItem(accountConfigKey(account)) || "{}") as Record<string, AddonConfigValues>;
    return origin ? (parsed[origin] || {}) : {};
  } catch { return {}; }
}
export function saveAddonConfig(account: string | undefined, origin: string, values: AddonConfigValues) {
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
  const values = loadAddonConfig(account, origin);
  const params = new URLSearchParams();
  for (const field of manifest.configSchema ?? []) {
    const value = field.secret ? await lookupAddonSecret(account, origin, field.key) : values[field.key];
    if (value === undefined || value === null || value === "") continue;
    params.set(field.key, Array.isArray(value) ? value.join(",") : String(value));
  }
  return params;
}

export async function resolveAddonStreams(addons: LocalAddon[], kind: "movie" | "series", id: string, account?: string): Promise<ResolvedSource[]> {
  if (!isTauri()) return [];
  const out: ResolvedSource[] = [];
  for (const addon of addons) {
    if (!addon.enabled || !addon.manifest.resources.includes("stream")) continue;
    try {
      const base = addon.origin.slice(0, -"/manifest.json".length);
      const query = await addonQuery(addon.manifest, account, addon.origin);
      const suffix = query.toString();
      const url = base + "/stream/" + kind + "/" + encodeURIComponent(id) + ".json" + (suffix ? "?" + suffix : "");
      const body = await invoke<string>("addon_fetch", { url });
      const reply = JSON.parse(body) as { streams?: Array<{ name?: string; title?: string; url?: string; description?: string }> };
      if (!reply || !Array.isArray(reply.streams) || reply.streams.length > 50) continue;
      for (const stream of reply.streams) {
        const name = String(stream.name || addon.manifest.name).slice(0, 120);
        const detail = String(stream.title || stream.description || "").replace(/\n/g, " · ").slice(0, 200);
        const rawUrl = String(stream.url || "");
        try {
          const mediaUrl = new URL(rawUrl);
          if (mediaUrl.protocol !== "https:" || mediaUrl.username || mediaUrl.password || mediaUrl.port && mediaUrl.port !== "443") continue;
          const host = mediaUrl.hostname.toLowerCase();
          if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) continue;
          out.push({ provider: addon.manifest.name, name, url: mediaUrl.href, kind: "https", detail });
        } catch { if (detail) out.push({ provider: addon.manifest.name, name, kind: "info", detail }); }
        if (out.length >= 20) return out;
      }
    } catch { /* provider failure is isolated */ }
  }
  return out;
}
