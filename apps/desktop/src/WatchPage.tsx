import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Accounts, CommunityEntry, ResolvedSource } from "@movirune/api-client";
import { addonStreamRequestId, fetchAddonStreams, fetchAddonSubtitles, languageDisplayName, languageFlag, languageKey, type AddonSubtitle, type LocalAddon } from "./addonTransport";
import { formatClock } from "./cinematic";
import { resumeSeconds } from "./local";

export type WatchEpisode = {
  season: number;
  number: number;
  title: string;
  id?: string;
  overview?: string;
  still?: string;
  runtime?: number;
  date?: string;
  rating?: number | null;
};

export type WatchTarget = {
  key: string;
  sourceKind: "tmdb" | "addon";
  mediaId: string;
  mediaType: "movie" | "series";
  title: string;
  overview?: string;
  logo?: string;
  backdrop?: string;
  originalLanguage?: string;
  anime?: boolean;
  imdbId?: string;
  episode?: WatchEpisode;
  episodes?: WatchEpisode[];
  season?: number;
  sourceBaseId?: string;
  addon?: LocalAddon;
};

type ProviderItem = {
  key: string;
  name: string;
  addon?: LocalAddon;
  legacy?: boolean;
  status: "loading" | "done" | "error";
  error?: string;
};
type WatchSource = ResolvedSource & { providerKey: string };
type WatchSubtitle = AddonSubtitle & { providerKey: string; providerName: string };
type AudioMode = "any" | "original" | "dubbed" | "subbed" | "dual" | "multi";
type SortMode = "recommended" | "quality" | "preferred-audio" | "preferred-subtitle" | "smallest" | "largest" | "provider";
type WatchProgress = { position: number; duration: number; completed: boolean };

