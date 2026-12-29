/* SPDX-License-Identifier: GPL-3.0-or-later */
import { authorizedMedia, mediaIdentity, providerURL } from "./contracts.ts";

export type StreamQuery = { type: "movie" | "series"; ids: string[] };
export type MobileSource = {
  key: string;
  provider: string;
  name: string;
  detail: string;
  play?: Transport;
  url?: string;
  reason?: string;
};
export function streamQuery(item: string, imdb?: string): StreamQuery | null {
  const media = mediaIdentity(item);
  if (
    !media ||
    (media.kind === "tv" &&
      (media.season === undefined || media.episode === undefined))
  )
    return null;
  const suffix =
    media.kind === "tv" ? ":" + media.season + ":" + media.episode : "";
  const ids = [
    ...(/^tt[0-9]{6,12}$/.test(imdb || "") ? [imdb! + suffix] : []),
    media.parent + suffix,
  ];
  return {
    type: media.kind === "tv" ? "series" : "movie",
    ids: [...new Set(ids)],
  };
}
/** Legacy iOS and Expo Go fallback. The authenticated existing account service resolves only enabled profile
 * providers. The Expo native player does not implement the desktop's hardened
 * redirect/DNS transport. Only an explicit trusted HTTPS media origin can
 * play progressive MP4; other provider results remain clearly desktop-only.
 * The raw target URL is never displayed, persisted or logged. */
export function mobileSources(
  raw: unknown,
  trustedOrigin: string,
  kids: boolean,
): MobileSource[] {
  if (kids || !Array.isArray(raw)) return [];
  const out: MobileSource[] = [];
  const seen = new Set<string>();
  for (const row of raw.slice(0, 20)) {
    if (!row || typeof row !== "object") continue;
    const v = row as Record<string, unknown>;
    const provider = label(v.provider).slice(0, 120) || "Configured provider";
    const name = label(v.name).slice(0, 120) || provider;
    const detail = label(v.detail);
    const u = typeof v.url === "string" ? v.url : "";
    const unique = [provider, name, detail, u].join("\0");
    if (seen.has(unique)) continue;
    seen.add(unique);
    const base = { key: "source-" + out.length, provider, name, detail };
    if (v.kind !== "https" || !u) {
      out.push({ ...base, reason: "This source is not direct HTTPS media." });
      continue;
    }
    try {
      out.push({
        ...base,
        url: authorizedMedia(u, trustedOrigin, true, false),
      });
    } catch {
      out.push({
        ...base,
        reason:
          "This preview accepts only authorized direct HTTPS MP4 on the trusted media host.",
      });
    }
  }
  return out;
}

export function enabledStreamProviderNames(raw: unknown): string[] {
  if (!Array.isArray(raw))
    throw new Error("Invalid profile provider response.");
  const names = new Set<string>();
  for (const item of raw.slice(0, 128)) {
    if (!item || typeof item !== "object") continue;
    const row = item as {
      enabled?: unknown;
      manifest?: { name?: unknown; resources?: unknown };
    };
    if (
      row.enabled !== true ||
      !Array.isArray(row.manifest?.resources) ||
      !row.manifest.resources.includes("stream")
    )
      continue;
    if (typeof row.manifest.name === "string" && row.manifest.name.trim())
      names.add(label(row.manifest.name).slice(0, 120) || "Configured provider");
  }
  return [...names];
}

export type ProviderInfo = {
  name: string;
  desktopConfigRequired: boolean;
  desktopOnlyPlatform: boolean;
};
export function enabledProviderInfo(
  raw: unknown,
  platform: "ios" | "android",
): ProviderInfo[] {
  if (!Array.isArray(raw))
    throw new Error("Invalid profile provider response.");
  const names = new Map<string, ProviderInfo>();
  for (const item of raw.slice(0, 128)) {
    if (!item || typeof item !== "object") continue;
    const row = item as {
      enabled?: unknown;
      manifest?: {
        name?: unknown;
        resources?: unknown;
        needsConfig?: unknown;
        platforms?: unknown;
      };
    };
    const m = row.manifest;
    if (
      row.enabled !== true ||
      !Array.isArray(m?.resources) ||
      !m.resources.includes("stream") ||
      typeof m.name !== "string" ||
      !m.name.trim()
    )
      continue;
    const name = label(m.name).slice(0, 120) || "Configured provider";
    names.set(name, {
      name,
      desktopConfigRequired: m.needsConfig === true,
      desktopOnlyPlatform:
        Array.isArray(m.platforms) &&
        m.platforms.length > 0 &&
        !m.platforms.includes(platform),
    });
  }
  return [...names.values()];
}

export type Transport =
  | { kind: "https"; target: string }
  | { kind: "torrent"; target: string; index: number };
export type Installation = {
  id: string;
  name: string;
  origin: string;
  needsConfig: boolean;
  ids: string[];
  reason?: string;
};
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : [];
const label = (value: unknown) => {
  if (
    typeof value !== "string" ||
    /:\/\/|magnet:|bearer\s|(?:token|api[_-]?key|password|secret)\s*[:=]/i.test(
      value,
    )
  )
    return "";
  return value
    .replace(/[\u0000-\u001f]+/g, " · ")
    .trim()
    .slice(0, 200);
};

