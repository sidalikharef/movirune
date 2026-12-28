import React, { useEffect, useMemo, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { fetchAddonTvChannels, type AddonTvChannel } from "./addonTransport";
import type { LocalAddon } from "./local";
import {
  channelNumberSort,
  countryFlag,
  countryLabel,
  formatClock,
  formatRemaining,
  languageLabel,
  localDayBounds,
  matchEpgChannel,
  nowNext,
  parseM3u,
  parseXmltv,
  programmesForChannel,
  stableId,
  type EpgData,
  type EpgProgramme,
  type LiveChannel,
} from "./liveTv";

type StoredSource = {
  id: string;
  name: string;
  kind: "url" | "file" | "addon";
  enabled: boolean;
  hasEpg: boolean;
  fileName?: string;
  addonId?: string;
  addonName?: string;
  addonCatalogId?: string;
  addonCatalogType?: string;
  addonCatalogName?: string;
  updatedAt?: number;
  channelCount?: number;
  epgCount?: number;
  error?: string;
};
type StoredState = {
  sources: StoredSource[];
  favorites: string[];
  recent: string[];
  maps: Record<string, Record<string, string>>;
};
type LoadedSource = {
  meta: StoredSource;
  channels: LiveChannel[];
  epg: EpgData | null;
  loading: boolean;
  error?: string;
};

const SECRET_SCOPE = "livetv";
const EPG_CACHE_PROGRAMME_LIMIT = 18000;

function readStored(storageKey: string): StoredState {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey) || "");
    if (parsed && Array.isArray(parsed.sources)) {
      return {
        sources: parsed.sources.filter((item: unknown) => item && typeof item === "object" && typeof (item as StoredSource).id === "string"),
        favorites: Array.isArray(parsed.favorites) ? parsed.favorites.filter((id: unknown) => typeof id === "string") : [],
        recent: Array.isArray(parsed.recent) ? parsed.recent.filter((id: unknown) => typeof id === "string").slice(0, 30) : [],
        maps: parsed.maps && typeof parsed.maps === "object" ? parsed.maps : {},
      };
    }
  } catch { /* storage unavailable */ }
  return { sources: [], favorites: [], recent: [], maps: {} };
}

function writeStored(storageKey: string, state: StoredState) {
  try {
    localStorage.setItem(storageKey, JSON.stringify({
      ...state,
      favorites: state.favorites.slice(0, 2000),
      recent: state.recent.slice(0, 30),
    }));
  } catch { /* storage full */ }
}

type EpgCacheEntry = { updatedAt: number; epg: EpgData };
type EpgCache = Record<string, EpgCacheEntry>;

function epgCacheKey(profileKey: string) {
  return "movirune:livetv:epg-cache:v1:" + profileKey;
}

function readEpgCache(profileKey: string): EpgCache {
  try {
    const parsed = JSON.parse(localStorage.getItem(epgCacheKey(profileKey)) || "") as EpgCache;
    if (!parsed || typeof parsed !== "object") return {};
    const result: EpgCache = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!value || typeof value !== "object" || !value.epg || !Array.isArray(value.epg.programmes)) continue;
      result[key] = {
        updatedAt: typeof value.updatedAt === "number" ? value.updatedAt : 0,
        epg: {
          channels: value.epg.channels && typeof value.epg.channels === "object" ? value.epg.channels : {},
          programmes: value.epg.programmes.filter((programme) => programme && typeof programme.channelId === "string" && typeof programme.start === "number" && typeof programme.end === "number" && typeof programme.title === "string").slice(-EPG_CACHE_PROGRAMME_LIMIT),
        },
      };
    }
    return result;
  } catch { return {}; }
}

function writeEpgCache(profileKey: string, cache: EpgCache) {
  const order = Object.entries(cache).sort((left, right) => right[1].updatedAt - left[1].updatedAt);
  let remaining = EPG_CACHE_PROGRAMME_LIMIT;
  const bounded: EpgCache = {};
  for (const [key, value] of order) {
    if (remaining <= 0) break;
    const programmes = value.epg.programmes.slice(-Math.min(remaining, value.epg.programmes.length));
    bounded[key] = { updatedAt: value.updatedAt, epg: { channels: value.epg.channels, programmes } };
    remaining -= programmes.length;
  }
  try {
    localStorage.setItem(epgCacheKey(profileKey), JSON.stringify(bounded));
  } catch {
    try { localStorage.removeItem(epgCacheKey(profileKey)); } catch { /* storage unavailable */ }
  }
}

function safeError(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "Unable to load source.";
  return raw.replace(/https?:\/\/\S+/gi, "source URL").replace(/\/\/[^/@\s]+@/g, "//").slice(0, 240);
}

async function secretSet(key: string, value: string) {
  await invoke("addon_secret_set", { scope: SECRET_SCOPE, key, value });
}

function secretLookup(key: string): Promise<string> {
  return invoke<string>("addon_secret_lookup", { scope: SECRET_SCOPE, key });
}

async function secretDelete(key: string): Promise<void> {
  await invoke("addon_secret_delete", { scope: SECRET_SCOPE, key }).catch(() => undefined);
}

async function fetchNativeText(url: string): Promise<string> {
  return invoke<string>("livetv_fetch", { url });
}

function validHttpsUrl(value: string): string | null {
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch { return null; }
}