const iconPaths: Record<string, string> = {
  Back: "M9 6l-6 6 6 6M3 12h13a5 5 0 0 1 5 5",
  Play: "M7 5v14l12-7z",
  Refresh: "M20 12a8 8 0 1 1-2.4-5.7M20 4v4h-4",
  Info: "M12 8h.01M11 12h1v5h1M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0",
};
function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={iconPaths[name] ?? iconPaths.Info} /></svg>;
}
function playable(source: { kind: string; url?: string; infoHash?: string }) {
  if (source.kind === "https") return Boolean(source.url && /^https:\/\//.test(source.url));
  return source.kind === "p2p" && Boolean(source.infoHash && /^[a-f0-9]{40}$/i.test(source.infoHash));
}
function transportLabel(source: { transport?: string; kind: string }) {
  if (!playable(source)) return source.kind === "info" ? "Information only" : "Unsupported transport";
  if (source.kind === "p2p" || source.transport === "p2p") return "BitTorrent P2P · opt-in";
  if (source.transport === "hls") return "HLS adaptive · playable";
  if (source.transport === "dash") return "DASH adaptive · playable";
  return "HTTPS progressive · playable";
}
function failureMessage(error: unknown) {
  if (error instanceof Error && error.message) return error.message.slice(0, 200);
  return "Provider request failed. Refresh or retry this provider.";
}
function qualityRank(resolution?: string) {
  const value = (resolution ?? "").toLowerCase();
  if (value === "4k" || value.includes("2160")) return 6;
  if (value.includes("1440")) return 5;
  if (value.includes("1080")) return 4;
  if (value.includes("720")) return 3;
  if (value.includes("576")) return 2;
  if (value.includes("480")) return 1;
  return 0;
}
function optionList(values: Array<string | undefined | null>) {
  return Array.from(new Set(values.filter((value): value is string => Boolean(value && value.trim())))).sort((a, b) => a.localeCompare(b));
}
function sourceHasOriginal(source: WatchSource, target: WatchTarget) {
  const original = target.originalLanguage ? languageKey(target.originalLanguage) : "";
  const flags = source.flags ?? [];
  return flags.includes("original") || Boolean(original && (source.audioLanguages ?? []).some((lang) => languageKey(lang) === original));
}
function sourceHasDub(source: WatchSource, target: WatchTarget) {
  const flags = source.flags ?? [];
  const audio = source.audioLanguages ?? [];
  const original = target.originalLanguage ? languageKey(target.originalLanguage) : "";
  return flags.includes("dub") || flags.includes("dual") || flags.includes("multi") || Boolean(audio.length && (!original || audio.some((lang) => languageKey(lang) !== original)));
}
function sourceHasSub(source: WatchSource) {
  const flags = source.flags ?? [];
  return flags.includes("sub") || flags.includes("subtitles") || Boolean(source.subtitleLanguages?.length);
}
function sourceHasDual(source: WatchSource) {
  const flags = source.flags ?? [];
  return flags.includes("dual") || (source.audioLanguages?.length ?? 0) === 2;
}
function sourceHasMulti(source: WatchSource) {
  const flags = source.flags ?? [];
  return flags.includes("multi") || (source.audioLanguages?.length ?? 0) > 2;
}
function sourceFlagLabels(source: WatchSource, target: WatchTarget) {
  const flags = source.flags ?? [];
  const labels: string[] = [];
  if (flags.includes("sub") || (source.subtitleLanguages?.length ?? 0) > 0) labels.push("SUB");
  if (sourceHasDub(source, target)) labels.push("DUB");
  if (sourceHasDual(source)) labels.push("Dual Audio");
  if (sourceHasMulti(source)) labels.push("Multi Audio");
  if (sourceHasOriginal(source, target)) labels.push("Original Audio");
  if (flags.includes("subtitles") || (source.subtitleLanguages?.length ?? 0) > 0) labels.push("Subtitles");
  return labels;
}
function matchesAudioMode(source: WatchSource, mode: AudioMode, target: WatchTarget) {
  if (mode === "any") return true;
  if (mode === "original") return sourceHasOriginal(source, target);
  if (mode === "dubbed") return sourceHasDub(source, target);
  if (mode === "subbed") return sourceHasSub(source);
  if (mode === "dual") return sourceHasDual(source);
  if (mode === "multi") return sourceHasMulti(source);
  return true;
}
function includesLanguage(values: string[] | undefined, preferred?: string) {
  if (!preferred || preferred === "off" || preferred === "any") return false;
  const wanted = languageKey(preferred);
  return Boolean(values?.some((value) => languageKey(value) === wanted));
}
function languageSummary(label: string, values: string[] | undefined) {
  if (!values?.length) return null;
  const parts = values.map((value) => [languageFlag(value), languageDisplayName(value)].filter(Boolean).join(" "));
  return <span><b>{label}:</b> {parts.join(", ")}</span>;
}

export function WatchPage({ target, progress, account, profile, api, guestAddons, preferredAudio, preferredSubtitles, hidden, onPlay, onClose, onManageAddons, onSelectEpisode }: {
  target: WatchTarget;
  progress?: WatchProgress;
  account?: string;
  profile?: string;
  api?: Accounts;
  guestAddons?: LocalAddon[];
  preferredAudio?: string;
  preferredSubtitles?: string;
  hidden?: boolean;
  onPlay: (source: ResolvedSource, start: number, subtitle?: { url: string; label: string }, subtitles?: Array<{ url: string; label: string }>) => void;
  onClose: () => void;
  onManageAddons: () => void;
  onSelectEpisode?: (season: number, number: number) => void;
}) {
  const [providers, setProviders] = useState<ProviderItem[]>([]);
  const [sources, setSources] = useState<WatchSource[]>([]);
  const [loading, setLoading] = useState(true);
  const [fatal, setFatal] = useState("");
  const [emptyReason, setEmptyReason] = useState<"" | "no-providers">("");
  const [refresh, setRefresh] = useState(0);
  const [providerFilter, setProviderFilter] = useState("all");
  const [qualityFilter, setQualityFilter] = useState("all");
  const [audioLanguageFilter, setAudioLanguageFilter] = useState("all");
  const [subtitleLanguageFilter, setSubtitleLanguageFilter] = useState("all");
  const [audioMode, setAudioMode] = useState<AudioMode>("any");
  const [sortMode, setSortMode] = useState<SortMode>("recommended");
  const [fromBeginning, setFromBeginning] = useState(false);
  const [selectedKey, setSelectedKey] = useState("");
  const [p2pEnabled, setP2pEnabled] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const [consentBusy, setConsentBusy] = useState(false);
  const [consentError, setConsentError] = useState("");
  const p2pEnabledRef = useRef(false);
  p2pEnabledRef.current = p2pEnabled;
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        if (isTauri()) {
          const info = await invoke<{ consentGranted?: boolean; p2pEnabled?: boolean }>("p2p_storage_get");
          const enabled = Boolean(info.consentGranted && info.p2pEnabled);
          if (active) setP2pEnabled(enabled);
          return;
        }
      } catch { /* fall back to device preference in browser previews */ }
      try {
        if (active && localStorage.getItem("movirune:p2p-enabled") === "yes") setP2pEnabled(true);
      } catch { /* storage unavailable */ }
    })();
    return () => { active = false; };
  }, []);
  async function enableP2pPlayback() {
    setConsentBusy(true); setConsentError("");
    try {
      if (isTauri()) {
        await invoke("p2p_streaming_set", { consentGranted: true, p2pEnabled: true });
      } else {
        localStorage.setItem("movirune:p2p-enabled", "yes");
      }
      setP2pEnabled(true);
      setConsentOpen(false);
    } catch (error) {
      setConsentError(error instanceof Error ? error.message : typeof error === "string" ? error : "P2P playback could not be enabled.");
    } finally { setConsentBusy(false); }
  }
  const [subtitleOptions, setSubtitleOptions] = useState<WatchSubtitle[]>([]);
  const [subtitleKey, setSubtitleKey] = useState("");
  const [animePreference, setAnimePreference] = useState<"any" | "sub" | "dub">(() => {
    try { const value = localStorage.getItem("movirune:anime-mode"); return value === "sub" || value === "dub" ? value : "any"; } catch { return "any"; }
  });
  const requestId = useRef(0);
  const sourceKey = (source: WatchSource) => source.providerKey + ":" + (source.url || source.infoHash || source.name) + ":" + (source.detail || "");

  const streamIdFor = useCallback((addon: LocalAddon) => {
    if (target.sourceKind === "addon") return target.sourceBaseId ?? target.mediaId;
    return addonStreamRequestId(addon, target.mediaType, target.mediaId, { imdbId: target.imdbId, season: target.episode?.season, episode: target.episode?.number });
  }, [target]);

  const runProvider = useCallback(async (provider: ProviderItem, generation: number, replace: boolean) => {
    if (!provider.addon && !provider.legacy) return;
    const subtitleProvider = provider.addon;
    try {
      let list: ResolvedSource[];
      if (provider.addon) {
        const request = streamIdFor(provider.addon);
        list = request ? await fetchAddonStreams(provider.addon, target.mediaType, request, account) : [];
      } else {
        if (!api || !profile) throw Error("Sign in to query account playback providers.");
        const legacyId = target.mediaId.replace(/^tmdb:/, "") + (target.episode ? ":s" + target.episode.season + ":e" + target.episode.number : "");
        list = await api.streams(profile, target.mediaType, legacyId);
      }
      if (generation !== requestId.current) return;
      const enriched: WatchSource[] = list.map((item) => ({ ...item, providerKey: provider.key, providerId: item.providerId || provider.addon?.manifest.id || provider.key, provider: item.provider || provider.name }));
      setSources((current) => [...(replace ? current.filter((item) => item.providerKey !== provider.key) : current), ...enriched]);
      setProviders((current) => current.map((item) => item.key === provider.key ? { ...item, status: "done", error: undefined } : item));
      if (subtitleProvider && subtitleProvider.manifest.resources.includes("subtitles")) {
        const subtitleRequest = provider.addon && addonStreamRequestId(subtitleProvider, target.mediaType, target.mediaId, { imdbId: target.imdbId, season: target.episode?.season, episode: target.episode?.number });
        if (subtitleRequest) {
          try {
            const subtitles = await fetchAddonSubtitles(subtitleProvider, target.mediaType, subtitleRequest, account);
            if (generation !== requestId.current) return;
            setSubtitleOptions((current) => [
              ...current.filter((item) => item.providerKey !== provider.key),
              ...subtitles.map((item) => ({ ...item, providerKey: provider.key, providerName: provider.name })),
            ]);
          } catch { if (generation === requestId.current) setSubtitleOptions((current) => current.filter((item) => item.providerKey !== provider.key)); }
        }
      }
    } catch (error) {
      if (generation !== requestId.current) return;
      setSources((current) => current.filter((item) => !replace || item.providerKey !== provider.key));
      setSubtitleOptions((current) => current.filter((item) => item.providerKey !== provider.key));
      setProviders((current) => current.map((item) => item.key === provider.key ? { ...item, status: "error", error: failureMessage(error) } : item));
    }
  }, [api, profile, account, target, streamIdFor]);

  useEffect(() => {
    const generation = ++requestId.current;
    setSources([]); setProviders([]); setFatal(""); setEmptyReason(""); setLoading(true); setSelectedKey(""); setSubtitleOptions([]); setSubtitleKey("");
    const run = async () => {
      let discovered: ProviderItem[] = [];
      if (target.sourceKind === "addon") {
        if (target.addon && target.addon.enabled) discovered = [{ key: target.addon.manifest.id, name: target.addon.manifest.name, addon: target.addon, status: "loading" }];
      } else if (isTauri()) {
        let addons: LocalAddon[] = [];
        if (profile && api) {
          try {
            const list = await api.community<CommunityEntry[]>(profile, { action: "list" });
            addons = list.map((entry) => ({ origin: entry.origin, manifest: entry.manifest, enabled: entry.enabled }));
          } catch (error) {
            if (generation !== requestId.current) return;
            setFatal(failureMessage(error)); setLoading(false); return;
          }
        } else if (guestAddons) addons = guestAddons;
        discovered = addons.filter((addon) => addon.enabled && addon.manifest.resources.includes("stream")).map((addon) => ({ key: addon.manifest.id, name: addon.manifest.name, addon, status: "loading" }));
      } else if (profile && api) {
        discovered = [{ key: "movirune-service", name: "Movirune account sources", legacy: true, status: "loading" }];
      }
      if (generation !== requestId.current) return;
      if (!discovered.length) { setProviders([]); setEmptyReason("no-providers"); setLoading(false); return; }
      setProviders(discovered);
      const queue = [...discovered];
      const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
        while (queue.length) {
          if (generation !== requestId.current) return;
          const next = queue.shift();
          if (next) await runProvider(next, generation, false);
        }
      });
      await Promise.all(workers);
      if (generation !== requestId.current) return;
      setLoading(false);
    };
    void run();
    return () => { requestId.current += 1; };
  }, [target.key, refresh, account, profile, api, guestAddons, runProvider]);

  useEffect(() => {
    setProviderFilter("all"); setQualityFilter("all"); setAudioLanguageFilter("all"); setSubtitleLanguageFilter("all"); setSortMode("recommended"); setFromBeginning(false);
    try { const stored = localStorage.getItem("movirune:anime-mode"); if (target.anime && (stored === "sub" || stored === "dub")) setAudioMode(stored === "sub" ? "subbed" : "dubbed"); else setAudioMode("any"); } catch { setAudioMode("any"); }
  }, [target.key, target.anime]);

  useEffect(() => {
    if (target.key) setFromBeginning(false);
  }, [target.key]);

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector(".mv-overlay")) return;
      onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  const providerName = (key: string) => providers.find((provider) => provider.key === key)?.name ?? key;
  const providerLogo = (key: string) => providers.find((provider) => provider.key === key)?.addon?.manifest.logo;
  const qualityOptions = useMemo(() => optionList(sources.map((source) => source.resolution)).sort((a, b) => qualityRank(b) - qualityRank(a)), [sources]);
  const audioLanguageOptions = useMemo(() => optionList(sources.reduce<string[]>((items, source) => items.concat(source.audioLanguages ?? []), [])), [sources]);
  const subtitleLanguageOptions = useMemo(() => optionList(sources.reduce<string[]>((items, source) => items.concat(source.subtitleLanguages ?? []), [])), [sources]);

  const filtered = useMemo(() => {
    const providerOrder = new Map(providers.map((provider, index) => [provider.key, index]));
    const preferredAudioKey = preferredAudio ? languageKey(preferredAudio) : "";
    const preferredSubtitleKey = preferredSubtitles ? languageKey(preferredSubtitles) : "";
    const rows = sources.filter((source) => {
      if (providerFilter !== "all" && source.providerKey !== providerFilter) return false;
      if (qualityFilter !== "all" && source.resolution !== qualityFilter) return false;
      if (audioLanguageFilter !== "all" && !includesLanguage(source.audioLanguages, audioLanguageFilter)) return false;
      if (subtitleLanguageFilter !== "all" && !includesLanguage(source.subtitleLanguages, subtitleLanguageFilter)) return false;
      return matchesAudioMode(source, audioMode, target);
    });
    const rank = (source: WatchSource) => providerOrder.get(source.providerKey) ?? 999;
    const playableFirst = (a: WatchSource, b: WatchSource) => Number(playable(b)) - Number(playable(a));
    const audioMatch = (source: WatchSource) => preferredAudioKey && (source.audioLanguages ?? []).some((lang) => languageKey(lang) === preferredAudioKey) ? 1 : 0;
    const subMatch = (source: WatchSource) => preferredSubtitleKey && (source.subtitleLanguages ?? []).some((lang) => languageKey(lang) === preferredSubtitleKey) ? 1 : 0;
    return rows.sort((a, b) => {
      if (sortMode === "quality") return playableFirst(a, b) || qualityRank(b.resolution) - qualityRank(a.resolution) || rank(a) - rank(b);
      if (sortMode === "preferred-audio") return playableFirst(a, b) || audioMatch(b) - audioMatch(a) || qualityRank(b.resolution) - qualityRank(a.resolution) || rank(a) - rank(b);
      if (sortMode === "preferred-subtitle") return playableFirst(a, b) || subMatch(b) - subMatch(a) || qualityRank(b.resolution) - qualityRank(a.resolution) || rank(a) - rank(b);
      if (sortMode === "smallest") return playableFirst(a, b) || (a.sizeBytes ?? Number.MAX_SAFE_INTEGER) - (b.sizeBytes ?? Number.MAX_SAFE_INTEGER) || rank(a) - rank(b);
      if (sortMode === "largest") return playableFirst(a, b) || (b.sizeBytes ?? -1) - (a.sizeBytes ?? -1) || rank(a) - rank(b);
      if (sortMode === "provider") return playableFirst(a, b) || rank(a) - rank(b) || qualityRank(b.resolution) - qualityRank(a.resolution);
      return playableFirst(a, b) || qualityRank(b.resolution) - qualityRank(a.resolution) || rank(a) - rank(b);
    });
  }, [sources, providers, providerFilter, qualityFilter, audioLanguageFilter, subtitleLanguageFilter, audioMode, sortMode, preferredAudio, preferredSubtitles, target]);

  const clearFilters = () => {
    setProviderFilter("all"); setQualityFilter("all"); setAudioLanguageFilter("all"); setSubtitleLanguageFilter("all"); setAudioMode(target.anime && animePreference !== "any" ? (animePreference === "sub" ? "subbed" : "dubbed") : "any");
  };
  const retryProvider = (key: string) => {
    const provider = providers.find((item) => item.key === key);
    if (!provider) return;
    setProviders((current) => current.map((item) => item.key === key ? { ...item, status: "loading", error: undefined } : item));
    void runProvider(provider, requestId.current, true);
  };
  const startPlayback = (source: WatchSource) => {
    if (!playable(source)) return;
    if (source.kind === "p2p" && (!p2pEnabledRef.current || !source.infoHash)) { setConsentOpen(true); return; }
    if (source.kind === "https" && !source.url) return;
    setSelectedKey(sourceKey(source));
    const start = progress && !progress.completed && !fromBeginning ? resumeSeconds(progress) : 0;
    const chosenSubtitle = subtitleOptions.find((item) => item.providerKey + ":" + item.id + ":" + item.url === subtitleKey);
    const choices = subtitleOptions.map((item) => ({ url: item.url, label: [item.providerName, item.lang || "Subtitle", item.id].filter(Boolean).join(" · ") }));
    onPlay(source, start, chosenSubtitle ? { url: chosenSubtitle.url, label: [chosenSubtitle.providerName, chosenSubtitle.lang || "Subtitle", chosenSubtitle.id].filter(Boolean).join(" · ") } : undefined, choices);
  };
  const artworkUrl = target.episode?.still || target.backdrop || "";
  const isSeries = target.mediaType === "series";
  const activeLoading = providers.some((provider) => provider.status === "loading");
  const resumeAvailable = Boolean(progress && progress.position > 0 && !progress.completed);

  return (
    <div className={"mv-watch-page" + (hidden ? " is-hidden" : "")} role="region" aria-label={"Watch " + target.title}>
      <div className="mv-watch-art" aria-hidden="true">
        {artworkUrl ? <img className="mv-watch-art-image" src={artworkUrl} alt="" decoding="async" fetchPriority="high" draggable={false} /> : <div className="mv-watch-art-fallback" />}
        <div className="mv-watch-shade" />
      </div>
      <button type="button" className="mv-watch-back" onClick={onClose}><Icon name="Back" size={18} /><span>Back</span></button>
      <div className="mv-watch-copy">
        <span className="mv-eyebrow">{isSeries ? "Series" : "Film"}{target.episode ? " · S" + target.episode.season + " E" + target.episode.number : ""}</span>
        {target.logo ? <img className="mv-watch-logo" src={target.logo} alt={target.title} /> : <h1>{target.title}</h1>}
        {target.episode && <div className="mv-watch-episode-title"><b>{target.episode.title}</b><span>S{target.episode.season} E{target.episode.number}{target.episode.runtime ? " · " + target.episode.runtime + " min" : ""}{target.episode.date ? " · " + target.episode.date.slice(0, 4) : ""}</span></div>}
        {target.episode?.overview && <p className="mv-watch-overview">{target.episode.overview}</p>}
      </div>

      <aside className="mv-watch-panel" aria-label="Playback sources">
        <div className="mv-watch-panel-top">
          <div className="mv-watch-panel-heading">
            <div><span className="mv-eyebrow">Watch now</span><h2>Choose a source</h2></div>
            <button type="button" className="mv-btn mv-watch-refresh" onClick={() => setRefresh((value) => value + 1)} disabled={loading || activeLoading && sources.length === 0}><Icon name="Refresh" size={16} /> Refresh</button>
          </div>
          {isSeries && (target.episodes?.length ?? 0) > 1 && target.episode && onSelectEpisode && (
            <div className="mv-watch-episode-picker">
              <label className="mv-watch-filter mv-watch-episode-select"><span>Episode</span><select aria-label="Episode" value={target.episode.season + ":" + target.episode.number} onChange={(event) => { const [season, number] = event.currentTarget.value.split(":").map((value) => Number(value)); if (Number.isFinite(season) && Number.isFinite(number)) onSelectEpisode(season, number); }}>{(target.episodes ?? []).map((item) => <option key={item.season + ":" + item.number} value={item.season + ":" + item.number}>S{item.season} E{item.number} · {item.title}</option>)}</select></label>
              <div className="mv-watch-episode-strip" aria-label="Episodes">
                {(target.episodes ?? []).map((item) => {
                  const active = item.season === target.episode?.season && item.number === target.episode?.number;
                  return <button type="button" key={item.season + ":" + item.number} className={"mv-watch-episode-chip" + (active ? " active" : "")} aria-pressed={active} onClick={() => onSelectEpisode(item.season, item.number)}><span className="mv-watch-episode-thumb">{item.still ? <img src={item.still} alt="" loading="lazy" decoding="async" /> : <span className="mv-art-fallback">S{item.season} E{item.number}</span>}</span><span className="mv-watch-episode-copy"><b>S{item.season} E{item.number}</b><small>{item.title}</small></span></button>;
                })}
              </div>
            </div>
          )}
          <div className="mv-watch-summary"><span>{filtered.length === sources.length ? sources.length + " source" + (sources.length === 1 ? "" : "s") : filtered.length + " of " + sources.length + " sources"}</span>{activeLoading && <span className="mv-watch-loading-label" role="status"><span className="mv-spinner" aria-hidden="true" />Checking providers…</span>}</div>
          {resumeAvailable && <div className="mv-watch-resume"><span>Resume from <b>{formatClock(progress!.position)}</b></span><label><input type="checkbox" checked={fromBeginning} onChange={(event) => setFromBeginning(event.currentTarget.checked)} /> Start from beginning</label></div>}
          <div className="mv-watch-filters">
            <label className="mv-watch-filter"><span>Provider</span><select aria-label="Provider filter" value={providerFilter} onChange={(event) => setProviderFilter(event.currentTarget.value)}><option value="all">All providers</option>{providers.map((provider) => <option key={provider.key} value={provider.key}>{provider.name}</option>)}</select></label>
            <label className="mv-watch-filter"><span>Sort</span><select aria-label="Source sort" value={sortMode} onChange={(event) => setSortMode(event.currentTarget.value as SortMode)}><option value="recommended">Recommended</option><option value="quality">Highest video quality</option><option value="preferred-audio">Preferred audio language</option><option value="preferred-subtitle">Preferred subtitle language</option><option value="smallest">Smallest file size</option><option value="largest">Largest file size</option><option value="provider">Provider priority</option></select></label>
            <label className="mv-watch-filter"><span>Quality</span><select aria-label="Quality filter" value={qualityFilter} onChange={(event) => setQualityFilter(event.currentTarget.value)}><option value="all">Any quality</option>{qualityOptions.map((quality) => <option key={quality} value={quality}>{quality}</option>)}</select></label>
            <label className="mv-watch-filter"><span>Audio type</span><select aria-label="Audio type filter" value={audioMode} onChange={(event) => setAudioMode(event.currentTarget.value as AudioMode)}><option value="any">Any audio</option><option value="original">Original audio</option><option value="dubbed">Dubbed audio</option><option value="subbed">Subbed releases</option><option value="dual">Dual Audio</option><option value="multi">Multi Audio</option></select></label>
            <label className="mv-watch-filter"><span>Audio language</span><select aria-label="Audio language filter" value={audioLanguageFilter} onChange={(event) => setAudioLanguageFilter(event.currentTarget.value)}><option value="all">Any language</option>{audioLanguageOptions.map((value) => <option key={value} value={value}>{[languageFlag(value), languageDisplayName(value)].filter(Boolean).join(" ")}</option>)}</select></label>
            <label className="mv-watch-filter"><span>Subtitles</span><select aria-label="Subtitle language filter" value={subtitleLanguageFilter} onChange={(event) => setSubtitleLanguageFilter(event.currentTarget.value)}><option value="all">Any subtitles</option>{subtitleLanguageOptions.map((value) => <option key={value} value={value}>{[languageFlag(value), languageDisplayName(value)].filter(Boolean).join(" ")}</option>)}</select></label>
            {target.anime && <label className="mv-watch-filter"><span>Anime preference</span><select aria-label="Anime preference" value={animePreference} onChange={(event) => { const next = event.currentTarget.value as "any" | "sub" | "dub"; setAnimePreference(next); try { if (next === "any") localStorage.removeItem("movirune:anime-mode"); else localStorage.setItem("movirune:anime-mode", next); } catch { /* best effort */ } if (next === "sub") setAudioMode("subbed"); else if (next === "dub") setAudioMode("dubbed"); else setAudioMode("any"); }}><option value="any">Any experience</option><option value="sub">Subtitled</option><option value="dub">Dubbed</option></select></label>}
          </div>
          {subtitleOptions.length > 0 && <label className="mv-watch-filter mv-watch-subtitle-file"><span>Subtitle file</span><select aria-label="Subtitle file" value={subtitleKey} onChange={(event) => setSubtitleKey(event.currentTarget.value)}><option value="">None</option>{subtitleOptions.map((item) => <option key={item.providerKey + ":" + item.id + ":" + item.url} value={item.providerKey + ":" + item.id + ":" + item.url}>{[item.providerName, item.lang || "Subtitle", item.id].filter(Boolean).join(" · ")}</option>)}</select></label>}

          <p className="mv-watch-note">Source details are provider-reported until native playback confirms tracks and decoding.</p>
        </div>

        <div className="mv-watch-results">
          {providers.map((provider) => provider.status === "loading" ? <div className="mv-provider-state" key={provider.key} role="status"><span className="mv-spinner" aria-hidden="true" /><span>Checking {provider.name}…</span></div> : provider.status === "error" ? <div className="mv-provider-state error" role="alert" key={provider.key}><span><b>{provider.name}</b> could not be queried: {provider.error}</span><button type="button" className="mv-btn compact" onClick={() => retryProvider(provider.key)}>Retry {provider.name}</button></div> : null)}
          {fatal && <div className="mv-source-status error" role="alert"><p>{fatal}</p><button type="button" className="mv-btn" onClick={() => setRefresh((value) => value + 1)}>Retry providers</button></div>}
          {!loading && !fatal && !providers.length && emptyReason === "no-providers" && <div className="mv-source-empty"><h3>No playback provider is enabled</h3><p>{target.sourceKind === "addon" ? "Enable this provider on this profile in Add-ons to use its playback sources." : profile ? "Enable a streaming provider on this profile in Add-ons to discover sources for this title." : "Install and enable a streaming add-on in Add-ons to discover sources for this title."}</p><div className="mv-actions"><button type="button" className="mv-btn primary" onClick={onManageAddons}>Manage Add-ons</button><button type="button" className="mv-btn" onClick={() => setRefresh((value) => value + 1)}>Refresh providers</button></div></div>}
          {loading && !providers.length && !fatal && <div className="mv-watch-loading-list" aria-hidden="true"><span /><span /><span /></div>}
          {!loading && !fatal && providers.length > 0 && sources.length > 0 && filtered.length === 0 && <div className="mv-source-empty"><h3>No sources match these filters</h3><p>Adjust the provider, quality, audio or subtitle filters, or clear them to see every reported source.</p><div className="mv-actions"><button type="button" className="mv-btn primary" onClick={clearFilters}>Clear filters</button></div></div>}
          {!loading && !fatal && providers.length > 0 && sources.length === 0 && providers.every((provider) => provider.status !== "loading") && providers.every((provider) => provider.status !== "error") && <div className="mv-source-empty"><h3>No sources available for this {target.episode ? "episode" : "title"}</h3><p>The enabled providers responded without a playback source for this {target.episode ? "episode" : "title"}. Refresh sources or review another provider.</p><div className="mv-actions"><button type="button" className="mv-btn" onClick={() => setRefresh((value) => value + 1)}>Refresh sources</button><button type="button" className="mv-btn" onClick={onManageAddons}>Manage Add-ons</button></div></div>}
          {filtered.length > 0 && <>
            {!filtered.some(playable) && <div className="mv-source-status"><p>Sources were returned, but none use a transport supported by the native player yet.</p></div>}
            <div className="mv-watch-sources">
              {filtered.map((source, index) => {
                const supported = playable(source);
                const allowed = supported && (source.kind !== "p2p" || p2pEnabled);
                const key = sourceKey(source);
                const flagLabels = sourceFlagLabels(source, target);
                const technical = [source.resolution, ...(source.hdr ?? []), source.videoCodec, source.audioCodec ? source.audioCodec + (source.audioChannels ? " " + source.audioChannels : "") : source.audioChannels, source.size].filter(Boolean) as string[];
                const logo = providerLogo(source.providerKey);
                const content = <>
                  <div className="mv-watch-source-head">
                    <span className="mv-watch-provider-icon">{logo ? <img src={logo} alt="" /> : providerName(source.providerKey).slice(0, 1).toUpperCase()}</span>
                    <div className="mv-watch-source-title"><b>{source.provider || providerName(source.providerKey)}</b><small>{source.name}</small></div>
                    <span className="mv-watch-source-play">{allowed ? <Icon name="Play" size={18} /> : <span>{supported && source.kind === "p2p" ? "Enable P2P" : "Unsupported"}</span>}</span>
                  </div>
                  {technical.length > 0 && <div className="mv-watch-tags">{technical.map((item) => <span key={item}>{item}</span>)}</div>}
                  {flagLabels.length > 0 && <div className="mv-watch-flags">{flagLabels.map((label) => <span key={label}>{label}</span>)}</div>}
                  {source.detail && <p className="mv-watch-source-detail" dir="auto">{source.detail}</p>}
                  {(source.audioLanguages?.length || source.subtitleLanguages?.length) ? <div className="mv-watch-languages">{languageSummary("Audio", source.audioLanguages)}{languageSummary("Subtitles", source.subtitleLanguages)}</div> : null}
                  {!technical.length && !source.detail && <p className="mv-watch-source-detail">Technical details not reported by this provider.</p>}
                  <div className="mv-watch-source-meta"><span>{source.metadataSource === "player" ? "Confirmed by native player" : "Provider-reported"}</span><span>{transportLabel(source)}</span></div>
                </>;
                return allowed
                  ? <button type="button" className={"mv-watch-source" + (selectedKey === key ? " selected" : "")} key={key + ":" + index} aria-label={"Play " + source.name + " from " + (source.provider || providerName(source.providerKey)) + (source.resolution ? " " + source.resolution : "")} onClick={() => startPlayback(source)}>{content}</button>
                  : source.kind === "p2p"
                    ? <button type="button" className="mv-watch-source is-unsupported" key={key + ":" + index} aria-label={"Enable P2P playback for " + source.name} onClick={() => { setConsentError(""); setConsentOpen(true); }}>{content}</button>
                    : <div className="mv-watch-source is-unsupported" key={key + ":" + index} aria-disabled="true">{content}</div>;
              })}
            </div>
          </>}
        </div>
      </aside>
      {consentOpen && (
        <div className="mv-watch-consent-backdrop" role="presentation" onClick={() => { if (!consentBusy) setConsentOpen(false); }}>
          <div className="mv-watch-consent" role="dialog" aria-modal="true" aria-labelledby="p2p-consent-title" onClick={(event) => event.stopPropagation()}>
            <span className="mv-eyebrow">BitTorrent / P2P playback</span>
            <h2 id="p2p-consent-title">Enable permanent P2P playback on this device?</h2>
            <p>P2P lets Movirune stream authorized torrent sources directly from other peers. Please review this disclosure before enabling it:</p>
            <ul>
              <li>Movirune connects directly to peers, trackers or the DHT; no media is relayed through the Movirune account server.</li>
              <li>Other peers can see your IP address while you participate in a torrent.</li>
              <li>Media pieces download into the local app cache and may be uploaded to peers while a session is active.</li>
              <li>Storage budgets, free-space reserves and cleanup are managed in Settings &gt; Storage.</li>
              <li>Use P2P only for content you are authorized to access.</li>
            </ul>
            {consentError && <div className="mv-inline-error" role="alert">{consentError}</div>}
            <div className="mv-actions">
              <button type="button" className="mv-btn primary" disabled={consentBusy} onClick={() => void enableP2pPlayback()}>{consentBusy ? "Enabling…" : "Accept and enable P2P"}</button>
              <button type="button" className="mv-btn ghost" disabled={consentBusy} onClick={() => setConsentOpen(false)}>Cancel</button>
            </div>
            <p className="mv-muted">You can disable P2P and reset this consent at any time in Settings &gt; Streaming.</p>
          </div>
        </div>
      )}
    </div>
  );
}