export function installations(
  raw: unknown,
  query: StreamQuery,
  kids: boolean,
  platform: "android" | "ios" = "android",
): Installation[] {
  if (kids) return [];
  if (!Array.isArray(raw)) throw Error("Invalid profile provider response.");
  const result: Installation[] = [];
  for (const row of raw.slice(0, 64)) {
    const m = row?.manifest;
    if (
      row?.enabled !== true ||
      !strings(m?.resources).includes("stream") ||
      typeof m.id !== "string" ||
      !/^[\w.:-]{1,128}$/.test(m.id)
    )
      continue;
    const platforms = strings(m.platforms),
      types = strings(m.types);
    const specs = Array.isArray(m.resourceSpecs)
      ? m.resourceSpecs.filter(
          (s: unknown) =>
            s && typeof s === "object" && "name" in s && s.name === "stream",
        )
      : [];
    const ids = query.ids.filter((id) => {
      const accepts = (prefixes: string[]) =>
        !prefixes.length || prefixes.some((prefix) => id.startsWith(prefix));
      return (
        accepts(strings(m.idPrefixes)) &&
        (!specs.length ||
          specs.some((s: { types?: unknown; idPrefixes?: unknown }) => {
            const allowed = strings(s.types);
            return (
              (!allowed.length || allowed.includes(query.type)) &&
              accepts(strings(s.idPrefixes))
            );
          }))
      );
    });
    let reason: string | undefined;
    if (platforms.length && !platforms.includes(platform))
      reason = "This add-on does not declare support for this device.";
    else if (types.length && !types.includes(query.type))
      reason = "This add-on does not serve this title type.";
    else if (!ids.length)
      reason = "No compatible identifier for this movie or episode.";
    try {
      manifest(row.origin);
    } catch {
      reason = "Missing or invalid HTTPS manifest for this installation.";
    }
    result.push({
      id: m.id,
      name: label(m.name) || "Configured provider",
      origin: row.origin,
      ids,
      needsConfig: m.needsConfig === true,
      reason,
    });
  }
  return result;
}

function manifest(raw: string) {
  const parsed = providerURL(raw);
  if (raw.length > 4096 || !parsed.pathname.endsWith("/manifest.json"))
    throw Error("Invalid add-on manifest.");
  return parsed;
}
export function resourceURL(
  addon: Installation,
  override: string | null,
  type: StreamQuery["type"],
  id: string,
) {
  if (addon.reason || !addon.ids.includes(id) || !/^[\w:]+$/.test(id))
    throw Error("Incompatible stream request.");
  const base = manifest(addon.origin),
    url = override ? manifest(override) : base;
  if (url.origin !== base.origin || (!override && addon.needsConfig))
    throw Error("Use this add-on’s configured HTTPS manifest.");
  url.pathname =
    url.pathname.slice(0, -"manifest.json".length) +
    "stream/" +
    type +
    "/" +
    encodeURIComponent(id) +
    ".json";
  return url.href;
}

export function providerSources(
  raw: unknown,
  addon: Installation,
  kids: boolean,
  platform: "android" | "ios" = "android",
): MobileSource[] {
  if (kids || addon.reason) return [];
  if (!Array.isArray(raw)) throw Error("Invalid stream response.");
  const seen = new Set<string>(),
    result: MobileSource[] = [];
  for (const v of raw.slice(0, 100)) {
    if (!v || typeof v !== "object") continue;
    const hints = v.behaviorHints,
      idx = v.fileIdx ?? v.file_idx;
    const info = typeof v.infoHash === "string" ? v.infoHash.toLowerCase() : "";
    const name = label(v.name) || addon.name;
    const detail = [
      label(v.quality),
      label(v.language || v.lang),
      label(v.title || v.description || hints?.filename),
    ]
      .filter(Boolean)
      .join(" · ");
    const row: MobileSource = {
      key: addon.id + "-" + result.length,
      provider: addon.name,
      name,
      detail,
    };
    if (v.drm || v.drmInfo || v.licenseUrl || hints?.drm)
      row.reason = "This stream requires a DRM license.";
    else if (v.headers || hints?.proxyHeaders)
      row.reason = "Custom provider headers are not supported.";
    else if (v.url) {
      try {
        const url = providerURL(v.url);
        if (platform === "ios" && !url.pathname.toLowerCase().endsWith(".mp4"))
          row.reason = "The iOS native preview accepts only authorized progressive HTTPS MP4.";
        else row.play = { kind: "https", target: url.href };
      } catch {
        row.reason =
          "Requires public HTTPS on port 443 without embedded login information.";
      }
    } else if (v.infoHash) {
      if (platform === "ios")
        row.reason = "This iOS preview does not support peer-source playback.";
      else if (!/^[a-f0-9]{40}$/.test(info))
        row.reason = "Invalid BitTorrent v1 info hash.";
      else if (
        idx !== undefined &&
        (!Number.isSafeInteger(idx) || idx < 0 || idx >= 4096)
      )
        row.reason = "Invalid torrent file index.";
      else row.play = { kind: "torrent", target: info, index: idx ?? -1 };
    } else
      row.reason = v.ytId
        ? "YouTube playback is unavailable."
        : v.externalUrl
          ? "External links cannot be opened in this player."
          : "This result includes no media or torrent.";
    const key = JSON.stringify(row.play ?? [name, detail, row.reason]);
    if (!seen.has(key)) {
      seen.add(key);
      result.push(row);
    }
  }
  return result;
}

export function transportLabel(play: Transport) {
  if (play.kind === "torrent")
    return "BitTorrent · public peers · consent required";
  const path = new URL(play.target).pathname.toLowerCase();
  if (/\.m3u8?$/.test(path)) return "HLS · adaptive";
  if (path.endsWith(".mpd")) return "MPEG-DASH · adaptive";
  const ext = /\.(mp4|mkv|webm|m4v)$/.exec(path)?.[1];
  return ext ? "HTTPS · " + ext.toUpperCase() : "HTTPS · verify media on open";
}