export function LiveTvPage({
  onPlay,
  onToast,
  profileKey,
  kidsMode,
  addons = [],
  account,
}: {
  onPlay: (channel: LiveChannel, sourceName: string, channels: LiveChannel[], epg: EpgData | null, epgId: string | null) => void;
  onToast: (message: string) => void;
  profileKey: string;
  kidsMode?: boolean;
  addons?: LocalAddon[];
  account?: string;
}) {
  const storageKey = "movirune:livetv:v1:" + profileKey;
  const [stored, setStored] = useState<StoredState>(() => readStored(storageKey));
  const [loaded, setLoaded] = useState<LoadedSource[]>([]);
  const [view, setView] = useState<"channels" | "guide">("channels");
  const [section, setSection] = useState<"all" | "favorites" | "recent" | "categories" | "countries" | "languages" | "guide">("all");
  const [selectedProgramme, setSelectedProgramme] = useState<{ channel: LiveChannel; source: LoadedSource; programme: EpgProgramme; epgId: string | null } | null>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [groupFilter, setGroupFilter] = useState("all");
  const [languageFilter, setLanguageFilter] = useState("all");
  const [countryFilter, setCountryFilter] = useState("all");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [recentOnly, setRecentOnly] = useState(false);
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [visibleCount, setVisibleCount] = useState(120);
  const [now, setNow] = useState(() => Date.now());
  const [guideDay, setGuideDay] = useState(() => localDayBounds(Date.now()).start);
  const [refreshing, setRefreshing] = useState(false);
  const [sourceName, setSourceName] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [epgUrl, setEpgUrl] = useState("");
  const [sourceBusy, setSourceBusy] = useState(false);
  const [sourceError, setSourceError] = useState("");
  const guideRef = useRef<HTMLDivElement>(null);

  function updateStored(next: StoredState) {
    setStored(next);
    writeStored(storageKey, next);
  }

  async function refreshSource(meta: StoredSource): Promise<LoadedSource> {
    if (meta.kind === "file") {
      const existing = loaded.find((item) => item.meta.id === meta.id);
      return existing ?? { meta, channels: [], epg: null, loading: false };
    }
    const placeholder: LoadedSource = { meta, channels: [], epg: null, loading: true };
    const cache = readEpgCache(profileKey);
    const cached = cache[meta.id];
    try {
      let channels: LiveChannel[] = [];
      let skipped = 0;
      let epgUrl = "";
      if (meta.kind === "addon") {
        const addon = addons.find((item) => item.manifest.id === meta.addonId);
        if (!addon) throw new Error("The add-on providing this Live TV source is no longer installed.");
        const catalog = (addon.manifest.catalogs ?? []).find((item) => item.id === meta.addonCatalogId && item.type === meta.addonCatalogType);
        if (!catalog) throw new Error("The Live TV catalogue is no longer provided by this add-on.");
        const result = await fetchAddonTvChannels(addon, catalog, account);
        channels = result.channels.map((entry: AddonTvChannel) => ({
          id: `ch-${stableId(`${meta.id}|${entry.id}|${entry.url}`)}`,
          sourceId: meta.id,
          name: entry.name,
          url: entry.url,
          tvgId: entry.tvgId,
          tvgName: entry.tvgName,
          logo: entry.logo,
          group: entry.group,
          language: entry.language,
          country: entry.country,
          quality: entry.quality,
          epgId: entry.tvgId,
        }));
        epgUrl = result.epgUrl || "";
        if (epgUrl) await secretSet(`epg:${meta.id}`, epgUrl);
      } else {
        const playlistUrl = await secretLookup(`playlist:${meta.id}`);
        const text = await fetchNativeText(playlistUrl);
        const parsed = parseM3u(text, meta.id);
        channels = parsed.channels;
        skipped = parsed.skipped;
      }
      let epg: EpgData | null = cached && Date.now() - cached.updatedAt < 12 * 60 * 60 * 1000 ? cached.epg : null;
      let epgError = "";
      if (meta.hasEpg || epgUrl) {
        try {
          const xml = await fetchNativeText(await secretLookup(`epg:${meta.id}`));
          const parsed = parseXmltv(xml);
          epg = parsed;
          const nextCache = readEpgCache(profileKey);
          nextCache[meta.id] = { updatedAt: Date.now(), epg: parsed };
          writeEpgCache(profileKey, nextCache);
        } catch (error) {
          epgError = (epg ? "Using cached EPG · " : "") + "EPG refresh failed: " + safeError(error);
        }
      }
      return {
        meta: {
          ...meta,
          hasEpg: Boolean(meta.hasEpg || epgUrl),
          updatedAt: Date.now(),
          channelCount: channels.length,
          epgCount: epg?.programmes.length ?? meta.epgCount,
          error: [skipped ? `${skipped} invalid playlist entries skipped.` : "", epgError].filter(Boolean).join(" ") || undefined,
        },
        channels,
        epg,
        loading: false,
      };
    } catch (error) {
      return { ...placeholder, epg: cached?.epg ?? null, loading: false, error: safeError(error), meta: { ...meta, error: safeError(error) } };
    }
  }

  useEffect(() => {
    let cancelled = false;
    const initial = readStored(storageKey);
    const cache = readEpgCache(profileKey);
    setLoaded(initial.sources.map((meta) => ({
      meta,
      channels: [],
      epg: cache[meta.id]?.epg ?? null,
      loading: meta.kind !== "file",
    })));
    void (async () => {
      for (const meta of initial.sources) {
        if (cancelled) return;
        if (!meta.enabled) continue;
        const result = await refreshSource(meta);
        if (cancelled) return;
        setLoaded((current) => current.map((item) => item.meta.id === meta.id ? result : item));
        setStored((current) => {
          const next = { ...current, sources: current.sources.map((item) => item.id === meta.id ? { ...item, ...result.meta } : item) };
          writeStored(storageKey, next);
          return next;
        });
      }
    })();
    return () => { cancelled = true; };
  }, [storageKey, profileKey]);

  const refreshRef = useRef<() => Promise<void>>(async () => undefined);
  useEffect(() => {
    const timer = window.setInterval(() => void refreshRef.current(), 30 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const activeSources = loaded.filter((item) => item.meta.enabled);
  const allChannels = useMemo(() => {
    const seen = new Set<string>();
    const channels: Array<{ channel: LiveChannel; source: LoadedSource; epgId: string | null }> = [];
    for (const source of activeSources) {
      for (const channel of source.channels) {
        if (seen.has(channel.id)) continue;
        seen.add(channel.id);
        channels.push({
          channel,
          source,
          epgId: source.epg ? matchEpgChannel(channel, source.epg, stored.maps[channel.sourceId] ?? {}) : null,
        });
      }
    }
    return channels;
  }, [loaded, stored.maps]);

  const groups = useMemo(() => uniqueSorted(allChannels.map((item) => item.channel.group)), [allChannels]);
  const languages = useMemo(() => uniqueSorted(allChannels.map((item) => item.channel.language)), [allChannels]);
  const countries = useMemo(() => uniqueSorted(allChannels.map((item) => item.channel.country)), [allChannels]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const recentSet = new Set(stored.recent);
    const favoriteSet = new Set(stored.favorites);
    return allChannels.filter(({ channel, source, epgId }) => {
      if (sourceFilter !== "all" && source.meta.id !== sourceFilter) return false;
      if (groupFilter !== "all" && (channel.group ?? "") !== groupFilter) return false;
      if (languageFilter !== "all" && (channel.language ?? "") !== languageFilter) return false;
      if (countryFilter !== "all" && (channel.country ?? "") !== countryFilter) return false;
      if ((section === "favorites" || favoritesOnly) && !favoriteSet.has(channel.id)) return false;
      if ((section === "recent" || recentOnly) && !recentSet.has(channel.id)) return false;
      if (needle) {
        const sourceEpg = source.epg && epgId ? nowNext(source.epg.programmes, epgId, now) : { now: null, next: null };
        const haystack = [channel.name, channel.group, channel.language, channel.country, channel.number, sourceEpg.now?.title, sourceEpg.next?.title]
          .filter(Boolean).join(" ").toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      return true;
    });
  }, [allChannels, countryFilter, favoritesOnly, groupFilter, languageFilter, now, query, recentOnly, section, sourceFilter, stored.favorites, stored.recent]);

  useEffect(() => setVisibleCount(120), [query, sourceFilter, groupFilter, languageFilter, countryFilter, favoritesOnly, recentOnly, view, section]);

  const sortedFiltered = useMemo(() => [...filtered].sort((left, right) => channelNumberSort(left.channel, right.channel)), [filtered]);

  const liveNow = useMemo(() => {
    const entries: Array<{ channel: LiveChannel; source: LoadedSource; programme: EpgProgramme }> = [];
    for (const { channel, source, epgId } of allChannels) {
      const current = source.epg ? nowNext(source.epg.programmes, epgId, now).now : null;
      if (current) entries.push({ channel, source, programme: current });
    }
    return entries.sort((left, right) => left.programme.start - right.programme.start || left.channel.name.localeCompare(right.channel.name)).slice(0, 24);
  }, [allChannels, now]);

  async function refreshAll() {
    setRefreshing(true);
    const disabledSources = loaded.filter((item) => item.meta.kind === "file" || !item.meta.enabled);
    const next: LoadedSource[] = [];
    for (const meta of stored.sources) {
      if (!meta.enabled) {
        const current = loaded.find((item) => item.meta.id === meta.id);
        if (current) next.push(current);
        continue;
      }
      const result = await refreshSource(meta);
      next.push(result);
      setLoaded((current) => [...current.filter((item) => item.meta.id !== meta.id), result]);
    }
    for (const item of disabledSources) {
      if (!next.some((entry) => entry.meta.id === item.meta.id)) next.push(item);
    }
    setLoaded(next);
    const metaMap = new Map(next.map((item) => [item.meta.id, item.meta]));
    updateStored({ ...stored, sources: stored.sources.map((item) => metaMap.get(item.id) ?? item) });
    setRefreshing(false);
    onToast("Live TV sources refreshed.");
  }

  refreshRef.current = refreshAll;

  async function importAddonSource(addon: LocalAddon, catalog: NonNullable<LocalAddon["manifest"]["catalogs"]>[number]) {
    setSourceError("");
    setSourceBusy(true);
    const id = `src-${stableId((addon.manifest.id || "") + ":" + catalog.type + ":" + catalog.id + ":" + Date.now().toString(36))}`;
    try {
      const result = await fetchAddonTvChannels(addon, catalog, account);
      let epg: EpgData | null = null;
      let epgWarning = "";
      if (result.epgUrl) {
        try {
          const xml = await fetchNativeText(result.epgUrl);
          epg = parseXmltv(xml);
          await secretSet(`epg:${id}`, result.epgUrl);
          const cache = readEpgCache(profileKey);
          cache[id] = { updatedAt: Date.now(), epg };
          writeEpgCache(profileKey, cache);
        } catch (error) { epgWarning = "Channels imported, but EPG failed: " + safeError(error); }
      }
      const channels: LiveChannel[] = result.channels.map((entry) => ({
        id: `ch-${stableId(`${id}|${entry.id}|${entry.url}`)}`,
        sourceId: id,
        name: entry.name,
        url: entry.url,
        tvgId: entry.tvgId,
        tvgName: entry.tvgName,
        logo: entry.logo,
        group: entry.group,
        language: entry.language,
        country: entry.country,
        quality: entry.quality,
        epgId: entry.tvgId,
      }));
      const meta: StoredSource = {
        id, name: addon.manifest.name.slice(0, 80) + " · " + (catalog.name || catalog.id), kind: "addon", enabled: true,
        hasEpg: Boolean(result.epgUrl), updatedAt: Date.now(), channelCount: channels.length,
        epgCount: epg?.programmes.length ?? 0, error: epgWarning || undefined,
        addonId: addon.manifest.id, addonName: addon.manifest.name, addonCatalogId: catalog.id, addonCatalogType: catalog.type, addonCatalogName: catalog.name,
      };
      setLoaded((current) => [...current.filter((item) => item.meta.id !== id), { meta, channels, epg, loading: false, error: epgWarning || undefined }]);
      updateStored({ ...stored, sources: [...stored.sources.filter((item) => item.id !== id), meta] });
      onToast(epgWarning || `Imported ${channels.length} channels from ${addon.manifest.name}.`);
    } catch (error) { setSourceError(safeError(error)); }
    finally { setSourceBusy(false); }
  }

  async function addUrlSource(event: React.FormEvent) {
    event.preventDefault();
    setSourceError("");
    if (!isTauri()) { setSourceError("URL playlist sources require the Movirune desktop app so URLs stay in OS secure storage."); return; }
    const playlist = validHttpsUrl(sourceUrl);
    if (!playlist) { setSourceError("Use a public HTTPS M3U/M3U8 playlist URL. URLs with embedded credentials are allowed but never stored in browser storage."); return; }
    let xmlUrl: string | null = null;
    if (epgUrl.trim()) {
      xmlUrl = validHttpsUrl(epgUrl);
      if (!xmlUrl) { setSourceError("Use a public HTTPS XMLTV URL or leave EPG empty."); return; }
    }
    setSourceBusy(true);
    const id = `src-${stableId(playlist + Date.now().toString(36))}`;
    try {
      const text = await fetchNativeText(playlist);
      const parsed = parseM3u(text, id);
      if (!parsed.channels.length) throw new Error("No playable HTTP(S) channels were found in that playlist.");
      let epg: EpgData | null = null;
      let epgWarning = "";
      if (xmlUrl) {
        try { epg = parseXmltv(await fetchNativeText(xmlUrl)); }
        catch (error) { epgWarning = "Playlist added, but EPG failed: " + safeError(error); }
      }
      await secretSet(`playlist:${id}`, playlist);
      if (xmlUrl) await secretSet(`epg:${id}`, xmlUrl);
      const meta: StoredSource = {
        id, name: sourceName.trim().slice(0, 80) || new URL(playlist).hostname, kind: "url", enabled: true,
        hasEpg: Boolean(xmlUrl), updatedAt: Date.now(), channelCount: parsed.channels.length,
        epgCount: epg?.programmes.length ?? 0, error: epgWarning || undefined,
      };
      const result: LoadedSource = { meta, channels: parsed.channels, epg, loading: false, error: epgWarning || undefined };
      setLoaded((current) => [...current.filter((item) => item.meta.id !== id), result]);
      updateStored({ ...stored, sources: [...stored.sources.filter((item) => item.id !== id), meta] });
      setSourceName(""); setSourceUrl(""); setEpgUrl("");
      onToast(epgWarning || `Added ${meta.name} with ${parsed.channels.length} channels.`);
    } catch (error) {
      if (!isTauri()) setSourceError(safeError(error));
      else setSourceError(safeError(error));
      await secretDelete(`playlist:${id}`);
      await secretDelete(`epg:${id}`);
    } finally { setSourceBusy(false); }
  }

  async function importFile(file: File) {
    setSourceError("");
    setSourceBusy(true);
    const id = `src-${stableId(file.name + file.size + Date.now().toString(36))}`;
    try {
      const text = await file.text();
      const parsed = parseM3u(text, id);
      if (!parsed.channels.length) throw new Error("No playable HTTP(S) channels were found in that file.");
      const meta: StoredSource = {
        id, name: sourceName.trim().slice(0, 80) || file.name.slice(0, 80), kind: "file", enabled: true,
        hasEpg: false, fileName: file.name.slice(0, 160), updatedAt: Date.now(), channelCount: parsed.channels.length,
      };
      setLoaded((current) => [...current.filter((item) => item.meta.id !== id), { meta, channels: parsed.channels, epg: null, loading: false }]);
      updateStored({ ...stored, sources: [...stored.sources.filter((item) => item.id !== id), meta] });
      setSourceName("");
      onToast(`Imported ${parsed.channels.length} channels from ${file.name}. Re-import local files after restarting.`);
    } catch (error) { setSourceError(safeError(error)); }
    finally { setSourceBusy(false); }
  }

  async function removeSource(id: string) {
    if (!window.confirm("Remove this Live TV source? Its saved secure URL and cached EPG will be deleted.")) return;
    await secretDelete(`playlist:${id}`);
    await secretDelete(`epg:${id}`);
    setLoaded((current) => current.filter((item) => item.meta.id !== id));
    const maps = { ...stored.maps }; delete maps[id];
    const cache = readEpgCache(profileKey); delete cache[id]; writeEpgCache(profileKey, cache);
    updateStored({ ...stored, sources: stored.sources.filter((item) => item.id !== id), maps });
    onToast("Live TV source removed.");
  }

  async function toggleEnabled(source: StoredSource) {
    const meta = { ...source, enabled: !source.enabled };
    updateStored({ ...stored, sources: stored.sources.map((item) => item.id === source.id ? meta : item) });
    if (meta.enabled && source.kind !== "file") {
      const result = await refreshSource(meta);
      setLoaded((current) => current.map((item) => item.meta.id === meta.id ? result : item));
    } else {
      setLoaded((current) => current.map((item) => item.meta.id === meta.id ? { ...item, meta } : item));
    }
  }

  function toggleFavorite(id: string) {
    const favorites = stored.favorites.includes(id) ? stored.favorites.filter((item) => item !== id) : [...stored.favorites, id];
    updateStored({ ...stored, favorites });
  }

  function play(channel: LiveChannel, source: LoadedSource, epgId: string | null) {
    const recent = [channel.id, ...stored.recent.filter((id) => id !== channel.id)].slice(0, 150);
    updateStored({ ...stored, recent });
    onPlay(channel, source.meta.name, source.channels, source.epg, epgId);
  }

  function setMapping(channel: LiveChannel, mapTo: string) {
    const sourceMap = { ...(stored.maps[channel.sourceId] ?? {}) };
    if (mapTo) sourceMap[channel.id] = mapTo; else delete sourceMap[channel.id];
    updateStored({ ...stored, maps: { ...stored.maps, [channel.sourceId]: sourceMap } });
  }

  function jumpToNow() {
    setGuideDay(localDayBounds(Date.now()).start);
    window.setTimeout(() => {
      if (!guideRef.current) return;
      guideRef.current.scrollLeft = Math.max(0, (Date.now() - localDayBounds(Date.now()).start) / 60_000 * 4 - 120);
    }, 50);
  }

  const nowBounds = localDayBounds(now);
  const totalChannels = allChannels.length;
  const compatibleAddonCatalogs: Array<{ addon: LocalAddon; catalog: NonNullable<LocalAddon["manifest"]["catalogs"]>[number] }> = [];
  for (const addon of addons) {
    if (!addon.enabled) continue;
    for (const catalog of addon.manifest.catalogs ?? []) {
      if (catalog.type === "tv" || catalog.type === "live") compatibleAddonCatalogs.push({ addon, catalog });
    }
  }
  const unmatchedWithGuide: Array<{ channel: LiveChannel; source: LoadedSource }> = [];
  for (const source of loaded) {
    if (!source.epg) continue;
    for (const channel of source.channels) {
      if (unmatchedWithGuide.length >= 60) break;
      if (matchEpgChannel(channel, source.epg, stored.maps[channel.sourceId] ?? {})) continue;
      unmatchedWithGuide.push({ channel, source });
    }
  }

  if (kidsMode) {
    return (
      <div className="mv-page mv-livetv">
        <div className="mv-empty-compact"><div>
          <h3>Live TV is not available in Kids profile</h3>
          <p>Live TV channels and provider management are excluded for Kids profiles. Ask a parent to exit Kids mode.</p>
        </div></div>
      </div>
    );
  }

  return (
    <div className="mv-page mv-livetv">
      <header className="mv-livetv-head">
        <div>
          <span className="mv-eyebrow">Live TV</span>
          <h1>Channels & guide</h1>
          <p className="mv-muted">IPTV playlists and XMLTV guide data stay on this device. Streams play in the integrated native player.</p>
        </div>
        <div className="mv-actions">
          <button className="mv-btn" onClick={() => setManageOpen((open) => !open)}>{manageOpen ? "Close sources" : "Manage sources"}</button>
          <button className="mv-btn" disabled={refreshing || !stored.sources.some((source) => source.enabled && source.kind === "url")} onClick={() => void refreshAll()}>{refreshing ? "Refreshing…" : "Refresh sources"}</button>
        </div>
      </header>

      <nav className="mv-livetv-nav" aria-label="Live TV navigation">
        {([
          ["all", "All channels"],
          ["favorites", "Favorites"],
          ["recent", "Recently watched"],
          ["categories", "Categories"],
          ["countries", "Countries"],
          ["languages", "Languages"],
          ["guide", "Programme guide"],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={section === key ? "active" : ""}
            aria-current={section === key ? "page" : undefined}
            onClick={() => { setSection(key); setView(key === "guide" ? "guide" : "channels"); if (key === "guide") { setSelectedProgramme(null); } }}
          >
            {label}
            {key === "favorites" ? ` (${stored.favorites.length})` : key === "recent" ? ` (${Math.min(stored.recent.length, 30)})` : ""}
          </button>
        ))}
      </nav>

      {(section === "categories" || section === "countries" || section === "languages") && (
        <div className="mv-livetv-chipbar" role="group" aria-label={section === "categories" ? "Browse categories" : section === "countries" ? "Browse countries" : "Browse languages"}>
          {(section === "categories" ? groups : section === "countries" ? countries : languages).map((value) => {
            const active = section === "categories" ? groupFilter === value : section === "countries" ? countryFilter === value : languageFilter === value;
            const label = section === "countries" ? `${countryFlag(value)} ${countryLabel(value)}`.trim() : section === "languages" ? languageLabel(value) : value;
            return (
              <button type="button" key={value} className={"mv-livetv-filter-chip" + (active ? " active" : "")} aria-pressed={active} onClick={() => {
                if (section === "categories") setGroupFilter(active ? "all" : value);
                else if (section === "countries") setCountryFilter(active ? "all" : value);
                else setLanguageFilter(active ? "all" : value);
              }}>{label}</button>
            );
          })}
        </div>
      )}

      {manageOpen && (
        <section className="mv-livetv-manager" aria-label="Live TV source manager">
          <div className="mv-livetv-manager-head">
            <div><h2>Sources</h2><p className="mv-muted">Playlist URLs and EPG URLs are stored in OS secure storage when available. Playlist channel URLs are kept in memory and never saved in browser storage.</p></div>
          </div>
          <form className="mv-form mv-livetv-form" onSubmit={(event) => void addUrlSource(event)}>
            <label className="mv-field">Source name<input value={sourceName} maxLength={80} onChange={(event) => setSourceName(event.currentTarget.value)} placeholder="My provider" /></label>
            <label className="mv-field">M3U / M3U8 playlist URL<input type="url" value={sourceUrl} onChange={(event) => setSourceUrl(event.currentTarget.value)} placeholder="https://provider.example/playlist.m3u" /></label>
            <label className="mv-field">EPG XMLTV URL (optional)<input type="url" value={epgUrl} onChange={(event) => setEpgUrl(event.currentTarget.value)} placeholder="https://provider.example/guide.xml" /></label>
            <button className="mv-btn primary" disabled={sourceBusy || !sourceUrl.trim()}>{sourceBusy ? "Testing source…" : "Test and add URL source"}</button>
          </form>
          <div className="mv-livetv-file-import">
            <label className="mv-btn">Import local M3U/M3U8 file<input type="file" accept=".m3u,.m3u8,audio/x-mpegurl,video/x-mpegurl,text/plain" hidden disabled={sourceBusy} onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void importFile(file); }} /></label>
            <span className="mv-muted">Local files are read on-device. Re-import after restarting; URLs are not persisted in browser storage.</span>
          </div>
          {compatibleAddonCatalogs.length > 0 && (
            <div className="mv-livetv-addons">
              <h3>Compatible Live TV add-ons</h3>
              <p className="mv-muted">Installed add-ons exposing a TV or Live catalogue can supply channels and optional XMLTV guide data. Add-on credentials remain in secure add-on storage.</p>
              <div className="mv-actions">
                {compatibleAddonCatalogs.map(({ addon, catalog }) => (
                  <button type="button" key={addon.manifest.id + ":" + catalog.type + ":" + catalog.id} className="mv-btn" disabled={sourceBusy} onClick={() => void importAddonSource(addon, catalog)}>Import {catalog.name || catalog.id} from {addon.manifest.name}</button>
                ))}
              </div>
            </div>
          )}
          {sourceError && <div className="mv-inline-error" role="alert">{sourceError}</div>}
          <div className="mv-livetv-source-list">
            {stored.sources.length === 0 ? <p className="mv-muted">No sources yet. Add an authorized public HTTPS playlist or import a local file.</p> : stored.sources.map((source) => {
              const state = loaded.find((item) => item.meta.id === source.id);
              return (
                <div className="mv-livetv-source" key={source.id}>
                  <div>
                    <b>{source.name}</b>
                    <span className="mv-muted">{source.kind === "url" ? "Authorized HTTPS playlist" : source.kind === "addon" ? `Add-on · ${source.addonName ?? source.addonId ?? "Live TV"}` : `Local file · ${source.fileName ?? "playlist"}`} · {state?.channels.length ?? source.channelCount ?? 0} channels · {source.hasEpg ? `${state?.epg?.programmes.length ?? source.epgCount ?? 0} EPG programmes` : "No EPG"}</span>
                    {state?.error && <span className="mv-inline-error">{state.error}</span>}
                  </div>
                  <div className="mv-actions">
                    <button className="mv-btn" onClick={() => void toggleEnabled(source)}>{source.enabled ? "Disable" : "Enable"}</button>
                    <button className="mv-btn" disabled={source.kind === "file"} onClick={() => void refreshAll()}>Refresh</button>
                    <button className="mv-btn danger" onClick={() => void removeSource(source.id)}>Remove</button>
                  </div>
                </div>
              );
            })}
          </div>
          {unmatchedWithGuide.length > 0 && (
            <details className="mv-livetv-mapping">
              <summary>Manual EPG channel mapping ({unmatchedWithGuide.length} unmatched shown)</summary>
              <p className="mv-muted">Automatic matching uses tvg-id, then channel display names. Map any channel manually below.</p>
              {unmatchedWithGuide.map(({ channel, source }) => (
                <label className="mv-field" key={channel.id}>{source.meta.name} · {channel.name}
                  <select value={stored.maps[channel.sourceId]?.[channel.id] ?? ""} onChange={(event) => setMapping(channel, event.currentTarget.value)}>
                    <option value="">Not mapped</option>
                    {Object.entries(source.epg?.channels ?? {}).map(([id, name]) => <option key={id} value={id}>{name} ({id})</option>)}
                  </select>
                </label>
              ))}
            </details>
          )}
        </section>
      )}

      {totalChannels === 0 ? (
        <div className="mv-empty-compact"><div>
          <h3>No Live TV channels yet</h3>
          <p>Add an authorized M3U/M3U8 playlist with a public HTTPS stream URL and optional XMLTV guide.</p>
          <button className="mv-btn primary" onClick={() => setManageOpen(true)}>Add a source</button>
        </div></div>
      ) : (
        <>
          <div className="mv-livetv-controls">
            <div className="mv-livetv-tabs" role="tablist" aria-label="Live TV views">
              <button role="tab" aria-selected={view === "channels"} className={view === "channels" ? "active" : ""} onClick={() => { setView("channels"); if (section === "guide") setSection("all"); }}>Channels</button>
              <button role="tab" aria-selected={view === "guide"} className={view === "guide" ? "active" : ""} onClick={() => { setView("guide"); setSection("guide"); setSelectedProgramme(null); }}>TV guide</button>
            </div>
            <input type="search" aria-label="Search channels and programmes" placeholder="Search channels, groups or programmes" value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
            <select aria-label="Filter by source" value={sourceFilter} onChange={(event) => setSourceFilter(event.currentTarget.value)}>
              <option value="all">All sources</option>
              {loaded.filter((item) => item.meta.enabled).map((item) => <option key={item.meta.id} value={item.meta.id}>{item.meta.name}</option>)}
            </select>
            <select aria-label="Filter by category" value={groupFilter} onChange={(event) => setGroupFilter(event.currentTarget.value)}>
              <option value="all">All categories</option>{groups.map((group) => <option key={group} value={group}>{group}</option>)}
            </select>
            <select aria-label="Filter by language" value={languageFilter} onChange={(event) => setLanguageFilter(event.currentTarget.value)}>
              <option value="all">All languages</option>{languages.map((language) => <option key={language} value={language}>{language}</option>)}
            </select>
            <select aria-label="Filter by country" value={countryFilter} onChange={(event) => setCountryFilter(event.currentTarget.value)}>
              <option value="all">All countries</option>{countries.map((country) => <option key={country} value={country}>{country}</option>)}
            </select>
            <button className="mv-btn" onClick={() => setLayout(layout === "grid" ? "list" : "grid")}>{layout === "grid" ? "List view" : "Grid view"}</button>
          </div>

          {liveNow.length > 0 && view === "channels" && (
            <section className="mv-livetv-now" aria-label="Live now">
              <div className="mv-section-head"><h2>On now</h2><span className="mv-muted">{liveNow.length} channels with current programmes</span></div>
              <div className="mv-livetv-now-row">
                {liveNow.map(({ channel, source, programme }) => (
                  <button type="button" className="mv-livetv-now-card" key={channel.id} onClick={() => play(channel, source, matchEpgChannel(channel, source.epg!, stored.maps[channel.sourceId] ?? {}))}>
                    <span className="mv-live-badge">LIVE</span>
                    <b>{channel.name}</b>
                    <span>{programme.title}</span>
                    <small>{formatRemaining(programme.end, now)}</small>
                  </button>
                ))}
              </div>
            </section>
          )}

          {view === "channels" ? (
            <section aria-label="Channels">
              <div className="mv-section-head"><h2>{sortedFiltered.length} channels</h2><span className="mv-muted">{stored.favorites.length} favorites in this profile · search, category, language and country filters apply</span></div>
              {sortedFiltered.length === 0 ? (
                <div className="mv-empty-compact"><div><h3>No channels match these filters</h3><p>Try clearing search or filters, or enable a source.</p><button className="mv-btn" onClick={() => { setQuery(""); setSourceFilter("all"); setGroupFilter("all"); setLanguageFilter("all"); setCountryFilter("all"); setFavoritesOnly(false); setRecentOnly(false); }}>Clear filters</button></div></div>
              ) : (
                <>
                  <div className={"mv-livetv-channels " + layout}>
                    {sortedFiltered.slice(0, visibleCount).map(({ channel, source, epgId }) => {
                      const programs = source.epg ? nowNext(source.epg.programmes, epgId, now) : { now: null, next: null };
                      const favorite = stored.favorites.includes(channel.id);
                      const recent = stored.recent.includes(channel.id);
                      return (
                        <article className="mv-livetv-channel" key={channel.id}>
                          <button type="button" className="mv-livetv-channel-main" onClick={() => play(channel, source, epgId)} aria-label={`Play ${channel.name}`}>
                            <span className="mv-livetv-logo">{channel.logo ? <img src={channel.logo} alt="" loading="lazy" onError={(event) => { event.currentTarget.style.display = "none"; }} /> : null}<span>{channel.name.slice(0, 2).toUpperCase()}</span></span>
                            <span className="mv-livetv-channel-copy">
                              <span className="mv-livetv-channel-title"><b>{channel.name}</b>{channel.quality && <small className="mv-livetv-quality">{channel.quality}</small>}{recent && <small>Recent</small>}{channel.number && <small>#{channel.number}</small>}</span>
                              <span className="mv-livetv-channel-meta">
                                {countryFlag(channel.country) ? <span className="mv-livetv-flag" aria-hidden="true">{countryFlag(channel.country)}</span> : null}
                                <span>{[channel.group, channel.language ? languageLabel(channel.language) : "", channel.country ? countryLabel(channel.country) : "", source.meta.name].filter(Boolean).join(" · ")}</span>
                              </span>
                              {programs.now ? (
                                <span className="mv-livetv-program">
                                  <b>{programs.now.title}</b>
                                  <small>{formatClock(programs.now.start)}–{formatClock(programs.now.end)} · {formatRemaining(programs.now.end, now)}</small>
                                  <span className="mv-livetv-progress" aria-hidden="true"><span style={{ width: `${Math.max(0, Math.min(100, ((now - programs.now.start) / Math.max(1, programs.now.end - programs.now.start)) * 100))}%` }} /></span>
                                </span>
                              ) : <span className="mv-livetv-program"><span className="mv-muted">No guide data for now</span></span>}
                              {programs.next && <span className="mv-livetv-next">Next: {programs.next.title} at {formatClock(programs.next.start)}</span>}
                            </span>
                          </button>
                          <button type="button" className={"mv-livetv-fav" + (favorite ? " active" : "")} aria-pressed={favorite} aria-label={favorite ? `Remove ${channel.name} from favorites` : `Add ${channel.name} to favorites`} onClick={() => toggleFavorite(channel.id)}>★</button>
                        </article>
                      );
                    })}
                  </div>
                  {visibleCount < sortedFiltered.length && <div className="mv-actions mv-center"><button className="mv-btn" onClick={() => setVisibleCount((count) => count + 120)}>Show more channels ({sortedFiltered.length - visibleCount} remaining)</button></div>}
                </>
              )}
            </section>
          ) : (
            <section className="mv-livetv-guide" aria-label="TV guide">
              <div className="mv-livetv-guide-tools">
                <button className="mv-btn" onClick={() => { setSelectedProgramme(null); setGuideDay(new Date(guideDay).setDate(new Date(guideDay).getDate() - 1)); }}>Previous day</button>
                <button className="mv-btn" onClick={() => { setSelectedProgramme(null); setGuideDay(localDayBounds(Date.now()).start); }}>Today</button>
                <button className="mv-btn" onClick={() => { setSelectedProgramme(null); setGuideDay(new Date(guideDay).setDate(new Date(guideDay).getDate() + 1)); }}>Next day</button>
                <input type="date" aria-label="Guide date" value={(() => { const date = new Date(guideDay); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; })()} onChange={(event) => { const value = event.currentTarget.value; if (!value) return; const next = new Date(value + "T00:00:00"); if (!Number.isNaN(next.getTime())) { setSelectedProgramme(null); setGuideDay(next.getTime()); } }} />
                <span className="mv-muted">{new Date(guideDay).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })} · {Intl.DateTimeFormat().resolvedOptions().timeZone}</span>
                <button className="mv-btn primary" onClick={jumpToNow}>Jump to now</button>
              </div>
              {!loaded.some((source) => source.epg) ? (
                <div className="mv-empty-compact"><div><h3>No EPG data loaded</h3><p>Add an XMLTV URL to a source and refresh it to browse the TV guide.</p><button className="mv-btn" onClick={() => { setManageOpen(true); setView("channels"); }}>Manage EPG sources</button></div></div>
              ) : (
                <div className="mv-livetv-guide-scroll" ref={guideRef}>
                  <div className="mv-livetv-guide-inner" style={{ width: `${1460}px` }}>
                    <div className="mv-livetv-guide-ruler">
                      {Array.from({ length: 25 }, (_, hour) => <span key={hour} style={{ left: `${hour * 240}px` }}>{String(hour).padStart(2, "0")}:00</span>)}
                      {now >= guideDay && now < guideDay + 24 * 60 * 60_000 && <i className="mv-livetv-now-line" style={{ left: `${((now - guideDay) / 60_000) * 4}px` }} aria-label="Current time" />}
                    </div>
                    {sortedFiltered.slice(0, visibleCount).map(({ channel, source, epgId }) => {
                      if (!source.epg) return null;
                      const programmes = programmesForChannel(source.epg.programmes, epgId, guideDay, guideDay + 24 * 60 * 60_000);
                      if (!programmes.length) return null;
                      const favorite = stored.favorites.includes(channel.id);
                      return (
                        <div className="mv-livetv-guide-row" key={channel.id}>
                          <button type="button" className="mv-livetv-guide-channel" onClick={() => play(channel, source, epgId)}>
                            <span>{countryFlag(channel.country)} {channel.name}{channel.quality ? ` · ${channel.quality}` : ""}</span><small>{source.meta.name}</small>
                          </button>
                          <div className="mv-livetv-guide-track">
                            {programmes.map((programme) => {
                              const left = Math.max(0, ((programme.start - guideDay) / 60_000) * 4);
                              const right = Math.min(1440, ((programme.end - guideDay) / 60_000) * 4);
                              return (
                                <button type="button" className={"mv-livetv-guide-programme" + (programme.start <= now && programme.end > now ? " current" : "")} key={programme.channelId + programme.start} style={{ left: `${left}px`, width: `${Math.max(36, right - left)}px` }} title={`${programme.title} · ${formatClock(programme.start)}–${formatClock(programme.end)}${programme.description ? " · " + programme.description : ""}`} onClick={() => setSelectedProgramme({ channel, source, programme, epgId })}>
                                  <span>{programme.title}</span><small>{formatClock(programme.start)}–{formatClock(programme.end)}</small>
                                </button>
                              );
                            })}
                          </div>
                          <button type="button" className={"mv-livetv-fav" + (favorite ? " active" : "")} aria-pressed={favorite} aria-label={favorite ? `Remove ${channel.name} from favorites` : `Add ${channel.name} to favorites`} onClick={() => toggleFavorite(channel.id)}>★</button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
              {sortedFiltered.length > visibleCount && <div className="mv-actions mv-center"><button className="mv-btn" onClick={() => setVisibleCount((count) => count + 120)}>Show more guide rows</button></div>}
              {selectedProgramme && (
                <div className="mv-livetv-programme-detail" role="region" aria-label="Programme details">
                  <div>
                    <span className="mv-muted">{countryFlag(selectedProgramme.channel.country)} {selectedProgramme.channel.name} · {selectedProgramme.source.meta.name}</span>
                    <h3>{selectedProgramme.programme.title}</h3>
                    <p className="mv-muted">{formatClock(selectedProgramme.programme.start)}–{formatClock(selectedProgramme.programme.end)}{selectedProgramme.programme.category ? " · " + selectedProgramme.programme.category : ""}{selectedProgramme.programme.start <= now && selectedProgramme.programme.end > now ? " · On now" : ""}</p>
                    <p>{selectedProgramme.programme.description || "No programme description is available from the XMLTV guide."}</p>
                  </div>
                  <button type="button" className="mv-btn primary" onClick={() => play(selectedProgramme.channel, selectedProgramme.source, selectedProgramme.epgId)}>Watch {selectedProgramme.channel.name}</button>
                </div>
              )}
            </section>
          )}
        </>
      )}
      <span className="mv-livetv-hidden" aria-hidden="true">{nowBounds.start}</span>
    </div>
  );
}

function uniqueSorted(values: Array<string | undefined>): string[] {
  return [...new Set(values.map((value) => (value ?? "").trim()).filter(Boolean))].sort((left, right) => left.localeCompare(right));
}
