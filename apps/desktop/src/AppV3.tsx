import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  Accounts,
  AccountError,
  type Browse,
  type Chapter,
  type CommunityEntry,
  type DeviceSession,
  type ManifestCatalog,
  type ManifestInfo,
  type MediaRecord,
  type PersonCredit,
  type ProviderState,
  type PersonDetails,
  type PersonSearchResult,
  type Profile,
  type ProviderRegistry,
} from "@movirune/api-client";
import markUrl from "./mark.svg";
import portraitUrl from "./assets/sid-ali-kharef.webp";
import { nativeAccount } from "./nativeAccount";
import { loadGuest, persistGuest, ProfileStore, defaults, purgeAccount, type Guest, type LocalAddon, type LocalCollection, type LocalProgress } from "./local";
import { addonPlaybackSummary, addonSourceId, addonSupports, deleteAddonSecret, fetchAddonCatalog, fetchAddonMeta, fetchManifestNative, loadAddonConfig, normalizeManifestInput, saveAddonConfig, saveAddonSecret, testAddon, validateAddonConfig, type AddonCatalogResult, type AddonConfigValues, type AddonDiagnostic, type AddonMeta, type AddonVideo } from "./addonTransport";
import { Library } from "./Library";
import { createConnectBridge, useDesktopConnect } from "./connect";
import { HouseholdSection } from "./Household";
import { LibraryStats } from "./LibraryStats";
import { WatchPage, type WatchEpisode, type WatchTarget } from "./WatchPage";
import { canonicalMediaIdentity, isLiveChannelId } from "./mediaIdentity";
import { LoadingScreen } from "./LoadingScreen";
import { cachedDiscovery, discoveryKey, requestDiscovery, type DiscoveryData } from "./discoveryBroker";
import { railEdges, railStep, railTarget, reducedMotion } from "./railMotion";
import { FrameBudgetQueue } from "./frameBudget";
import { LiveTvPage } from "./LiveTvPage";
import { SmartFilterBar, FilterSegmented, FilterMenu } from "./SmartFilters";
import { CalendarPage, NotificationsPage } from "./CalendarNotifications";
import { matchEpgChannel, nowNext, type EpgData, type LiveChannel } from "./liveTv";
import { FloatingTrailer } from "./Trailer";
import { formatClock, remainingLabel, type TrailerRecord } from "./cinematic";
import { clearRecommendationCache, defaultControls, getRecommendations, historySignature, loadControls, saveControls, type RecommendationControls, type RecommendationShelves } from "./recommendations";
import { t } from "@movirune/i18n";
import type { FranchisePayload, NightRequestPayload, NightsPayload } from "@movirune/api-client";
import { applyAmbientPalette, clearAmbientPalette, getAmbientPalette } from "./ambient";
import {
  applyClientFilters,
  animeFormatOptions,
  buildDiscoverQueries,
  countActiveFilters,
  defaultDiscoverFilters as sharedDiscoverFilters,
  fallbackCollections,
  fallbackMoods,
  filterSearchSections,
  formatOptions,
  genreOptions,
  groupSearchPeople,
  groupSearchResults,
  languageOptions,
  sortOptions,
  type DiscoverFilters,
  type DiscoverType,
  type DiscoveryDefinition,
  type GroupedPeopleSection,
  type GroupedSection,
  type HomeResponse as DiscoveryHome,
  type RecommendationReason,
  type Shelf as DiscoveryShelf,
  type ShelfDescriptor as DiscoveryShelfDescriptor,
} from "@movirune/discovery";
import "./discovery.css";
import "./v3.css";
import "./smart-filters.css";

const browserEndpoint =
  import.meta.env.VITE_MOVIRUNE_API ||
  (typeof location !== "undefined" && location.hostname === "127.0.0.1" ? "http://127.0.0.1:18181" : "");
const languages = [
  ["en", "English"], ["fr", "Français"], ["ar", "العربية"], ["es", "Español"], ["it", "Italiano"],
  ["de", "Deutsch"], ["ja", "日本語"], ["ko", "한국어"], ["pt", "Português"], ["ru", "Русский"],
] as const;
const avatars = ["orbit", "ember", "aurora", "tide", "meadow", "violet"] as const;
const avatarModules = import.meta.glob("./assets/avatars/*.webp", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
const avatarCategories: Record<string, string> = { space: "Space", animals: "Animals", robots: "Robots", fantasy: "Fantasy", cartoon: "Cartoon", abstract: "Abstract", nature: "Nature", kids: "Kids" };
const avatarEntries = Object.entries(avatarModules).map(([path, url]) => {
  const id = path.split("/").pop()!.replace(".webp", "");
  return { id, url, category: avatarCategories[id.split("-")[0]] ?? "Abstract" };
}).sort((a, b) => a.id.localeCompare(b.id));
function avatarSrc(id?: string) { return avatarEntries.find((entry) => entry.id === id)?.url; }
function avatarLabel(id: string) { return id.split("-").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" "); }
type DiscoverTab = "for-you" | "movies" | "series" | "anime" | "upcoming";
type DiscoverViewFilters = DiscoverFilters & { tab: DiscoverTab };
const defaultDiscoverFilters: DiscoverViewFilters = { ...sharedDiscoverFilters, tab: "for-you" };
type Page = "Home" | "Discover" | "Search" | "Movies" | "Series" | "Anime" | "Calendar" | "Live TV" | "My Library" | "Add-ons" | "Notifications" | "Settings";
type LivePlayback = { channel: LiveChannel; channels: LiveChannel[]; sourceName: string; epg: EpgData | null; epgId: string | null };
const iconPaths: Record<string, string> = {
  Home: "M3 10L12 3l9 7v11h-6v-7H9v7H3z",
  Discover: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M16 8l-3 6-5 2 3-6z",
  Search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
  Movies: "M3 7l17-4 1 4-18 4v10h18V11H3zM8 6l3 3m3-4 3 3",
  Series: "M3 5h18v13H3zM8 21h8",
  Anime: "M12 3l1.5 4.5L18 9l-4.5 1.5L12 15l-1.5-4.5L6 9l4.5-1.5zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z",
  Panel: "M3 5h18v14H3zM9 5v14M17 9l-3 3 3 3",
  "Live TV": "M3 6h18v12H3zM8 21h8M12 18v3M8 10l3 2-3 2z",
  "My Library": "M4 5h3v14H4zM9 5h3v14H9zM14.5 5.5l3.8-.8 2.2 13.2-3.8 1z",
  "Add-ons": "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM17 14v6m-3-3h6",
  Settings: "M3 7h5m4 0h9M3 17h10m4 0h4M8 4h4v6H8zM13 14h4v6h-4z",
  Calendar: "M5 5h14v15H5zM8 3v4M16 3v4M5 10h14M9 14h2M13 14h2M9 17h2",
  Bell: "M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4",
  Play: "M7 5v14l12-7z",
  Heart: "M12 21s-7-4.5-9-9a5.5 5.5 0 0 1 9-6 5.5 5.5 0 0 1 9 6c-2 4.5-9 9-9 9z",
  Back: "M9 6l-6 6 6 6M3 12h13a5 5 0 0 1 5 5",
  Lock: "M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3",
  Plus: "M12 5v14M5 12h14",
  Close: "M6 6l12 12M18 6L6 18",
  Chevron: "M9 6l6 6-6 6",
  Check: "M5 12l4 4L19 6",
  Trash: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13",
  Info: "M12 8h.01M11 12h1v5h1M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0",
  More: "M5 12h.01M12 12h.01M19 12h.01",
  Nights: "M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z",
  User: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  Users: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  Clock: "M12 6v6l4 2M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0",
  Globe: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM2 12h20M12 2c3 3 4.5 6.5 4.5 10S15 19 12 22c-3-3-4.5-6.5-4.5-10S9 5 12 2z",
  ArrowLeft: "M19 12H5M12 19l-7-7 7-7",
  Bolt: "M13 2L3 14h7l-1 8 10-12h-7z",
  Smile: "M12 22a10 10 0 1 1 0-20 10 10 0 0 1 0 20zM8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01",
  Sliders: "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6",
};
function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={iconPaths[name] ?? iconPaths.Info} />
    </svg>
  );
}
const moodIcons: Record<string, string> = {
  "feel-good": "Heart",
  "mind-bending": "Discover",
  "dark-mysterious": "Nights",
  "adrenaline-rush": "Bolt",
  "emotional-stories": "Heart",
  "romantic-night": "Heart",
  "family-night": "Users",
  "laugh-out-loud": "Smile",
  "late-night-horror": "Nights",
  "epic-adventures": "Globe",
  "sci-fi-worlds": "Anime",
  "relaxing-evening": "Clock",
  "crime-investigation": "Search",
  "short-and-sweet": "Clock",
};
function artwork(path: string | undefined, size: "poster" | "wall" | "backdrop" | "logo" | "still" = "poster") {
  if (!path) return "";
  if (/^https:\/\//.test(path) && path.length <= 600 && !path.includes("@")) return path;
  if (!/^\/[A-Za-z0-9_-]+\.(jpg|png)$/.test(path)) return "";
  const key = size === "wall" ? "w185" : size === "poster" ? "w342" : size === "backdrop" || size === "still" ? "w1280" : "w500";
  return "https://image.tmdb.org/t/p/" + key + path;
}
function asMediaRecord(item: unknown): MediaRecord {
  return item as MediaRecord;
}
function reasonLabel(locale: string, reason?: RecommendationReason | null): string {
  if (!reason?.key) return "";
  const template = t(locale, "reason." + reason.key, { value: reason.value ?? "" });
  if (template === "reason." + reason.key) return reason.value ?? "";
  if (!reason.value && template.includes("{value}")) return template.replace(/\s*\{value\}/g, "").trim();
  return template;
}
function useAmbientBackdrop(url?: string) {
  useEffect(() => {
    if (!url) return;
    const control = new AbortController();
    let active = true;
    void getAmbientPalette(url, control.signal).then((palette) => {
      if (active && palette) applyAmbientPalette(url, palette);
    });
    return () => {
      active = false;
      control.abort();
      clearAmbientPalette(url);
    };
  }, [url]);
}

function shelfTitle(locale: string, titleKey: string, fallback: string, reason?: RecommendationReason): string {
  if (titleKey === "home.shelf.becauseWatched" && reason?.value) return t(locale, titleKey) + " " + reason.value;
  const translated = t(locale, titleKey);
  return translated === titleKey ? fallback : translated;
}
function dayDifference(date: string | undefined): number | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const target = Date.parse(date + "T00:00:00Z");
  if (!Number.isFinite(target)) return null;
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.ceil((target - today) / 86_400_000);
}
function CinematicBackdrop({ path, priority = false }: { path?: string; priority?: boolean }) {
  if (!path) return <div className="mv-backdrop mv-backdrop-empty" aria-hidden="true"><div className="mv-backdrop-shade" /></div>;
  return (
    <div className="mv-backdrop" aria-hidden="true">
      <img className="mv-backdrop-image" src={path} alt="" decoding="async" fetchPriority={priority ? "high" : "auto"} draggable={false} />
      <div className="mv-backdrop-shade" />
    </div>
  );
}

let graphicsCompatibility: Promise<boolean> | undefined;
function useGraphicsCompatibility() {
  const linuxNative = isTauri() && /Linux/i.test(navigator.userAgent);
  const [compatibility, setCompatibility] = useState(linuxNative);
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    // Keep the existing native graphics workaround; don't override the GPU
    // driver or renderer. Keep compositing work bounded on that path.
    graphicsCompatibility ??= invoke<{ graphics_compat?: string }>("diagnostics")
      .then(result => result.graphics_compat === "webkit-dmabuf-disabled", () => linuxNative);
    void graphicsCompatibility.then(mode => { if (active) setCompatibility(mode); });
    return () => { active = false; };
  }, [linuxNative]);
  return compatibility;
}
// Keep individual keystrokes inside this small component. Only the settled
// query reaches the application shell and triggers provider requests.
function SearchField({ value, onQuery, inputRef, placeholder = "Search movies, series or people…" }: { value: string; onQuery: (value: string) => void; inputRef: React.RefObject<HTMLInputElement>; placeholder?: string }) {
  const [draft, setDraft] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const composing = useRef(false);
  const lastCommitted = useRef(value);
  const commit = (next: string) => { lastCommitted.current = next; onQuery(next); };
  useLayoutEffect(() => {
    // A late parent echo must not replace newer characters or move the caret.
    if (value === lastCommitted.current) return;
    clearTimeout(timer.current);
    lastCommitted.current = value;
    setDraft(value);
  }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const update = (next: string) => {
    setDraft(next);
    clearTimeout(timer.current);
    if (composing.current) return;
    if (!next.trim()) commit(next);
    else timer.current = setTimeout(() => commit(next), 180);
  };
  return (
    <div className="mv-search-box" role="search">
      <Icon name="Search" size={22} />
      <input ref={inputRef} type="text" inputMode="search" value={draft} onChange={e => update(e.currentTarget.value)}
        onCompositionStart={() => { composing.current = true; clearTimeout(timer.current); }}
        onCompositionEnd={e => { composing.current = false; update(e.currentTarget.value); }}
        onKeyDown={e => { if (e.key === "Enter" && !composing.current) { clearTimeout(timer.current); commit(draft); } }}
        placeholder={placeholder} aria-label="Search movies, series and people" />
      <kbd>Ctrl K</kbd>
      {draft && <IconButton label="Clear search" title="Clear search" onClick={() => { composing.current = false; update(""); inputRef.current?.focus({ preventScroll: true }); }}><Icon name="Close" size={18} /></IconButton>}
    </div>
  );
}

function mediaKind(id: string): "tv" | "movie" {
  return id.startsWith("tmdb:tv:") ? "tv" : "movie";
}
function mediaNumber(id: string) {
  return Number(id.split(":")[2] ?? 0);
}


function errorMessage(error: unknown) {
  if (error instanceof AccountError) {
    const byCode: Record<string, string> = {
      invalid_manifest_url: "Enter a direct HTTPS manifest URL ending in /manifest.json.",
      invalid_manifest: "This manifest is missing required fields or uses unsupported capabilities.",
      manifest_too_large: "The manifest is larger than the 256 KB limit.",
      manifest_unreachable: "The provider manifest could not be reached by the account service. Check the URL and provider availability, then try again.",
      provider_disabled: "Enable the metadata provider for this profile first.",
      provider_unavailable: "The provider could not be reached. Check the provider URL and connection, then try again.",
      metadata_unconfigured: "Metadata is not configured on the account service yet.",
      metadata_timeout: "The metadata provider took too long to respond. Try again shortly.",
      unavailable: "The account service is temporarily unavailable. Try again shortly.",
      internal_error: "The account service encountered an error. Try again.",
      kids_content_blocked: "This content or action is not available in Kids mode. Ask a parent to leave Kids mode.",
    };
    if (error.code && byCode[error.code]) return byCode[error.code];
    if (error.code === "rate_limited") return "Too many requests. Wait a moment and try again.";
    if (error.status === 401) return "Invalid email or password, or the session expired. Sign in again.";
    return ({
      400: "The request was rejected because its input is invalid.",
      403: "Access was denied for this profile or operation.",
      404: "The requested manifest or resource was not found.",
      409: "This item already exists or conflicts with an existing change.",
      429: "Too many attempts. Please wait a moment and try again.",
      502: "The account service returned an unexpected response. Try again.",
      503: "The account service is temporarily unavailable.",
      504: "The request timed out. Check the provider URL and try again.",
      507: "Secure credential storage is unavailable. Check your system keyring.",
    } as Record<number, string>)[error.status] ?? "The request failed with status " + error.status + ". Check connectivity and try again.";
  }
  return error instanceof Error && error.message ? error.message : "Something went wrong. Check your connection and try again.";
}
type NightErrorInfo = { key: string; retryable: boolean };
function nightErrorInfo(error: unknown): NightErrorInfo {
  if (error instanceof AccountError) {
    if (error.code === "rate_limited" || error.status === 429) return { key: "nights.error.rate", retryable: true };
    if (error.code === "metadata_timeout" || error.status === 504) return { key: "nights.error.timeout", retryable: true };
    if (error.code === "provider_unavailable" || error.status === 502) return { key: "nights.error.provider", retryable: true };
    if (error.code === "metadata_unconfigured") return { key: "nights.error.unconfigured", retryable: false };
    if (error.code === "invalid_input" || error.status === 400) return { key: "nights.error.preferences", retryable: false };
    if (error.status === 401) return { key: "nights.error.auth", retryable: false };
    if (error.status === 404) return { key: "nights.error.profile", retryable: false };
    if (error.code === "kids_content_blocked" || error.code === "pin_required" || error.code === "provider_disabled" || error.status === 403) return { key: "nights.error.permission", retryable: false };
    if (error.status === 503) return { key: "nights.error.network", retryable: true };
    return { key: "nights.error", retryable: true };
  }
  if (error instanceof Error && error.name === "TimeoutError") return { key: "nights.error.timeout", retryable: true };
  if (error instanceof TypeError) return { key: "nights.error.network", retryable: true };
  return { key: "nights.error", retryable: true };
}
function useMediaQuery(query: string) {
  const [matches, set] = useState(() => typeof matchMedia === "function" && matchMedia(query).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const media = matchMedia(query);
    const update = () => set(media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, [query]);
  return matches;
}

type SessionState = { api: Accounts; account: string; current: string; profiles: Profile[] };

function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <div className={"mv-logo" + (compact ? " compact" : "")}>
      <img className="mv-logo-mark" src={markUrl} alt="" aria-hidden="true" />
      {!compact && <span>Movirune</span>}
    </div>
  );
}

function PageBackButton({ onClick, label = "Back" }: { onClick: () => void; label?: string }) {
  return <button type="button" className="mv-page-back" onClick={onClick} aria-label={label}><Icon name="Back" size={18} /><span>{label}</span></button>;
}

function IconButton({ label, onClick, children, className = "", disabled = false, title, type = "button", expanded }: {
  label: string; onClick?: React.MouseEventHandler<HTMLButtonElement>; children: React.ReactNode; className?: string; disabled?: boolean; title?: string; type?: "button" | "submit"; expanded?: boolean;
}) {
  return <button type={type} className={"mv-icon-btn " + className} aria-label={label} title={title ?? label} aria-expanded={expanded} disabled={disabled} onClick={onClick}>{children}</button>;
}

function ProfileAvatar({ id, name, className = "" }: { id?: string; name: string; className?: string }) {
  const src = avatarSrc(id);
  if (src) return <span className={"mv-profile-avatar mv-avatar-art " + className}><img src={src} alt="" /></span>;
  return <span className={"mv-profile-avatar avatar-" + (id || avatars[0]) + " " + className}>{name.slice(0, 1).toUpperCase()}</span>;
}

function PinInput({ value, onChange, label = "Profile PIN", autoFocus = false, disabled = false, onComplete, confirm = false }: {
  value: string; onChange: (value: string) => void; label?: string; autoFocus?: boolean; disabled?: boolean; onComplete?: (value: string) => void; confirm?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [revealed, setRevealed] = useState(false);
  const completed = useRef(false);
  useEffect(() => {
    if (!autoFocus) return;
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [autoFocus]);
  useEffect(() => {
    if (value.length < 4) { completed.current = false; return; }
    if (value.length === 4 && /^[0-9]{4}$/.test(value) && !completed.current) {
      completed.current = true;
      onComplete?.(value);
    }
  }, [value, onComplete]);
  const update = (raw: string) => onChange(raw.replace(/\D/g, "").slice(0, 4));
  return (
    <div className="mv-pin-field">
      <div className="mv-pin-head"><span>{label}{confirm ? " confirmation" : ""}</span><button type="button" className="mv-pin-reveal" onMouseDown={(event) => event.preventDefault()} onClick={() => { setRevealed((current) => !current); inputRef.current?.focus(); }} aria-pressed={revealed}>{revealed ? "Hide" : "Show"}</button></div>
      <div className="mv-pin-cells" onMouseDown={(event) => { if (event.target !== inputRef.current) { event.preventDefault(); inputRef.current?.focus(); } }}>
        <input
          ref={inputRef}
          className="mv-pin-real"
          type={revealed ? "text" : "password"}
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="one-time-code"
          aria-label={label + (confirm ? " confirmation" : "")}
          value={value}
          maxLength={4}
          disabled={disabled}
          onChange={(event) => update(event.currentTarget.value)}
          onPaste={(event) => { event.preventDefault(); update(event.clipboardData.getData("text")); }}
          onKeyDown={(event) => { if (event.key === " ") event.preventDefault(); }}
        />
        {[0, 1, 2, 3].map((index) => (
          <span key={index} className={"mv-pin-cell" + (value.length === index ? " active" : "") + (value.length > index ? " filled" : "")} aria-hidden="true">{value[index] ? (revealed ? value[index] : "•") : ""}</span>
        ))}
      </div>
    </div>
  );
}

function AvatarGallery({ selected, onSave, onClose }: { selected: string; onSave: (id: string) => void; onClose: () => void }) {
  const [category, setCategory] = useState("All");
  const [choice, setChoice] = useState(selected);
  const categories = useMemo(() => ["All", ...Array.from(new Set(avatarEntries.map((entry) => entry.category)))], []);
  const visible = category === "All" ? avatarEntries : avatarEntries.filter((entry) => entry.category === category);
  return (
    <Modal title="Choose avatar" onClose={onClose} wide footer={
      <>
        <div className="mv-dialog-footer-left" />
        <div className="mv-dialog-footer-right"><button type="button" className="mv-btn ghost" onClick={onClose}>Cancel</button><button type="button" className="mv-btn primary" disabled={!choice} onClick={() => onSave(choice)}>Save avatar</button></div>
      </>
    }>
      <div className="mv-avatar-gallery">
        <div className="mv-result-tabs">{categories.map((name) => <button type="button" key={name} className={category === name ? "active" : ""} onClick={() => setCategory(name)}>{name}</button>)}</div>
        <div className="mv-avatar-grid">{visible.map((entry) => <button type="button" key={entry.id} className={"mv-avatar-choice" + (choice === entry.id ? " selected" : "")} aria-label={avatarLabel(entry.id)} aria-pressed={choice === entry.id} title={avatarLabel(entry.id)} onClick={() => setChoice(entry.id)}><img loading="lazy" decoding="async" src={entry.url} alt="" /><span>{avatarLabel(entry.id)}</span></button>)}</div>
      </div>
    </Modal>
  );
}

const modalStack: symbol[] = [];
type ModalSize = "standard" | "addon" | "wide";
function Modal({ title, children, footer, onClose, size = "standard", wide = false }: { title: string; children: React.ReactNode; footer?: React.ReactNode; onClose: () => void; size?: ModalSize; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const id = useRef<symbol>(Symbol("modal"));
  useLayoutEffect(() => {
    const marker = id.current;
    modalStack.push(marker);
    const previous = document.activeElement as HTMLElement | null;
    const root = document.documentElement;
    const body = document.body;
    const main = document.getElementById("movirune-main");
    const locked = [
      { element: root, overflow: root.style.overflow, overflowY: root.style.overflowY },
      { element: body, overflow: body.style.overflow, overflowY: body.style.overflowY },
      ...(main ? [{ element: main, overflow: main.style.overflow, overflowY: main.style.overflowY }] : []),
    ];
    root.style.overflow = "hidden";
    body.style.overflow = "hidden";
    if (main) main.style.overflow = "hidden";
    const frame = requestAnimationFrame(() => {
      if (ref.current && !ref.current.contains(document.activeElement)) ref.current.focus();
    });
    const focusable = () => Array.from(ref.current?.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])') ?? []).filter((element) => element.getClientRects().length > 0);
    const key = (event: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== marker) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusable();
      if (!items.length) {
        event.preventDefault();
        ref.current?.focus();
        return;
      }
      const first = items[0], last = items[items.length - 1];
      const active = document.activeElement;
      if (!ref.current?.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", key);
      const index = modalStack.lastIndexOf(marker);
      if (index >= 0) modalStack.splice(index, 1);
      for (const item of locked) {
        item.element.style.overflow = item.overflow;
        item.element.style.overflowY = item.overflowY;
      }
      previous?.focus?.();
    };
  }, []);
  const target = typeof document !== "undefined" ? document.getElementById("root") ?? document.body : null;
  if (!target) return null;
  const className = "mv-dialog " + (size === "wide" || wide ? "wide" : size === "addon" ? "addon" : "standard");
  return createPortal(
    <div className="mv-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={className}>
        <header><h2>{title}</h2><IconButton label="Close dialog" title="Close" onClick={onClose}><Icon name="Close" size={18} /></IconButton></header>
        <div className="mv-dialog-body">{children}</div>
        {footer ? <footer className="mv-dialog-footer">{footer}</footer> : null}
      </section>
    </div>,
    target,
  );
}

// A shared viewport observer gates artwork requests. Native browser lazy
// loading can fetch several screens of nested shelves at once. Keep the card
// and its accessible controls laid out, but don't decode offscreen artwork.
let posterObserver: IntersectionObserver | undefined;
const observedPosters = new WeakMap<Element, (width: number) => void>();
const artworkReveals = new FrameBudgetQueue<Element>(3, callback => requestAnimationFrame(callback), frame => cancelAnimationFrame(frame));
function observePoster(node: HTMLImageElement, load: (width: number) => void) {
  if (typeof IntersectionObserver !== "function") { load(node.clientWidth); return () => {}; }
  posterObserver ??= new IntersectionObserver(entries => {
    for (const entry of entries) {
      const target = entry.target;
      if (!entry.isIntersecting) { artworkReveals.remove(target); continue; }
      const reveal = observedPosters.get(target);
      if (!reveal) continue;
      // Prefer the actual viewport over overscan without forcing layout.
      const rect = entry.boundingClientRect;
      const visible = rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth;
      const priority = (visible ? 1_000_000 : 0) - Math.abs(rect.top + rect.height / 2 - window.innerHeight / 2);
      artworkReveals.add(target, priority, () => {
        if (observedPosters.get(target) !== reveal || !target.isConnected) return;
        posterObserver?.unobserve(target);
        observedPosters.delete(target);
        reveal(rect.width);
      });
    }
  }, { rootMargin: "160px 80px" });
  observedPosters.set(node, load);
  posterObserver.observe(node);
  return () => { artworkReveals.remove(node); posterObserver?.unobserve(node); observedPosters.delete(node); };
}
function ViewportPosterImage({ src, compact }: { src: string; compact?: string }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const node = image.current;
    if (!node) return;
    // Imperative assignment avoids a React/Preact render for every arriving
    // poster, and the stable aspect ratio prevents image-driven layout shifts.
    node.removeAttribute("src");
    return observePoster(node, width => {
      // One URL per reveal avoids responsive-source reselection churn while
      // scrolling. Only validated TMDB relative artwork has a smaller variant.
      // Large and HiDPI cards retain the full size; no forced layout reads.
      const physicalWidth = width * (window.devicePixelRatio || 1);
      node.src = compact && compact !== src && physicalWidth > 0 && physicalWidth <= 185 ? compact : src;
    });
  }, [src, compact]);
  return <img ref={image} decoding="async" referrerPolicy="no-referrer" alt="" />;
}

const Poster = React.memo(function Poster({ media, onOpen, progress, saved = false, onToggleSaved, favorite = false, onToggleFavorite, onPlay, reason, onNotInterested, locale = "en", onFeedback, onResetFeedback }: {
  media: MediaRecord; onOpen: (m: MediaRecord) => void; progress?: number; saved?: boolean; onToggleSaved?: (id: string, media?: MediaRecord) => void; favorite?: boolean; onToggleFavorite?: (id: string, media?: MediaRecord) => void; onPlay?: (m: MediaRecord) => void; reason?: string; onNotInterested?: (id: string) => void; locale?: string; onFeedback?: (id: string, signal: "like" | "dislike" | "not_interested" | "hide") => Promise<void> | void; onResetFeedback?: () => void;
}) {
  const src = artwork(media.Poster);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [feedbackBusy, setFeedbackBusy] = useState(false);
  const send = async (signal: "like" | "dislike" | "not_interested" | "hide") => {
    if (!onFeedback || feedbackBusy) return;
    setFeedbackBusy(true);
    try { await onFeedback(media.id, signal); setFeedbackOpen(false); }
    finally { setFeedbackBusy(false); }
  };
  return (
    <>
    <article className="mv-poster">
      <div className="mv-poster-art">
        <button type="button" className="mv-poster-open" onClick={() => onOpen(media)} aria-label={"Open " + media.Name}>
          {src ? <ViewportPosterImage src={src} compact={artwork(media.Poster, "wall")} /> : <span className="mv-art-fallback"><Icon name="Movies" size={30} /></span>}
        </button>
        <div className="mv-poster-quick">
          {onPlay && <IconButton label={"Watch now " + media.Name} title="Watch now" className="mv-poster-quick-btn primary" onClick={() => onPlay(media)}><Icon name="Play" size={18} /></IconButton>}
          {onToggleSaved ? <IconButton label={(saved ? "Remove " : "Add ") + media.Name + (saved ? " from watchlist" : " to watchlist")} title={saved ? "Remove from watchlist" : "Add to watchlist"} className="mv-poster-quick-btn" onClick={() => onToggleSaved(media.id, media)}><Icon name={saved ? "Check" : "Plus"} size={18} /></IconButton> : onToggleFavorite ? <IconButton label={(favorite ? "Remove " : "Add ") + media.Name + (favorite ? " from favorites" : " to favorites")} title={favorite ? "Remove from favorites" : "Add to favorites"} className={"mv-poster-quick-btn" + (favorite ? " favorite" : "")} onClick={() => onToggleFavorite(media.id, media)}><Icon name="Heart" size={18} /></IconButton> : null}
          {onFeedback ? <IconButton label={t(locale, "home.feedback.menu", { title: media.Name })} title={t(locale, "home.feedback.menu", { title: media.Name })} className="mv-poster-quick-btn" onClick={() => setFeedbackOpen(true)}><Icon name="More" size={18} /></IconButton> : onNotInterested ? <IconButton label={"Not interested in " + media.Name} title="Not interested" className="mv-poster-quick-btn" onClick={() => onNotInterested(media.id)}><Icon name="Close" size={18} /></IconButton> : null}
        </div>
        {progress !== undefined && progress > 0 ? <span className="mv-progress"><span style={{ width: Math.min(100, progress) + "%" }} /></span> : null}
      </div>
      <button type="button" className="mv-poster-copy" onClick={() => onOpen(media)}>
        <b>{media.Name}</b>
        <small>{[media.Date?.slice(0, 4), media.Rating != null ? "★ " + media.Rating.toFixed(1) : media.Language].filter(Boolean).join(" · ") || "Details"}</small>
        {reason && <small className="mv-poster-reason">{reason}</small>}
      </button>
    </article>
    {feedbackOpen && (
      <Modal title={t(locale, "home.feedback.menu", { title: media.Name })} onClose={() => setFeedbackOpen(false)} footer={<div className="mv-dialog-footer-right"><button type="button" className="mv-btn ghost" onClick={() => { setFeedbackOpen(false); onResetFeedback?.(); }}>{t(locale, "home.feedback.reset")}</button><button type="button" className="mv-btn" onClick={() => setFeedbackOpen(false)}>Close</button></div>}>
        <div className="mv-form mv-feedback-menu">
          <p className="mv-muted">{reason || media.Name}</p>
          <div className="mv-actions">
            <button type="button" className="mv-btn" disabled={feedbackBusy} onClick={() => void send("like")}><Icon name="Heart" size={16} /> {t(locale, "home.feedback.like")}</button>
            <button type="button" className="mv-btn" disabled={feedbackBusy} onClick={() => void send("dislike")}>{t(locale, "home.feedback.dislike")}</button>
            <button type="button" className="mv-btn" disabled={feedbackBusy} onClick={() => void send("not_interested")}>{t(locale, "home.feedback.notInterested")}</button>
            <button type="button" className="mv-btn" disabled={feedbackBusy} onClick={() => void send("hide")}>{t(locale, "home.feedback.hide")}</button>
          </div>
        </div>
      </Modal>
    )}
    </>
  );
});

const SearchPoster = React.memo(function SearchPoster({ media, onOpen, saved = false, onToggleSaved }: { media: MediaRecord; onOpen: (m: MediaRecord) => void; saved?: boolean; onToggleSaved?: (id: string, media?: MediaRecord) => void }) {
  const src = artwork(media.Poster);
  const kind = media.id.startsWith("tmdb:tv:") ? (media.Anime ? "Anime Series" : "Series") : (media.Anime ? "Anime Film" : "Film");
  return (
    <article className="mv-poster mv-search-poster">
      <div className="mv-poster-art">
        <button type="button" className="mv-poster-open" onClick={() => onOpen(media)} aria-label={"Open " + media.Name}>
          {src ? <ViewportPosterImage src={src} compact={artwork(media.Poster, "wall")} /> : <span className="mv-art-fallback"><Icon name="Movies" size={30} /></span>}
        </button>
        <div className="mv-poster-quick">
          {onToggleSaved ? <IconButton label={(saved ? "Remove " : "Add ") + media.Name + (saved ? " from watchlist" : " to watchlist")} title={saved ? "Remove from watchlist" : "Add to watchlist"} className="mv-poster-quick-btn" onClick={() => onToggleSaved(media.id, media)}><Icon name={saved ? "Check" : "Plus"} size={18} /></IconButton> : null}
        </div>
      </div>
      <button type="button" className="mv-poster-copy" onClick={() => onOpen(media)}>
        <b>{media.Name}</b>
        <small>{[media.Date?.slice(0, 4), kind, media.Rating != null ? "★ " + media.Rating.toFixed(1) : null].filter(Boolean).join(" · ") || "Details"}</small>
      </button>
    </article>
  );
});

const ShelfViewContext = React.createContext("");
const shelfScrollPositions = new Map<string, number>();
function ContentShelf({ children, header, className = "", label = "shelf", memoryKey }: { children: React.ReactNode; header?: React.ReactNode; className?: string; label?: string; memoryKey?: string }) {
  const scope = React.useContext(ShelfViewContext);
  const scrollKey = scope && memoryKey ? JSON.stringify([scope, memoryKey]) : "";
  const track = useRef<HTMLDivElement>(null);
  const pendingScroll = useRef<number>();
  const pendingTimer = useRef<ReturnType<typeof setTimeout>>();
  const clearPending = useCallback(() => {
    pendingScroll.current = undefined;
    clearTimeout(pendingTimer.current);
  }, []);
  const [edges, setEdges] = useState({ start: true, end: false });
  const measuredEdges = useRef(edges);
  useLayoutEffect(() => {
    const node = track.current;
    if (!node) return;
    let frame = 0;
    const restored = scrollKey ? shelfScrollPositions.get(scrollKey) : undefined;
    if (restored !== undefined) {
      const maximum = Math.max(0, node.scrollWidth - node.clientWidth);
      const rtl = getComputedStyle(node).direction === "rtl";
      node.scrollLeft = (rtl ? -1 : 1) * Math.min(restored, maximum);
    }
    let lastOffset = Math.abs(node.scrollLeft);
    const measure = () => {
      frame = 0;
      lastOffset = Math.abs(node.scrollLeft);
      const next = railEdges(node.scrollLeft, node.clientWidth, node.scrollWidth);
      if (measuredEdges.current.start !== next.start || measuredEdges.current.end !== next.end) { measuredEdges.current = next; setEdges(next); }
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    measure();
    const remember = () => { lastOffset = Math.abs(node.scrollLeft); schedule(); };
    node.addEventListener("scroll", remember, { passive: true });
    const settled = () => {
      if (pendingScroll.current !== undefined && Math.abs(node.scrollLeft - pendingScroll.current) < 2) clearPending();
    };
    node.addEventListener("scrollend", settled, { passive: true });
    node.addEventListener("wheel", clearPending, { passive: true });
    node.addEventListener("pointerdown", clearPending, { passive: true });
    node.addEventListener("keydown", clearPending);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : undefined;
    observer?.observe(node);
    if (node.firstElementChild instanceof Element) observer?.observe(node.firstElementChild);
    const childrenObserver = typeof MutationObserver === "function" ? new MutationObserver(records => { if (records.some(record => record.attributeName === "dir")) clearPending(); schedule(); }) : undefined;
    childrenObserver?.observe(node, { childList: true });
    childrenObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ["dir"] });
    window.addEventListener("resize", schedule, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      if (scrollKey) {
        shelfScrollPositions.delete(scrollKey);
        shelfScrollPositions.set(scrollKey, lastOffset);
        while (shelfScrollPositions.size > 100) shelfScrollPositions.delete(shelfScrollPositions.keys().next().value!);
      }
      node.removeEventListener("scroll", remember);
      node.removeEventListener("scrollend", settled);
      node.removeEventListener("wheel", clearPending);
      node.removeEventListener("pointerdown", clearPending);
      node.removeEventListener("keydown", clearPending);
      clearPending();
      observer?.disconnect();
      childrenObserver?.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [clearPending, scrollKey]);
  const scroll = (direction: number) => {
    const node = track.current;
    if (!node) return;
    const first = node.firstElementChild as HTMLElement | null;
    const gap = parseFloat(getComputedStyle(node).columnGap || "16") || 16;
    const card = first?.getBoundingClientRect().width ?? 160;
    const amount = railStep(card, gap, node.clientWidth);
    const rtl = getComputedStyle(node).direction === "rtl";
    const max = Math.max(0, node.scrollWidth - node.clientWidth);
    // Queue against the requested endpoint, not a half-finished animation.
    // Native scrolling remains compositor-controlled; wheel/touch cancels the queue.
    const target = railTarget(node.scrollLeft, pendingScroll.current, direction, amount, max, rtl);
    clearTimeout(pendingTimer.current);
    pendingScroll.current = target;
    pendingTimer.current = setTimeout(clearPending, 1200);
    node.scrollTo({ left: target, behavior: reducedMotion() || node.closest(".mv-app.is-graphics-compat") ? "auto" : "smooth" });
  };
  // Edges are logical, including negative scrollLeft in RTL.
  const previousDisabled = edges.start;
  const nextDisabled = edges.end;
  const controls = <div className="mv-shelf-nav">
    <IconButton label={"Scroll " + label + " backward"} className="mv-rail-arrow previous" disabled={previousDisabled} onClick={() => scroll(-1)}><Icon name="Chevron" size={18} /></IconButton>
    <IconButton label={"Scroll " + label + " forward"} className="mv-rail-arrow next" disabled={nextDisabled} onClick={() => scroll(1)}><Icon name="Chevron" size={18} /></IconButton>
  </div>;
  return (
    <div className={"mv-rail-shell " + className}>
      {header ? <div className="mv-shelf-head">{header}{controls}</div> : controls}
      <div className={"mv-rail mv-rail-track " + className} ref={track}>{children}</div>
    </div>
  );
}

function SkeletonCards({ count = 8, shelf = false }: { count?: number; shelf?: boolean }) {
  return <div className={shelf ? "mv-rail-track mv-shelf-skeleton" : "mv-grid"} aria-hidden="true">{Array.from({ length: count }, (_, i) => <div key={i} className="mv-skeleton-card"><span /><span /><span /></div>)}</div>;
}

function useDiscovery(api: Accounts | undefined, profile: string | undefined, query: Browse | undefined) {
  const key = query ? discoveryKey(profile, query) : "";
  type Result = { client?: Accounts; key: string; data?: DiscoveryData; loading: boolean; error: string };
  const snapshot = (): Result => {
    const data = api && query ? cachedDiscovery(api, profile, query) : undefined;
    return { client: api, key, data, loading: Boolean(api && query && !data), error: "" };
  };
  const [state, set] = useState<Result>(snapshot);
  useEffect(() => {
    const next = snapshot();
    set(current => current.client === next.client && current.key === next.key && current.data === next.data && current.loading === next.loading && !current.error ? current : next);
    if (!api || !query || next.data) return;
    const control = new AbortController();
    requestDiscovery(api, profile, query, control.signal).then(
      (data) => { if (!control.signal.aborted) set({ client: api, key, loading: false, error: "", data }); },
      (error) => { if (!control.signal.aborted) set({ client: api, key, loading: false, error: errorMessage(error) }); },
    );
    return () => control.abort();
  }, [api, profile, key]);
  return state.client === api && state.key === key ? state : snapshot();
}

function AuthRequired({ title, description, onSignIn, local }: { title: string; description: string; onSignIn: () => void; local?: boolean }) {
  return (
    <div className="mv-page">
      <section className="mv-auth-required">
        <span className="mv-auth-required-mark"><Icon name="Lock" size={22} /></span>
        <h2>{title}</h2>
        <p>{description}</p>
        {local ? <p className="mv-muted">Local media and guest watch progress remain available on this device.</p> : null}
        <button className="mv-btn primary" onClick={onSignIn}>Sign in</button>
      </section>
    </div>
  );
}

// One newly visible rail per display frame keeps several intersection callbacks
// from mounting hundreds of poster controls in a single Preact update.
const shelfReveals = new Set<() => void>();
let shelfRevealFrame = 0;
function flushShelfReveal() {
  shelfRevealFrame = 0;
  const next = shelfReveals.values().next().value;
  if (next) { shelfReveals.delete(next); next(); }
  if (shelfReveals.size) shelfRevealFrame = requestAnimationFrame(flushShelfReveal);
}
function scheduleShelfReveal(reveal: () => void) {
  shelfReveals.add(reveal);
  if (!shelfRevealFrame) shelfRevealFrame = requestAnimationFrame(flushShelfReveal);
  return () => {
    shelfReveals.delete(reveal);
    if (!shelfReveals.size && shelfRevealFrame) { cancelAnimationFrame(shelfRevealFrame); shelfRevealFrame = 0; }
  };
}

function useNearShelf() {
  const row = useRef<HTMLElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near) return;
    if (typeof IntersectionObserver !== "function") { setNear(true); return; }
    let cancelReveal: (() => void) | undefined;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        cancelReveal?.();
        cancelReveal = scheduleShelfReveal(() => { observer.disconnect(); setNear(true); });
      } else { cancelReveal?.(); cancelReveal = undefined; }
    }, { root: document.getElementById("movirune-main"), rootMargin: "360px 0px" });
    if (row.current) observer.observe(row.current);
    return () => { observer.disconnect(); cancelReveal?.(); };
  }, [near]);
  return { row, near };
}

type MediaRowProps = {
  title: string; query?: Browse; api?: Accounts; profile?: string; onOpen: (m: MediaRecord) => void; onViewAll?: (title: string, query: Browse) => void; saved?: string[]; onToggleSaved?: (id: string, media?: MediaRecord) => void; items?: MediaRecord[]; reason?: string; onNotInterested?: (id: string) => void; itemReasons?: Record<string, string>; locale?: string; onFeedback?: (id: string, signal: "like" | "dislike" | "not_interested" | "hide") => Promise<void> | void; onResetFeedback?: () => void; onPlay?: (m: MediaRecord) => void; emptyLabel?: string;
};
const MediaRow = React.memo(function MediaRow({ title, query, api, profile, onOpen, onViewAll, saved = [], onToggleSaved, items: fixedItems, reason, onNotInterested, itemReasons, locale = "en", onFeedback, onResetFeedback, onPlay, emptyLabel }: MediaRowProps) {
  const { row, near } = useNearShelf();
  const { data, loading, error } = useDiscovery(api, profile, !fixedItems && near ? query : undefined);
  const items = fixedItems ?? data?.Items ?? [];
  return (
    <section ref={row} className="mv-row">
      {!near || (loading && !fixedItems) ? <><div className="mv-shelf-head standalone"><h2>{title}</h2>{reason && <p className="mv-muted mv-shelf-reason">{reason}</p>}{onViewAll && query && <button type="button" className="mv-view-all" onClick={() => onViewAll(title, query)}>View all</button>}</div><SkeletonCards count={6} shelf /></> : error && !fixedItems ? <><div className="mv-shelf-head standalone"><h2>{title}</h2></div><div className="mv-inline-error">{error}</div></> : items.length ? (
        <ContentShelf label={title} memoryKey={query ? discoveryKey(profile, query) : "recommendation:" + title} header={<div className="mv-shelf-title"><h2>{title}</h2>{reason && <p className="mv-muted mv-shelf-reason">{reason}</p>}{onViewAll && query && <button type="button" className="mv-view-all" onClick={() => onViewAll(title, query)}>View all</button>}</div>}>{items.map((m) => <Poster key={m.id} media={m} onOpen={onOpen} saved={saved.includes(m.id)} onToggleSaved={onToggleSaved} reason={itemReasons?.[m.id] ?? (m as MediaRecord & { _reason?: string })._reason} onNotInterested={onNotInterested} locale={locale} onFeedback={onFeedback} onResetFeedback={onResetFeedback} onPlay={onPlay} />)}</ContentShelf>
      ) : <><div className="mv-shelf-head standalone"><h2>{title}</h2></div><p className="mv-empty">{emptyLabel ?? "No titles available right now."}</p></>}
    </section>
  );
}, (previous, next) =>
  previous.title === next.title && previous.api === next.api && previous.profile === next.profile &&
  previous.onOpen === next.onOpen && previous.onViewAll === next.onViewAll && previous.saved === next.saved &&
  previous.onToggleSaved === next.onToggleSaved && previous.items === next.items && previous.reason === next.reason &&
  previous.onNotInterested === next.onNotInterested && previous.itemReasons === next.itemReasons && previous.locale === next.locale &&
  previous.onFeedback === next.onFeedback && previous.onResetFeedback === next.onResetFeedback && previous.onPlay === next.onPlay && previous.emptyLabel === next.emptyLabel &&
  (previous.query === next.query || (!!previous.query && !!next.query && discoveryKey(previous.profile, previous.query) === discoveryKey(next.profile, next.query)))
);

function Hero({ media, onDetails, onPlay, saved, onWatchlist }: {
  media?: MediaRecord; onDetails: () => void; onPlay: () => void; saved: boolean; onWatchlist: () => void;
}) {
  useAmbientBackdrop(media ? artwork(media.Poster || media.Backdrop, "poster") || undefined : undefined);
  if (!media) return <div className="mv-hero mv-hero-loading" aria-busy="true"><div className="mv-hero-skeleton"><span /><span /><span /></div></div>;
  const backdrop = artwork(media.Backdrop, "backdrop");
  return (
    <section className="mv-hero">
      <CinematicBackdrop key={media.id} path={backdrop} priority />
      <div className="mv-hero-copy">
        <span className="mv-eyebrow">{mediaKind(media.id) === "tv" ? "Series" : "Film"} · {media.Date?.slice(0, 4) || "Featured"}</span>
        {artwork(media.Logo, "logo") ? <><img className="mv-hero-logo" src={artwork(media.Logo, "logo")} alt={media.Name} /><h1 className="sr-only">{media.Name}</h1></> : <h1>{media.Name}</h1>}
        <div className="mv-meta">
          {media.Rating != null && <span className="mv-rating">★ {media.Rating.toFixed(1)} · TMDB</span>}
          {media.Runtime > 0 && <span>{media.Runtime} min</span>}
          {media.Language && <span>{media.Language.toUpperCase()}</span>}
          {(media.Genres ?? []).slice(0, 3).map((g) => <span key={g}>{g}</span>)}
        </div>
        {media.Overview && <p>{media.Overview}</p>}
        <div className="mv-actions">
          <button className="mv-btn primary" onClick={onPlay}><Icon name="Play" /> Watch now</button>
          <button className="mv-btn" onClick={onDetails}><Icon name="Info" /> View details</button>
          <button className={"mv-btn" + (saved ? " active" : "")} onClick={onWatchlist}><Icon name="Heart" /> {saved ? "In watchlist" : "Add to watchlist"}</button>
        </div>
      </div>
    </section>
  );
}

type HomeClientCache = { expires: number; data: DiscoveryHome };
type ShelfClientCache = { expires: number; data: DiscoveryShelf };
const homeClientCaches = new WeakMap<Accounts, Map<string, HomeClientCache>>();
const shelfClientCaches = new WeakMap<Accounts, Map<string, ShelfClientCache>>();
function homeCacheMap(api: Accounts): Map<string, HomeClientCache> {
  let map = homeClientCaches.get(api);
  if (!map) { map = new Map(); homeClientCaches.set(api, map); }
  return map;
}
function shelfCacheMap(api: Accounts): Map<string, ShelfClientCache> {
  let map = shelfClientCaches.get(api);
  if (!map) { map = new Map(); shelfClientCaches.set(api, map); }
  return map;
}
function readHomeCache(api: Accounts, key: string): DiscoveryHome | undefined {
  const map = homeCacheMap(api);
  const hit = map.get(key);
  if (!hit) return undefined;
  if (hit.expires <= Date.now()) { map.delete(key); return undefined; }
  return hit.data;
}
function writeHomeCache(api: Accounts, key: string, data: DiscoveryHome) {
  const map = homeCacheMap(api);
  map.delete(key);
  map.set(key, { expires: Date.now() + 60_000, data });
  while (map.size > 8) map.delete(map.keys().next().value!);
}
function readShelfCache(api: Accounts, key: string): DiscoveryShelf | undefined {
  const map = shelfCacheMap(api);
  const hit = map.get(key);
  if (!hit) return undefined;
  if (hit.expires <= Date.now()) { map.delete(key); return undefined; }
  return hit.data;
}
function writeShelfCache(api: Accounts, key: string, data: DiscoveryShelf) {
  const map = shelfCacheMap(api);
  map.delete(key);
  map.set(key, { expires: Date.now() + 120_000, data });
  while (map.size > 48) map.delete(map.keys().next().value!);
}
function invalidateHomeCaches(api: Accounts | undefined, profile: string | undefined) {
  if (!api || !profile) return;
  for (const map of [homeCacheMap(api), shelfCacheMap(api)]) {
    for (const key of map.keys()) if (key.startsWith(profile + "|")) map.delete(key);
  }
}

function useNearServerShelf() {
  const row = useRef<HTMLElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near) return;
    const node = row.current;
    if (!node || typeof IntersectionObserver !== "function") { setNear(true); return; }
    const root = document.getElementById("movirune-main");
    const bounds = root?.getBoundingClientRect();
    const rect = node.getBoundingClientRect();
    const margin = 64;
    if (bounds && rect.top <= bounds.bottom + margin && rect.bottom >= bounds.top - margin) { setNear(true); return; }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) { observer.disconnect(); setNear(true); }
    }, { root, rootMargin: margin + "px 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [near]);
  return { row, near };
}

function HomeHeroSkeleton() {
  return <div className="mv-hero mv-hero-loading" aria-busy="true"><div className="mv-hero-skeleton"><span /><span /><span /></div></div>;
}

function HomeHero({ items, saved, locale, onDetails, onPlay, onToggleSaved, reason }: {
  items: MediaRecord[]; saved: string[]; locale: string;
  onDetails: (media: MediaRecord) => void; onPlay: (media: MediaRecord) => void; onToggleSaved: (id: string, media?: MediaRecord) => void;
  reason?: RecommendationReason;
}) {
  const [slide, setSlide] = useState(0);
  const [held, setHeld] = useState(false);
  const [hidden, setHidden] = useState(false);
  const count = items.length;
  const index = count ? slide % count : 0;
  const item = items[index];
  useEffect(() => {
    if (count && slide >= count) setSlide(0);
  }, [count, slide]);
  useEffect(() => {
    const update = () => setHidden(document.hidden);
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  useEffect(() => {
    if (count < 2 || held || hidden) return;
    if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setTimeout(() => setSlide((current) => (current + 1) % count), 12_000);
    return () => window.clearTimeout(timer);
  }, [count, held, hidden, index]);
  useEffect(() => {
    if (count < 2) return;
    const next = items[(index + 1) % count];
    const url = artwork(next.Backdrop, "backdrop");
    if (!url) return;
    const preload = new Image();
    preload.src = url;
  }, [count, index, items]);
  const ambientArtwork = count ? artwork(items[index].Poster || items[index].Backdrop, "poster") || undefined : undefined;
  useAmbientBackdrop(ambientArtwork);
  if (!item) return <HomeHeroSkeleton />;
  const backdrop = artwork(item.Backdrop, "backdrop");
  const logo = artwork(item.Logo, "logo");
  const isSeries = item.id.startsWith("tmdb:tv:");
  const isSaved = saved.includes(item.id);
  const runtimeLabel = isSeries ? (item.Runtime > 0 ? item.Runtime + " min episodes" : "Series") : (item.Runtime > 0 ? item.Runtime + " min" : "");
  const unreleased = Boolean(item.Date && /^\d{4}-\d{2}-\d{2}$/.test(item.Date) && item.Date > new Date().toISOString().slice(0, 10));
  const go = (delta: number) => { setHeld(true); if (count > 1) setSlide((current) => (current + delta + count) % count); };
  return (
    <section className="mv-hero mv-home-hero" aria-label={item.Name}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onPointerDown={() => setHeld(true)}
      onFocusCapture={() => setHeld(true)}
      onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHeld(false); }}
      onKeyDown={(event) => {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          go(event.key === "ArrowRight" ? 1 : -1);
        }
      }}>
      <CinematicBackdrop key={item.id} path={backdrop} priority />
      <div className="mv-hero-copy">
        <span className="mv-eyebrow">{reason ? reasonLabel(locale, reason) : t(locale, "home.hero.featured")}</span>
        {logo ? <><img className="mv-hero-logo" src={logo} alt={item.Name} /><h1 className="sr-only">{item.Name}</h1></> : <h1>{item.Name}</h1>}
        <div className="mv-meta">
          <span>{isSeries ? "Series" : "Film"}</span>
          {item.Date && <span>{item.Date.slice(0, 4)}</span>}
          {item.Rating != null && <span className="mv-rating">★ {item.Rating.toFixed(1)}</span>}
          {runtimeLabel && <span>{runtimeLabel}</span>}
          {(item.Genres ?? []).slice(0, 3).map((genre) => <span key={genre}>{genre}</span>)}
        </div>
        {item.Overview && <p>{item.Overview}</p>}
        <div className="mv-actions">
          {unreleased ? (
            <button type="button" className="mv-btn primary" onClick={() => onDetails(item)}><Icon name="Info" /> {t(locale, "home.hero.moreDetails")}</button>
          ) : (
            <button type="button" className="mv-btn primary" onClick={() => onPlay(item)}><Icon name="Play" /> {t(locale, "home.hero.watchNow")}</button>
          )}
          {!unreleased && <button type="button" className="mv-btn" onClick={() => onDetails(item)}><Icon name="Info" /> {t(locale, "home.hero.moreDetails")}</button>}
          <button type="button" className={"mv-btn" + (isSaved ? " active" : "")} aria-pressed={isSaved} onClick={() => onToggleSaved(item.id, item)}><Icon name="Heart" /> {isSaved ? t(locale, "home.hero.inWatchlist") : t(locale, "home.hero.addWatchlist")}</button>
        </div>
        {count > 1 && (
          <div className="dots" role="tablist" aria-label={"Featured titles"}>
            {items.map((title, position) => (
              <button type="button" key={title.id} role="tab" aria-selected={position === index} aria-label={"Feature " + title.Name} onClick={() => { setHeld(true); setSlide(position); }} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function ColdStartPanel({ locale, onSave, onDismiss }: { locale: string; onSave: (prefs: { preferredGenres: string[]; preferredLanguages: string[] }) => Promise<void>; onDismiss: () => void }) {
  const [genres, setGenres] = useState<string[]>([]);
  const [languages, setLanguages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const toggle = (list: string[], value: string, set: (next: string[]) => void) => set(list.includes(value) ? list.filter((item) => item !== value) : [...list, value].slice(0, 8));
  return (
    <section className="mv-section mv-cold-start">
      <div className="mv-section-head"><div><h2>{t(locale, "home.coldStart.title")}</h2><p className="mv-muted">{t(locale, "home.coldStart.description")}</p></div></div>
      <div className="mv-cold-start-group"><h3>{t(locale, "home.coldStart.genres")}</h3><div className="mv-chip-row">{["Action", "Adventure", "Animation", "Comedy", "Crime", "Drama", "Family", "Fantasy", "Horror", "Mystery", "Romance", "Science Fiction", "Thriller"].map((genre) => <button type="button" key={genre} className={"mv-chip" + (genres.includes(genre) ? " active" : "")} aria-pressed={genres.includes(genre)} onClick={() => toggle(genres, genre, setGenres)}>{genre}</button>)}</div></div>
      <div className="mv-cold-start-group"><h3>{t(locale, "home.coldStart.languages")}</h3><div className="mv-chip-row">{languageOptions.slice(0, 10).map((language) => <button type="button" key={language.code} className={"mv-chip" + (languages.includes(language.code) ? " active" : "")} aria-pressed={languages.includes(language.code)} onClick={() => toggle(languages, language.code, setLanguages)}>{language.label}</button>)}</div></div>
      <div className="mv-actions"><button type="button" className="mv-btn primary" disabled={busy || (!genres.length && !languages.length)} onClick={() => { setBusy(true); void onSave({ preferredGenres: genres, preferredLanguages: languages }).finally(() => setBusy(false)); }}>{t(locale, "home.coldStart.save")}</button><button type="button" className="mv-btn ghost" onClick={onDismiss}>{t(locale, "home.coldStart.skip")}</button></div>
    </section>
  );
}

function UpcomingEpisodesShelf({ shelf, locale, onOpen }: { shelf: DiscoveryShelf; locale: string; onOpen: (media: MediaRecord) => void }) {
  const title = shelfTitle(locale, shelf.titleKey, shelf.title, shelf.reason);
  if (!shelf.items.length) return null;
  const upcoming = shelf.type === "upcoming_episodes";
  return (
    <section className="mv-row">
      <ContentShelf label={title} memoryKey={"upcoming:" + shelf.id} header={<div className="mv-shelf-title"><h2>{title}</h2></div>}>
        {shelf.items.map((raw) => {
          const item = asMediaRecord(raw);
          const episode = item.NextEpisode ?? item.LastEpisode ?? null;
          const days = dayDifference(episode?.Date);
          const art = artwork(item.Backdrop, "backdrop") || artwork(item.Poster, "poster");
          const episodeLabel = episode ? t(locale, "upcoming.episode", { season: episode.Season, episode: episode.Number }) : "";
          const timeLabel = days === null ? t(locale, "upcoming.dateUnknown") : days > 0 ? t(locale, "upcoming.daysRemaining", { count: days }) : t(locale, "upcoming.released", { date: episode?.Date ?? "" });
          return (
            <article className="mv-upcoming-card" key={item.id}>
              <button type="button" className="mv-upcoming-main" onClick={() => onOpen(item)} aria-label={"Open series " + item.Name}>
                <span className="mv-upcoming-art">
                  {art ? <img loading="lazy" decoding="async" src={art} alt="" /> : <span className="mv-art-fallback"><Icon name="Series" size={26} /></span>}
                  {upcoming && days !== null && days > 0 && <span className="mv-upcoming-badge">{t(locale, "upcoming.notPlayable")}</span>}
                </span>
                <b>{item.Name}</b>
                {episode && <small>{episodeLabel}{episode.Name ? " · " + episode.Name : ""}</small>}
                <small className="mv-upcoming-date">{timeLabel}</small>
              </button>
            </article>
          );
        })}
      </ContentShelf>
    </section>
  );
}

function HomeServerShelf({ api, profile, descriptor, language, locale, saved, onOpen, onPlay, onToggleSaved, onFeedback, onResetFeedback }: {
  api: Accounts; profile: string; descriptor: DiscoveryShelfDescriptor; language: string; locale: string; saved: string[];
  onOpen: (m: MediaRecord) => void; onPlay: (m: MediaRecord) => void; onToggleSaved: (id: string, m?: MediaRecord) => void;
  onFeedback: (id: string, signal: "like" | "dislike" | "not_interested" | "hide") => Promise<void>;
  onResetFeedback: () => void;
}) {
  const { row, near } = useNearServerShelf();
  const [shelf, setShelf] = useState<DiscoveryShelf>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const cacheKey = profile + "|" + language + "|" + locale + "|" + descriptor.id + "|1";
  useEffect(() => {
    if (!near || shelf || loading || error) return;
    const cached = readShelfCache(api, cacheKey);
    if (cached) { setShelf(cached); return; }
    const control = new AbortController();
    setLoading(true); setError("");
    api.homeShelf(profile, descriptor.id, { language, locale }, control.signal).then((response) => {
      if (control.signal.aborted) return;
      if (!response?.shelf || !Array.isArray(response.shelf.items)) throw new Error("Invalid shelf response");
      const shelfData = response.shelf as unknown as DiscoveryShelf;
      writeShelfCache(api, cacheKey, shelfData);
      setShelf(shelfData);
    }).catch((failure) => {
      if (!control.signal.aborted) setError(failure instanceof AccountError && failure.status === 503 ? t(locale, "home.error") : errorMessage(failure));
    }).finally(() => { if (!control.signal.aborted) setLoading(false); });
    return () => control.abort();
  }, [near, api, profile, descriptor.id, language, locale, cacheKey, retry]);
  const title = shelfTitle(locale, shelf?.titleKey ?? descriptor.titleKey, shelf?.title ?? descriptor.title, shelf?.reason ?? descriptor.reason);
  const reason = reasonLabel(locale, shelf?.reason ?? descriptor.reason);
  const itemReasons = useMemo(() => {
    if (!shelf?.itemReasons || !Object.keys(shelf.itemReasons).length) return undefined;
    const map: Record<string, string> = {};
    for (const [id, itemReason] of Object.entries(shelf.itemReasons)) { const label = reasonLabel(locale, itemReason); if (label) map[id] = label; }
    return map;
  }, [shelf?.itemReasons, locale]);
  const send = useCallback(async (id: string, signal: "like" | "dislike" | "not_interested" | "hide") => {
    await onFeedback(id, signal);
    if (signal !== "like") setShelf((current) => current ? { ...current, items: current.items.filter((item) => item.id !== id) } : current);
  }, [onFeedback]);
  if (descriptor.type === "continue_watching") return null;
  if (!near || (loading && !shelf) || (!shelf && !error)) {
    return <section ref={row} className="mv-row"><div className="mv-shelf-head standalone"><h2>{title}</h2>{reason && <p className="mv-muted mv-shelf-reason">{reason}</p>}</div><SkeletonCards count={6} shelf /></section>;
  }
  if (error && !shelf) {
    return <section ref={row} className="mv-row"><div className="mv-shelf-head standalone"><h2>{title}</h2></div><div className="mv-inline-error" role="alert">{error} <button type="button" className="mv-btn compact" onClick={() => { setError(""); setRetry((value) => value + 1); }}>{t(locale, "home.retry")}</button></div></section>;
  }
  if (!shelf || !shelf.items.length) return null;
  if (shelf.type === "upcoming_episodes" || shelf.type === "recent_episodes") {
    return <div ref={row as unknown as React.RefObject<HTMLDivElement>}><UpcomingEpisodesShelf shelf={shelf} locale={locale} onOpen={onOpen} /></div>;
  }
  const items = shelf.items.map(asMediaRecord);
  return (
    <section ref={row} className="mv-row">
      <ContentShelf label={title} memoryKey={"home-shelf:" + shelf.id} header={<div className="mv-shelf-title"><h2>{title}</h2>{reason && <p className="mv-muted mv-shelf-reason">{reason}</p>}</div>}>
        {items.map((media) => <Poster key={media.id} media={media} onOpen={onOpen} onPlay={onPlay} saved={saved.includes(media.id)} onToggleSaved={onToggleSaved} reason={itemReasons?.[media.id]} locale={locale} onFeedback={send} onResetFeedback={onResetFeedback} />)}
      </ContentShelf>
    </section>
  );
}

function ProfileHome({ api, profile, language, locale, saved, onOpen, onPlay, onToggleSaved, onFeedback, onResetFeedback, onSavePreferences, continueSection, fallback, onUnavailable, banner }: {
  api: Accounts; profile: string; language: string; locale: string; saved: string[];
  onOpen: (media: MediaRecord) => void; onPlay: (media: MediaRecord) => void; onToggleSaved: (id: string, media?: MediaRecord) => void;
  onFeedback: (id: string, signal: "like" | "dislike" | "not_interested" | "hide") => Promise<void>;
  onResetFeedback: () => void;
  onSavePreferences: (prefs: { preferredGenres: string[]; preferredLanguages: string[] }) => Promise<void>;
  continueSection: React.ReactNode;
  fallback: React.ReactNode;
  banner?: React.ReactNode;
  onUnavailable?: () => void;
}) {
  const [home, setHome] = useState<DiscoveryHome>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [coldDismissed, setColdDismissed] = useState(false);
  const onUnavailableRef = useRef(onUnavailable);
  onUnavailableRef.current = onUnavailable;
  const cacheKey = profile + "|" + language + "|" + locale;
  useEffect(() => {
    let active = true;
    const control = new AbortController();
    if (retry === 0) {
      const cached = readHomeCache(api, cacheKey);
      if (cached) { setHome(cached); setLoading(false); setError(""); return () => control.abort(); }
    }
    setLoading(true); setError("");
    api.home(profile, { language, locale }, control.signal).then((data) => {
      if (!active || control.signal.aborted) return;
      if (!data || !Array.isArray(data.shelves) || !Array.isArray(data.featured)) throw new Error("Invalid home response");
      writeHomeCache(api, cacheKey, data);
      setHome(data); setLoading(false);
    }).catch((failure) => {
      if (!active || control.signal.aborted) return;
      setError(errorMessage(failure)); setLoading(false);
      onUnavailableRef.current?.();
    });
    return () => { active = false; control.abort(); };
  }, [api, profile, language, locale, cacheKey, retry]);
  if (error && !home) return <>{fallback}</>;
  if (loading && !home) {
    return <div className="mv-home-loading">{<HomeHeroSkeleton />}{continueSection}<section className="mv-row"><div className="mv-shelf-head standalone"><h2>{t(locale, "home.shelf.recommended")}</h2></div><SkeletonCards count={6} shelf /></section></div>;
  }
  if (!home) return <>{fallback}</>;
  const featured = (home.featured.length ? home.featured : home.hero ? [home.hero] : []).map(asMediaRecord);
  return (
    <div className="mv-home-page">
      <HomeHero items={featured} saved={saved} locale={locale} onDetails={onOpen} onPlay={onPlay} onToggleSaved={onToggleSaved} reason={home.heroReason} />
      {home.coldStart && !coldDismissed && <ColdStartPanel locale={locale} onDismiss={() => setColdDismissed(true)} onSave={async (prefs) => {
        await onSavePreferences(prefs);
        invalidateHomeCaches(api, profile);
        setHome(undefined); setRetry((value) => value + 1);
      }} />}
      {banner}
      {continueSection}
      {home.shelves.filter((descriptor) => descriptor.id !== "continue-watching").map((descriptor) => (
        <HomeServerShelf key={descriptor.id + ":" + descriptor.titleKey} api={api} profile={profile} descriptor={descriptor} language={language} locale={locale} saved={saved} onOpen={onOpen} onPlay={onPlay} onToggleSaved={onToggleSaved} onFeedback={onFeedback} onResetFeedback={onResetFeedback} />
      ))}
    </div>
  );
}

function EpisodeCard({ media, episode, progress, onWatch, onToggleWatched }: {
  media: MediaRecord; episode: Chapter; progress?: { position: number; duration: number; completed: boolean };
  onWatch: (episode: Chapter) => void; onToggleWatched: () => void;
}) {
  const still = artwork(episode.Still, "still");
  const watched = Boolean(progress?.completed);
  const percent = progress && progress.duration > 0 ? Math.max(0, Math.min(100, progress.position / progress.duration * 100)) : 0;
  const actionLabel = watched ? "Watched" : progress && progress.position > 0 ? "Resume watching" : "Watch now";
  return (
    <article className={"mv-episode-card" + (watched ? " watched" : "")}>
      <button type="button" className="mv-episode-open" onClick={() => onWatch(episode)} aria-label={actionLabel + ": " + media.Name + " S" + episode.Season + " E" + episode.Number + " " + (episode.Name || "episode")}>
        <span className="mv-episode-media">
          {still ? <img loading="lazy" decoding="async" src={still} alt="" referrerPolicy="no-referrer" /> : <span className="mv-art-fallback"><span>S{episode.Season} E{episode.Number}</span></span>}
          <span className="mv-episode-fade" aria-hidden="true" />
          {watched && <span className="mv-episode-watched-badge"><Icon name="Check" size={13} /> Watched</span>}
          {progress && !watched && progress.position > 0 && <span className="mv-episode-progress" aria-hidden="true"><span style={{ width: percent + "%" }} /></span>}
        </span>
        <span className="mv-episode-info">
          <span className="mv-episode-kicker">S{episode.Season} E{episode.Number}{episode.Rating ? " · ★ " + episode.Rating.toFixed(1) + " TMDB" : ""}{episode.Date ? " · " + episode.Date : ""}{episode.Runtime > 0 ? " · " + episode.Runtime + " min" : ""}</span>
          <b>{episode.Name || "Untitled episode"}</b>
          {episode.Overview && <span className="mv-episode-overview">{episode.Overview}</span>}
          {progress && !watched && progress.position > 0 && <span className="mv-episode-resume">Resume at {formatClock(progress.position)}</span>}
        </span>
      </button>
      <button type="button" className="mv-episode-watched-toggle" aria-label={(watched ? "Mark unwatched: " : "Mark watched: ") + media.Name + " S" + episode.Season + " E" + episode.Number} onClick={onToggleWatched}>
        <Icon name="Check" size={14} /><span>{watched ? "Mark unwatched" : "Mark watched"}</span>
      </button>
    </article>
  );
}

function DetailsView({ api, profile, id, initial, history, saved, favorites, onToggleSaved, onToggleFavorite, onEpisodeProgress, onWatch, onClose, onBack, onPerson, onOpenRelated, onPlayTrailer, language = "en", locale = "en" }: {
  api: Accounts; profile?: string; id: string; initial?: MediaRecord; history: Map<string, { position: number; duration: number; completed: boolean; series?: string }>;
  saved: string[]; onToggleSaved: (id: string, media?: MediaRecord) => void; favorites: string[]; onToggleFavorite: (id: string, media?: MediaRecord) => void; onEpisodeProgress?: (id: string, entry: LocalProgress | null) => void; onWatch?: (target: WatchTarget) => void; onClose: () => void; onBack?: () => void;
  onOpenRelated?: (id: string) => void; onPlayTrailer?: (trailer: TrailerRecord, trailers: TrailerRecord[], title: string) => void;
  onPerson?: (id: string, name?: string, profile?: string) => void;
  language?: string;
  locale?: string;
}) {
  const kind = mediaKind(id);
  const detailsQuery: Browse = { kind, feed: "details", id: mediaNumber(id), page: 1, language };
  const discover = (query: Browse, signal: AbortSignal) => profile ? api.discovery(profile, query, signal) : api.publicDiscovery(query, signal);
  const { data, loading, error } = useDiscovery(api, profile, detailsQuery);
  const media = data?.Items[0] ?? (loading ? initial : undefined);
  useAmbientBackdrop(media ? artwork(media.Poster || media.Backdrop, "poster") || undefined : undefined);
  const [franchise, setFranchise] = useState<FranchisePayload | null>(null);
  const [franchiseLoading, setFranchiseLoading] = useState(false);
  const [franchiseError, setFranchiseError] = useState("");
  const [franchiseRetry, setFranchiseRetry] = useState(0);
  const [season, setSeason] = useState<number>();
  const [seasonItems, setSeasonItems] = useState<MediaRecord[]>([]);
  const [seasonLoading, setSeasonLoading] = useState(false);
  const [seasonError, setSeasonError] = useState("");
  const [seasonReload, setSeasonReload] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [episodeView, setEpisodeView] = useState<"shelf" | "list">("shelf");
  const [episodeLimit, setEpisodeLimit] = useState(24);
  const episodeShelfRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setSeason(undefined);
    setSeasonItems([]);
    setSeasonError("");
    setExpanded(false);
    setEpisodeView("shelf");
  }, [id]);
  const collectionId = media?.Collection?.id;
  useEffect(() => {
    setFranchise(null);
    setFranchiseError("");
    if (!collectionId) { setFranchiseLoading(false); return; }
    const control = new AbortController();
    setFranchiseLoading(true);
    const request = profile ? api.franchise(profile, collectionId, { language }, control.signal) : api.publicFranchise(collectionId, { language }, control.signal);
    request.then((value) => {
      if (control.signal.aborted) return;
      setFranchise(value);
      setFranchiseLoading(false);
    }, (failure) => {
      if (control.signal.aborted) return;
      setFranchiseError(errorMessage(failure));
      setFranchiseLoading(false);
    });
    return () => control.abort();
  }, [api, profile, collectionId, language, franchiseRetry]);
  useEffect(() => {
    const seasons = media?.Seasons ?? [];
    if (!media || kind !== "tv" || !seasons.length || season !== undefined) return;
    const inProgress = Array.from(history.entries()).find(([key, value]) => key.startsWith(id + ":s") && !value.completed && value.position > 0);
    if (inProgress) {
      const match = /^tmdb:tv:[^:]+:s(\d+):e\d+$/.exec(inProgress[0]);
      const seasonNumber = match ? Number(match[1]) : NaN;
      if (Number.isFinite(seasonNumber) && seasons.some((item) => item.Season === seasonNumber)) {
        setSeason(seasonNumber);
        return;
      }
    }
    const first = seasons.find((s) => s.Season > 0) ?? seasons.find((s) => s.Season >= 0);
    if (first) setSeason(first.Season);
  }, [media?.id, season, history, id, kind]);
  useEffect(() => {
    if (!season && season !== 0) return;
    const control = new AbortController();
    setEpisodeLimit(24);
    setSeasonLoading(true);
    setSeasonError("");
    discover({ kind: "tv", feed: "details", id: mediaNumber(id), season, page: 1, language }, control.signal).then(
      (result) => {
        if (control.signal.aborted) return;
        setSeasonItems(result.Items[0]?.Episodes ? [{ ...result.Items[0] }] : []);
        setSeasonLoading(false);
      },
      (failure) => {
        if (control.signal.aborted) return;
        setSeasonItems([]);
        setSeasonError(errorMessage(failure));
        setSeasonLoading(false);
      },
    );
    return () => control.abort();
  }, [season, id, api, profile, language, seasonReload]);
  const seasons = media?.Seasons ?? [];
  const selectedSeasonInfo = seasons.find((item) => item.Season === season);
  function chooseSeason(value: number) {
    if (value === season) return;
    setSeason(value);
  }
  function moveSeasonFocus(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? seasons.length - 1 : event.key === "ArrowRight" ? Math.min(seasons.length - 1, index + 1) : Math.max(0, index - 1);
    if (next < 0 || next >= seasons.length) return;
    chooseSeason(seasons[next].Season);
    const sibling = event.currentTarget.parentElement?.children.item(next) as HTMLElement | null;
    sibling?.focus();
  }
  function scrollEpisodeShelf(direction: 1 | -1) {
    const node = episodeShelfRef.current;
    if (!node) return;
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    node.scrollBy({ left: direction * Math.max(340, node.clientWidth * 0.82), behavior: reduce ? "auto" : "smooth" });
  }
  function watchTarget(episode?: Chapter): WatchTarget | undefined {
    if (!media) return undefined;
    if (kind === "tv" && !episode) return undefined;
    const ep = episode ? {
      season: episode.Season, number: episode.Number, title: episode.Name || "Episode " + episode.Number, id: episode.ID !== undefined ? String(episode.ID) : undefined,
      overview: episode.Overview || undefined, still: artwork(episode.Still, "still") || undefined,
      runtime: episode.Runtime > 0 ? episode.Runtime : undefined, date: episode.Date || undefined, rating: episode.Rating ?? null,
    } : undefined;
    const seasonEpisodes = (seasonItems[0]?.Episodes ?? []).map((item) => ({
      season: item.Season, number: item.Number, title: item.Name || "Episode " + item.Number,
      id: item.ID !== undefined ? String(item.ID) : undefined, overview: item.Overview || undefined,
      still: artwork(item.Still, "still") || undefined,
      runtime: item.Runtime > 0 ? item.Runtime : undefined, date: item.Date || undefined, rating: item.Rating ?? null,
    }));
    return {
      key: ep ? id + ":s" + ep.season + ":e" + ep.number : id, sourceKind: "tmdb", mediaId: id, mediaType: kind === "tv" ? "series" : "movie",
      title: media.Name, overview: media.Overview, logo: artwork(media.Logo, "logo") || undefined, backdrop: artwork(media.Backdrop, "backdrop") || undefined,
      originalLanguage: media.Language || undefined, anime: Boolean(media.Anime), imdbId: media.IMDB || undefined, episode: ep,
      ...(seasonEpisodes.length ? { episodes: seasonEpisodes } : {}), ...(season !== undefined ? { season } : {}),
    };
  }
  function openEpisode(episode: Chapter) {
    const target = watchTarget(episode);
    if (target) onWatch?.(target);
  }
  function toggleEpisodeWatched(episode: Chapter) {
    if (!onEpisodeProgress || !media) return;
    const epId = id + ":s" + episode.Season + ":e" + episode.Number;
    const p = history.get(epId);
    const runtime = episode.Runtime > 0 ? episode.Runtime * 60 : 3600;
    onEpisodeProgress(epId, p?.completed ? null : { name: media.Name + " S" + episode.Season + "E" + episode.Number, position: runtime, duration: runtime, completed: true });
  }
  const episodes = seasonItems[0]?.Episodes ?? [];
  const isReleased = (episode: Chapter) => {
    if (!episode.Date) return true;
    const ts = Date.parse(episode.Date);
    return !Number.isFinite(ts) || ts <= Date.now();
  };
  const nextUpcomingIndex = episodes.findIndex((episode) => !isReleased(episode));
  const browseEpisodes = nextUpcomingIndex >= 0 ? episodes.slice(0, nextUpcomingIndex + 1) : episodes;
  const heroEpisode = kind === "tv"
    ? (episodes.find((episode) => {
        const progress = history.get(id + ":s" + episode.Season + ":e" + episode.Number);
        return Boolean(progress && !progress.completed && progress.position > 0 && isReleased(episode));
      }) ?? episodes.find((episode) => isReleased(episode) && !history.get(id + ":s" + episode.Season + ":e" + episode.Number)?.completed)
      ?? episodes.find(isReleased)
      ?? episodes[0])
    : undefined;
  const heroProgressKey = heroEpisode ? id + ":s" + heroEpisode.Season + ":e" + heroEpisode.Number : id;
  const heroProgress = history.get(heroProgressKey);
  if (loading && !media) return <div className="mv-detail-page"><PageBackButton onClick={onClose ?? onBack ?? (() => undefined)} /><div className="mv-detail-hero mv-detail-loading-hero"><div className="mv-hero-copy"><span className="mv-skeleton-line short" /><span className="mv-skeleton-line title" /><span className="mv-skeleton-line" /><div className="mv-skeleton-actions"><span /><span /><span /></div></div></div><section className="mv-section"><SkeletonCards count={8} /></section></div>;
  if (error || !media) return <div className="mv-detail-page"><button className="mv-btn" onClick={onClose ?? onBack}><Icon name="Back" /> Back</button><div className="mv-empty-state"><h2>Could not load title</h2><p>{error || "This title is no longer available."}</p></div></div>;
  const backdrop = artwork(media.Backdrop, "backdrop");
  const visibleEpisodes = browseEpisodes.slice(0, episodeLimit);
  const selectedSeasonLabel = selectedSeasonInfo?.Name || (season === 0 ? "Specials" : season !== undefined ? "Season " + season : "Episodes");
  return (
    <div className="mv-detail-page">
      <PageBackButton onClick={onClose ?? onBack ?? (() => undefined)} />
      <section className="mv-detail-hero">
        <CinematicBackdrop path={backdrop} priority />
        <div className="mv-hero-copy">
          <span className="mv-eyebrow">{kind === "tv" ? "Series" : "Film"}</span>
          {artwork(media.Logo, "logo") ? <><img className="mv-hero-logo" src={artwork(media.Logo, "logo")} alt={media.Name} /><h1 className="sr-only">{media.Name}</h1></> : <h1>{media.Name}</h1>}
          <div className="mv-meta">
            {media.Date && <span>{media.Date}</span>}
            {media.Rating != null && <span className="mv-rating">★ {media.Rating.toFixed(1)} · TMDB</span>}
            {media.Runtime > 0 && <span>{media.Runtime} min</span>}
            {media.Language && <span>{media.Language.toUpperCase()}</span>}
            {(media.Genres ?? []).map((g) => <span key={g}>{g}</span>)}
          </div>
          <p className={expanded ? "" : "clamped"}>{media.Overview}</p>
          {media.Overview?.length > 240 && <button className="mv-link" onClick={() => setExpanded(!expanded)}>{expanded ? "Show less" : "Read more"}</button>}
          <div className="mv-actions">
            <button className="mv-btn primary" onClick={() => { const target = watchTarget(heroEpisode); if (target) onWatch?.(target); }}><Icon name="Play" /> {heroProgress && !heroProgress.completed && heroProgress.position > 0 ? "Resume watching" : "Watch now"}</button>
            <button className={"mv-btn" + (saved.includes(id) ? " active" : "")} onClick={() => onToggleSaved(id, media)}><Icon name="Plus" /> {saved.includes(id) ? "In watchlist" : "Add to watchlist"}</button>
            <button className={"mv-btn" + (favorites.includes(id) ? " active" : "")} onClick={() => onToggleFavorite(id, media)}><Icon name="Heart" /> {favorites.includes(id) ? "Favorited" : "Favorite"}</button>
          </div>
        </div>
      </section>
      {loading && <section className="mv-section mv-detail-progressive"><div className="mv-section-head"><h2>More details</h2></div><SkeletonCards count={8} /></section>}
      {kind === "tv" && media.Seasons?.length ? (
        <>
          <section className="mv-section mv-season-section" aria-label="Seasons">
            <div className="mv-section-head">
              <h2>Seasons{seasons.length ? " · " + seasons.length : ""}</h2>
              {seasons.length > 12 && <label className="mv-field inline mv-season-select">Jump to season<select aria-label="Season selector" value={season ?? 0} onChange={(event) => chooseSeason(Number(event.currentTarget.value))}>{seasons.map((item) => <option key={item.Season} value={item.Season}>{item.Name || (item.Season === 0 ? "Specials" : "Season " + item.Season)}{item.EpisodeCount ? " · " + item.EpisodeCount + " episodes" : ""}{item.Date ? " · " + item.Date.slice(0, 4) : ""}</option>)}</select></label>}
            </div>
            <div className="mv-season-shelf" role="listbox" aria-label="Select season" aria-orientation="horizontal">
              {seasons.map((item, index) => {
                const selected = item.Season === season;
                const poster = artwork(item.Poster, "poster");
                const name = item.Name || (item.Season === 0 ? "Specials" : "Season " + item.Season);
                return (
                  <button type="button" role="option" aria-selected={selected} tabIndex={selected || (season === undefined && index === 0) ? 0 : -1} key={item.Season} className={"mv-season-card" + (selected ? " selected" : "")} onClick={() => chooseSeason(item.Season)} onKeyDown={(event) => moveSeasonFocus(event, index)} title={name}>
                    <span className="mv-season-poster">
                      {poster ? <img loading="lazy" decoding="async" src={poster} alt="" referrerPolicy="no-referrer" /> : <span className="mv-season-poster-fallback" aria-hidden="true"><Icon name="Series" size={24} /><small>{item.Season === 0 ? "S0" : "S" + item.Season}</small></span>}
                      {selected && <span className="mv-season-selected" aria-hidden="true"><Icon name="Check" size={14} /></span>}
                    </span>
                    <b>{name}</b>
                    <small>{item.EpisodeCount ? item.EpisodeCount + " episode" + (item.EpisodeCount === 1 ? "" : "s") : "Episode count unavailable"}{item.Date ? " · " + item.Date.slice(0, 4) : ""}</small>
                  </button>
                );
              })}
            </div>
          </section>
          <section className="mv-section mv-episodes-section" aria-label="Episodes">
            <div className="mv-section-head">
              <div><h2>Episodes{browseEpisodes.length ? " · " + browseEpisodes.length : ""}</h2><span className="mv-section-note">{selectedSeasonLabel}{selectedSeasonInfo?.Date ? " · " + selectedSeasonInfo.Date.slice(0, 4) : ""}{nextUpcomingIndex >= 0 ? " · showing next upcoming episode" : ""}</span></div>
              <div className="mv-episode-tools">
                <button type="button" className="mv-btn compact" onClick={() => setEpisodeView((value) => value === "shelf" ? "list" : "shelf")}>{episodeView === "shelf" ? "List view" : "Shelf view"}</button>
                {episodeView === "shelf" && <div className="mv-episode-nav"><button type="button" className="mv-icon-btn" aria-label="Previous episodes" title="Previous episodes" onClick={() => scrollEpisodeShelf(-1)}><Icon name="Chevron" size={18} /></button><button type="button" className="mv-icon-btn" aria-label="Next episodes" title="Next episodes" onClick={() => scrollEpisodeShelf(1)}><Icon name="Chevron" size={18} /></button></div>}
              </div>
            </div>
            {seasonError ? <div className="mv-inline-error" role="alert">Episodes could not be loaded: {seasonError} <button type="button" className="mv-btn compact" onClick={() => setSeasonReload((value) => value + 1)}>Retry</button></div> : seasonLoading ? (
              episodeView === "shelf" ? <div className="mv-episode-shelf" aria-hidden="true">{[0, 1, 2, 3].map((item) => <span className="mv-episode-skeleton" key={item} />)}</div> : <SkeletonCards count={4} />
            ) : browseEpisodes.length ? (
              episodeView === "shelf" ? (
                <div className="mv-episode-shelf" ref={episodeShelfRef}>
                  {visibleEpisodes.map((ep) => {
                    const epId = id + ":s" + ep.Season + ":e" + ep.Number;
                    return <EpisodeCard key={epId} media={media} episode={ep} progress={history.get(epId)} onWatch={openEpisode} onToggleWatched={() => toggleEpisodeWatched(ep)} />;
                  })}
                </div>
              ) : (
                <div className="mv-episode-list mv-episode-list-compact">
                  {visibleEpisodes.map((ep) => {
                    const epId = id + ":s" + ep.Season + ":e" + ep.Number;
                    const p = history.get(epId);
                    return (
                      <article className="mv-episode-resume-row" key={epId}>
                        <button type="button" className="mv-episode-open" onClick={() => openEpisode(ep)} aria-label={"Watch now " + media.Name + " S" + ep.Season + " E" + ep.Number}>
                          <span className="mv-episode-fade" aria-hidden="true" />
                          <span className="mv-episode-kicker">S{ep.Season} E{ep.Number}{ep.Date ? " · " + ep.Date : ""}{ep.Runtime > 0 ? " · " + ep.Runtime + " min" : ""}</span>
                          <b>{ep.Number} · {ep.Name || "Untitled episode"}</b>
                          {p && !p.completed && p.position > 0 && <span className="mv-episode-resume">Resume at {formatClock(p.position)}</span>}
                        </button>
                        <button type="button" className="mv-episode-watched-toggle" onClick={() => toggleEpisodeWatched(ep)} aria-label={(p?.completed ? "Mark unwatched: " : "Mark watched: ") + media.Name + " S" + ep.Season + " E" + ep.Number}><Icon name="Check" size={14} /><span>{p?.completed ? "Mark unwatched" : "Mark watched"}</span></button>
                      </article>
                    );
                  })}
                </div>
              )
            ) : (
              <div className="mv-empty-compact"><div><h3>No episodes in this season</h3><p>{selectedSeasonLabel} has no released episodes.</p></div></div>
            )}
            {browseEpisodes.length > episodeLimit && <div className="mv-pagination"><button type="button" className="mv-btn" onClick={() => setEpisodeLimit((value) => value + 24)}>Show more episodes ({browseEpisodes.length - episodeLimit} remaining)</button></div>}
          </section>
        </>
      ) : null}
      {(media.Collection || franchise || franchiseLoading) ? (
        <section className="mv-section mv-franchise-section" aria-label={t(locale, "details.franchise.title")}>
          <div className="mv-section-head">
            <div>
              <h2>{media.Collection?.name || franchise?.name || t(locale, "details.franchise.title")} · {t(locale, "details.franchise.releaseOrder")}</h2>
              <p className="mv-muted">{t(locale, "details.franchise.note")}</p>
            </div>
            {franchise && <span className="mv-muted">{t(locale, "details.franchise.parts", { count: franchise.parts.length })}</span>}
          </div>
          {franchiseLoading ? <div className="mv-franchise-loading"><span className="mv-spinner" aria-hidden="true" /> {t(locale, "details.franchise.loading")}</div> : franchiseError ? (
            <div className="mv-inline-error" role="alert">{t(locale, "details.franchise.unavailable")} <button type="button" className="mv-btn compact" onClick={() => setFranchiseRetry((value) => value + 1)}>{t(locale, "details.franchise.retry")}</button></div>
          ) : franchise && franchise.parts.length ? (
            <div className="mv-franchise-list">
              {franchise.parts.map((part, index) => {
                const poster = artwork(part.Poster, "poster");
                const current = part.id === id;
                return (
                  <button type="button" key={part.id} className={"mv-franchise-item" + (current ? " current" : "")} disabled={current} onClick={() => onOpenRelated?.(part.id)} aria-current={current ? "true" : undefined} aria-label={(current ? t(locale, "details.franchise.current") + ": " : "") + part.Name}>
                    <span className="mv-franchise-index">{index + 1}</span>
                    <span className="mv-franchise-poster">{poster ? <img loading="lazy" decoding="async" referrerPolicy="no-referrer" src={poster} alt="" /> : <span className="mv-art-fallback"><Icon name="Movies" size={18} /></span>}</span>
                    <span className="mv-franchise-copy">
                      <b>{part.Name}</b>
                      <small>{[part.Date?.slice(0, 4), part.Rating != null ? "★ " + part.Rating.toFixed(1) : "", current ? t(locale, "details.franchise.current") : ""].filter(Boolean).join(" · ")}</small>
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </section>
      ) : null}
      {media.Cast?.length ? (
        <section className="mv-section mv-cast-section">
          <ContentShelf className="mv-cast" label="cast" header={<h2>Cast</h2>}>{media.Cast.map((c) => (
            <button type="button" className="mv-person" key={c.Name} disabled={!c.ID} onClick={() => c.ID && onPerson?.(String(c.ID), c.Name, c.Profile)} aria-label={"View " + c.Name + (c.Role ? " as " + c.Role : "")}>
              <span className="mv-person-art">
                {artwork(c.Profile, "poster") ? <img className="mv-person-photo" loading="lazy" decoding="async" referrerPolicy="no-referrer" src={artwork(c.Profile, "poster")} alt={c.Name} /> : <span className="mv-person-placeholder" aria-hidden="true">{c.Name.slice(0, 1)}</span>}
              </span>
              <b>{c.Name}</b><small>{c.Role || "Cast"}</small>
            </button>
          ))}</ContentShelf>
        </section>
      ) : null}
      {media.CrewCredits?.length ? (
        <section className="mv-section mv-cast-section">
          <ContentShelf className="mv-cast mv-crew" label="crew" header={<h2>Key crew</h2>}>{media.CrewCredits.map((c) => (
            <button type="button" className="mv-person" key={(c.ID || c.Name) + "-" + c.Role} disabled={!c.ID} onClick={() => c.ID && onPerson?.(String(c.ID), c.Name, c.Profile)} aria-label={"View " + c.Name + (c.Role ? " · " + c.Role : "")}>
              <span className="mv-person-art">
                {artwork(c.Profile, "poster") ? <img className="mv-person-photo" loading="lazy" decoding="async" referrerPolicy="no-referrer" src={artwork(c.Profile, "poster")} alt={c.Name} /> : <span className="mv-person-placeholder" aria-hidden="true">{c.Name.slice(0, 1)}</span>}
              </span>
              <b>{c.Name}</b><small>{c.Role || "Crew"}</small>
            </button>
          ))}</ContentShelf>
        </section>
      ) : media.Crew?.length ? (
        <section className="mv-section"><h2>Key crew</h2><p className="mv-muted">{media.Crew.join(" · ")}</p></section>
      ) : null}
      {media.Trailers?.length ? (
        <section className="mv-section mv-trailer-section">
          <ContentShelf className="mv-trailer-rail" label="trailers" header={<h2>Trailers</h2>}>{media.Trailers.map((t) => (
            <button type="button" key={t.Key} className="mv-trailer-card" onClick={() => onPlayTrailer?.(t, media.Trailers ?? [t], media.Name)} aria-label={"Play trailer " + t.Name}>
              <span className="mv-trailer-thumb">
                <img loading="lazy" decoding="async" referrerPolicy="no-referrer" src={"https://i.ytimg.com/vi/" + encodeURIComponent(t.Key) + "/hqdefault.jpg"} alt="" />
                <span className="mv-trailer-play" aria-hidden="true"><Icon name="Play" size={24} /></span>
              </span>
              <b>{t.Name}</b><small>{[t.Official ? "Official" : "Trailer", t.Language ? t.Language.toUpperCase() : ""].filter(Boolean).join(" · ") || "YouTube"}</small>
            </button>
          ))}</ContentShelf>
        </section>
      ) : null}
      {media.Related?.length ? (
        <section className="mv-section mv-related-section">
          <ContentShelf label="related titles" header={<h2>More like this</h2>}>{media.Related.map((m) => <Poster key={m.id} media={m} onOpen={() => onOpenRelated?.(m.id)} />)}</ContentShelf>
        </section>
      ) : null}
    </div>
  );
}

type LocalFileEntry = { id: string; name: string; position: number; duration: number; completed: boolean; missing?: boolean; ext?: string };
type LocalFolderEntry = { id: string; name: string };
type LocalScanStatus = { running: boolean; scanned: number; indexed: number; missing: number; cancelled: boolean; message: string };

function LocalMediaPanel({ onPlay }: { onPlay: (file: LocalFileEntry) => void }) {
  const [files, setFiles] = useState<LocalFileEntry[]>([]);
  const [folders, setFolders] = useState<LocalFolderEntry[]>([]);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [sort, setSort] = useState<"name" | "progress">("name");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [scan, setScan] = useState<LocalScanStatus>();
  const desktop = isTauri();
  const load = useCallback(async (search = query) => {
    if (!isTauri()) return;
    try {
      const [list, folderList, status] = await Promise.all([
        invoke<LocalFileEntry[]>("local_media_list", { query: search.trim() }),
        invoke<LocalFolderEntry[]>("local_folders"),
        invoke<LocalScanStatus>("local_scan_status"),
      ]);
      setFiles(list); setFolders(folderList); setScan(status);
    } catch { setMessage("Local media could not be loaded."); }
  }, [query]);
  useEffect(() => {
    void load();
    if (!isTauri() || !scan?.running) return;
    const timer = setTimeout(() => { void load(); }, 900);
    return () => clearTimeout(timer);
  }, [load, scan?.running, scan?.indexed]);
  useEffect(() => {
    if (!isTauri()) return;
    const timer = setTimeout(() => { void invoke<LocalFileEntry[]>("local_media_list", { query: query.trim() }).then(setFiles, () => undefined); }, 240);
    return () => clearTimeout(timer);
  }, [query]);
  async function addFolder() {
    if (!isTauri()) return;
    setBusy(true); setMessage("");
    try {
      const picked = await invoke<LocalFolderEntry | null>("local_folder_pick");
      if (!picked) return;
      const started = await invoke<LocalScanStatus | boolean>("local_scan", { folderId: null });
      if (started && typeof started === "object") setScan(started);
      await load(); setMessage("Folder added. Scanning runs in the background.");
    } catch { setMessage("The folder could not be added."); }
    finally { setBusy(false); }
  }
  async function openFile() {
    if (!isTauri()) return;
    setBusy(true); setMessage("");
    try {
      const picked = await invoke<LocalFileEntry | null>("choose_local_file");
      if (picked) { await load(); await play(picked); }
    } catch { setMessage("The file could not be opened."); }
    finally { setBusy(false); }
  }
  async function refresh() {
    if (!isTauri()) return;
    setBusy(true); setMessage("");
    try {
      const started = await invoke<LocalScanStatus | boolean>("local_scan", { folderId: null });
      if (started && typeof started === "object") setScan(started);
      await load(); setMessage("Library scan started.");
    } catch { setMessage("The library could not be refreshed."); }
    finally { setBusy(false); }
  }
  async function play(file: LocalFileEntry) {
    if (!isTauri()) return;
    setMessage("");
    onPlay(file);
  }
  async function markWatched(file: LocalFileEntry) {
    await invoke("local_media_set_watched", { id: file.id, watched: !file.completed }).catch(() => setMessage("Playback state could not be updated."));
    await load();
  }
  async function removeFolder(folder: LocalFolderEntry) {
    if (!window.confirm("Remove " + folder.name + " from Movirune? Your files will not be deleted.")) return;
    await invoke("local_folder_remove", { id: folder.id }).catch(() => setMessage("Folder could not be removed."));
    await load();
  }
  const visible = useMemo(() => [...files].sort((a, b) => sort === "progress" ? (b.position / Math.max(1, b.duration)) - (a.position / Math.max(1, a.duration)) : a.name.localeCompare(b.name)), [files, sort]);
  if (!desktop) return <div className="mv-empty-compact"><div><h3>Local media is available in the desktop app</h3><p>Install Movirune Desktop to select files and folders on this device.</p></div></div>;
  return (
    <div className="mv-local-media">
      <div className="mv-toolbar">
        <label className="mv-search-inline"><Icon name="Search" size={17} /><input type="search" value={query} placeholder="Search local media" aria-label="Search local media" onChange={(e) => setQuery(e.currentTarget.value)} /></label>
        <label className="mv-field inline">Sort<select value={sort} onChange={(e) => setSort(e.currentTarget.value as typeof sort)}><option value="name">Name</option><option value="progress">Progress</option></select></label>
        <div className="mv-toolbar-actions"><button type="button" className="mv-btn" onClick={() => void openFile()} disabled={busy}><Icon name="Play" size={16} /> Open media file</button><button type="button" className="mv-btn" onClick={() => void addFolder()} disabled={busy}><Icon name="Plus" size={16} /> Add folder</button><button type="button" className="mv-btn ghost" onClick={() => void refresh()} disabled={busy}>Refresh</button><button type="button" className="mv-icon-btn" aria-label="Grid view" title="Grid view" aria-pressed={view === "grid"} onClick={() => setView("grid")}><Icon name="Movies" size={17} /></button><button type="button" className="mv-icon-btn" aria-label="List view" title="List view" aria-pressed={view === "list"} onClick={() => setView("list")}><Icon name="Series" size={17} /></button></div>
      </div>
      {folders.length > 0 && <div className="mv-folder-chips">{folders.map((folder) => <span className="mv-chip" key={folder.id}>{folder.name}<button type="button" aria-label={"Remove folder " + folder.name} title="Remove folder" onClick={() => void removeFolder(folder)}><Icon name="Close" size={13} /></button></span>)}</div>}
      {scan?.running && <p className="mv-muted" role="status">Scanning folders… {scan.indexed} indexed{scan.message ? " · " + scan.message : ""}</p>}
      {message && <div className="mv-inline-error" role="status">{message}</div>}
      {visible.length === 0 ? <div className="mv-empty-compact"><div><h3>No local media yet</h3><p>Add a folder or open a supported media file from this device.</p><div className="mv-actions"><button type="button" className="mv-btn primary" onClick={() => void addFolder()}>Add folder</button><button type="button" className="mv-btn" onClick={() => void openFile()}>Open media file</button></div></div></div> : view === "grid" ? <div className="mv-local-grid">{visible.map((file) => {
        const percent = file.duration > 0 ? Math.min(100, Math.round(file.position / file.duration * 100)) : 0;
        return <article className="mv-local-card" key={file.id}><button type="button" className="mv-local-thumb" onClick={() => void play(file)} aria-label={(percent > 0 && !file.completed ? "Resume " : "Play ") + file.name}><span className="mv-art-fallback"><Icon name="Play" size={26} /></span>{percent > 0 && <span className="mv-progress"><span style={{ width: percent + "%" }} /></span>}</button><b>{file.name}</b><small>{[file.ext?.toUpperCase(), file.duration > 0 ? formatClock(file.duration) : "", percent > 0 && !file.completed ? percent + "% watched" : file.completed ? "Watched" : ""].filter(Boolean).join(" · ")}</small><div className="mv-actions"><button type="button" className="mv-btn primary" onClick={() => void play(file)}>{file.position > 0 && !file.completed ? "Resume" : "Play"}</button><button type="button" className="mv-icon-btn" aria-label={"Mark " + file.name + " watched"} title="Toggle watched" onClick={() => void markWatched(file)}><Icon name="Check" size={16} /></button></div></article>;
      })}</div> : <div className="mv-local-list">{visible.map((file) => <article className="mv-local-row" key={file.id}><div><b>{file.name}</b><small>{[file.ext?.toUpperCase(), file.duration > 0 ? formatClock(file.duration) : "", file.position > 0 && !file.completed ? formatClock(file.position) + " watched" : file.completed ? "Watched" : ""].filter(Boolean).join(" · ")}</small></div><div className="mv-actions"><button type="button" className="mv-btn primary" onClick={() => void play(file)}>{file.position > 0 && !file.completed ? "Resume" : "Play"}</button><button type="button" className="mv-icon-btn" aria-label={"Mark " + file.name + " watched"} title="Toggle watched" onClick={() => void markWatched(file)}><Icon name="Check" size={16} /></button></div></article>)}</div>}
    </div>
  );
}

function CollectionsPanel({ collections, mediaCache, availableIds, onOpen, onSave }: {
  collections: LocalCollection[];
  mediaCache: Record<string, MediaRecord>;
  availableIds: string[];
  onOpen: (id: string) => void;
  onSave: (collection: LocalCollection | null, deleteId?: string) => Promise<void> | void;
}) {
  const [name, setName] = useState("");
  const [editingId, setEditingId] = useState<string>();
  const [editName, setEditName] = useState("");
  const [addingId, setAddingId] = useState("");
  const [addTarget, setAddTarget] = useState("");
  async function create() {
    const title = name.trim();
    if (!title) return;
    await onSave({ id: "c-" + crypto.randomUUID(), name: title, items: [] });
    setName("");
  }
  return (
    <div className="mv-collections">
      <form className="mv-collection-create" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <label className="mv-field">New collection<input value={name} maxLength={80} placeholder="e.g. Weekend cinema" onChange={(e) => setName(e.currentTarget.value)} /></label>
        <button className="mv-btn primary" disabled={!name.trim()}><Icon name="Plus" size={16} /> Create collection</button>
      </form>
      {collections.length === 0 ? <div className="mv-empty-compact"><div><h3>No collections yet</h3><p>Group saved titles into your own collections.</p></div></div> : <div className="mv-collections-grid">{collections.map((collection) => {
        const cover = collection.items.map((id) => mediaCache[id]?.Poster).find(Boolean);
        const addable = availableIds.filter((id) => !collection.items.includes(id) && mediaCache[id]);
        return (
          <article className="mv-collection-card" key={collection.id}>
            <div className="mv-collection-cover">{cover ? <img loading="lazy" decoding="async" src={artwork(cover)} alt="" /> : <Icon name="My Library" size={30} />}</div>
            <div className="mv-collection-body">
              {editingId === collection.id ? <form className="mv-inline-form" onSubmit={(e) => { e.preventDefault(); void onSave({ ...collection, name: editName.trim() || collection.name }); setEditingId(undefined); }}><label className="mv-field">Collection name<input autoFocus value={editName} maxLength={80} onChange={(e) => setEditName(e.currentTarget.value)} /></label><div className="mv-actions"><button className="mv-btn primary" disabled={!editName.trim()}>Save</button><button type="button" className="mv-btn" onClick={() => setEditingId(undefined)}>Cancel</button></div></form> : <div className="mv-section-head"><h3>{collection.name}</h3><small>{collection.items.length} titles</small></div>}
              <div className="mv-actions">
                <button type="button" className="mv-btn compact" onClick={() => { setEditingId(collection.id); setEditName(collection.name); }}>Rename</button>
                <button type="button" className="mv-btn compact danger" onClick={() => { if (window.confirm("Delete collection " + collection.name + "?")) void onSave(collection, collection.id); }}>Delete</button>
              </div>
              {addable.length > 0 && <div className="mv-collection-add"><label className="mv-field">Add title<select value={addTarget} onChange={(e) => { setAddTarget(e.currentTarget.value); setAddingId(collection.id); }}><option value="">Choose a saved title</option>{addable.map((id) => <option key={id} value={id}>{mediaCache[id]?.Name}</option>)}</select></label><button type="button" className="mv-btn compact" disabled={!addTarget || addingId !== collection.id} onClick={() => { const item = addTarget || addable[0]; if (!item) return; void onSave({ ...collection, items: [...collection.items, item] }); setAddTarget(""); setAddingId(""); }}>Add</button></div>}
              {collection.items.length === 0 ? <p className="mv-muted">No titles in this collection yet.</p> : <div className="mv-collection-items">{collection.items.map((id) => <div key={id}><button type="button" className="mv-link" onClick={() => onOpen(id)}>{mediaCache[id]?.Name ?? "Title unavailable"}</button><button type="button" className="mv-icon-btn" aria-label="Remove title from collection" title="Remove title" onClick={() => void onSave({ ...collection, items: collection.items.filter((item) => item !== id) })}><Icon name="Close" size={14} /></button></div>)}</div>}
            </div>
          </article>
        );
      })}</div>}
    </div>
  );
}

type CatalogueCache = { items: MediaRecord[]; page: number; more: boolean };
const catalogueCache = new WeakMap<Accounts, Map<string, CatalogueCache>>();
function CatalogueView({ api, profile, title, query, saved, onOpen, onToggleSaved, onBack }: {
  api: Accounts; profile?: string; title: string; query: Browse; saved: string[];
  onOpen: (media: MediaRecord) => void; onToggleSaved?: (id: string, media?: MediaRecord) => void; onBack: () => void;
}) {
  const key = discoveryKey(profile, query);
  const initial = catalogueCache.get(api)?.get(key);
  const [items, setItems] = useState<MediaRecord[]>(() => initial?.items ?? []);
  const [page, setPage] = useState(() => initial?.page ?? 0);
  const [more, setMore] = useState(() => initial?.more ?? true);
  const [loading, setLoading] = useState(() => !initial);
  const [error, setError] = useState("");
  const requestRef = useRef(0);
  const abortRef = useRef<AbortController>();
  const cache = useCallback(() => {
    let map = catalogueCache.get(api);
    if (!map) { map = new Map(); catalogueCache.set(api, map); }
    return map;
  }, [api]);
  const loadPage = useCallback(async (nextPage: number, replace: boolean) => {
    const request = ++requestRef.current;
    abortRef.current?.abort();
    const control = new AbortController();
    abortRef.current = control;
    setLoading(true); setError("");
    try {
      const requestQuery: Browse = { ...query, page: nextPage };
      const result = await requestDiscovery(api, profile, requestQuery, control.signal);
      if (control.signal.aborted || request !== requestRef.current) return;
      const map = cache();
      const previous = replace ? [] : (map.get(key)?.items ?? items);
      const seen = new Set(previous.map((item) => item.id));
      const merged = [...previous];
      for (const item of result.Items) if (!seen.has(item.id)) { seen.add(item.id); merged.push(item); }
      map.delete(key);
      map.set(key, { items: merged, page: nextPage, more: result.More });
      while (map.size > 12) map.delete(map.keys().next().value!);
      setItems(merged); setPage(nextPage); setMore(result.More); setLoading(false);
    } catch (failure) {
      if (control.signal.aborted || request !== requestRef.current) return;
      setError(errorMessage(failure)); setLoading(false);
    }
  }, [api, profile, query, key, items, cache]);
  useEffect(() => {
    const map = cache();
    const cached = map.get(key);
    if (cached) {
      map.delete(key); map.set(key, cached);
      setItems(cached.items); setPage(cached.page); setMore(cached.more); setLoading(false);
    } else {
      setItems([]); setPage(0); setMore(true);
      void loadPage(1, true);
    }
    return () => { requestRef.current++; abortRef.current?.abort(); };
  }, [api, key]);
  return (
    <div className="mv-catalogue-page">
      <PageBackButton onClick={onBack} />
      <div className="mv-page">
        <div className="mv-page-head"><div><h1>{title}</h1><p>Browse the full category with live provider pagination.</p></div></div>
        {error && <div className="mv-inline-error" role="alert">{error} <button type="button" className="mv-btn compact" onClick={() => void loadPage(Math.max(1, page || 1), page === 0)}>Retry</button></div>}
        {items.length ? <div className="mv-grid">{items.map((media) => <Poster key={media.id} media={media} onOpen={onOpen} saved={saved.includes(media.id)} onToggleSaved={onToggleSaved} />)}</div> : loading ? <SkeletonCards count={12} /> : !error ? <div className="mv-empty-compact"><div><h3>No titles available</h3><p>This category has no results from the metadata provider.</p></div></div> : null}
        {loading && items.length > 0 && <div className="mv-grid mv-load-more-grid"><SkeletonCards count={4} /></div>}
        {!loading && items.length > 0 && <div className="mv-pagination">{more ? <button type="button" className="mv-btn primary" onClick={() => void loadPage(page + 1, false)}>Load more</button> : <span>End of results</span>}</div>}
      </div>
    </div>
  );
}

type DiscoverClientGridCache = { at: number; items: MediaRecord[]; page: number; more: boolean };
const discoverGridCaches = new WeakMap<Accounts, Map<string, DiscoverClientGridCache>>();
function discoverGridMap(api: Accounts) {
  let map = discoverGridCaches.get(api);
  if (!map) { map = new Map(); discoverGridCaches.set(api, map); }
  return map;
}
function readGridCache(api: Accounts, key: string): DiscoverClientGridCache | undefined {
  const map = discoverGridMap(api);
  const hit = map.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > 120_000) { map.delete(key); return undefined; }
  return hit;
}
function writeGridCache(api: Accounts, key: string, value: Omit<DiscoverClientGridCache, "at">) {
  const map = discoverGridMap(api);
  map.delete(key);
  map.set(key, { ...value, at: Date.now() });
  while (map.size > 8) map.delete(map.keys().next().value!);
}
function mergeDiscoveryPages(results: Array<{ Items?: MediaRecord[]; More?: boolean }>, existing: MediaRecord[] = []): { items: MediaRecord[]; more: boolean } {
  const seen = new Set(existing.map((item) => item.id));
  const items = [...existing];
  let more = false;
  for (const result of results) {
    if (!result || !Array.isArray(result.Items)) throw new Error("Invalid discovery response");
    if (result.More) more = true;
  }
  const maxLength = Math.max(0, ...results.map((result) => result.Items?.length ?? 0));
  for (let index = 0; index < maxLength; index++) {
    for (const result of results) {
      const item = result.Items?.[index];
      if (!item || typeof item.id !== "string" || seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
    }
  }
  return { items, more };
}

function DiscoverGrid({ api, profile, queries, language, locale, clientFilters, savedIds, watchedIds, resultTitle, resultSubtitle, onOpen, onPlay, onToggleSaved, onFeedback, onResetFeedback, onResetFilters, hasActiveDefinition, onClearDefinition, forceLoad = false }: {
  api: Accounts; profile?: string; queries: Browse[]; language: string; locale: string; forceLoad?: boolean;
  clientFilters?: DiscoverFilters; savedIds: string[]; watchedIds: ReadonlySet<string>;
  resultTitle: string; resultSubtitle?: string;
  onOpen: (media: MediaRecord) => void; onPlay?: (media: MediaRecord) => void; onToggleSaved?: (id: string, media?: MediaRecord) => void;
  onFeedback?: (id: string, signal: "like" | "dislike" | "not_interested" | "hide") => Promise<void>;
  onResetFeedback?: () => void;
  onResetFilters?: () => void;
  hasActiveDefinition: boolean;
  onClearDefinition?: () => void;
}) {
  const { row, near } = useNearServerShelf();
  const active = near || forceLoad;
  const queryKey = useMemo(() => JSON.stringify([profile ?? null, language, queries.map((query) => ({ ...query, page: undefined, language: undefined }))]), [profile, language, queries]);
  const [debouncedKey, setDebouncedKey] = useState(queryKey);
  useEffect(() => {
    if (queryKey === debouncedKey) return;
    const timer = window.setTimeout(() => setDebouncedKey(queryKey), 180);
    return () => window.clearTimeout(timer);
  }, [queryKey, debouncedKey]);
  const cacheKey = profile ? profile + "|" + language + "|" + debouncedKey : "";
  const initialCache = profile ? readGridCache(api, cacheKey) : undefined;
  const [items, setItems] = useState<MediaRecord[]>(() => initialCache?.items ?? []);
  const [page, setPage] = useState(() => initialCache?.page ?? 0);
  const [more, setMore] = useState(() => initialCache?.more ?? false);
  const [loading, setLoading] = useState(() => !initialCache);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const itemsRef = useRef<MediaRecord[]>(items);
  itemsRef.current = items;
  const queriesRef = useRef(queries);
  queriesRef.current = queries;
  const localeRef = useRef(locale);
  localeRef.current = locale;
  useEffect(() => {
    controller.current?.abort();
    if (!profile) { setItems([]); setPage(0); setMore(false); setLoading(false); return; }
    if (!active) return;
    const ctrl = new AbortController();
    controller.current = ctrl;
    const gen = ++generation.current;
    const cached = retry === 0 ? readGridCache(api, cacheKey) : undefined;
    if (cached) {
      itemsRef.current = cached.items;
      setItems(cached.items); setPage(cached.page); setMore(cached.more); setLoading(false); setError("");
      return () => ctrl.abort();
    }
    const baseQueries = queriesRef.current.filter((query) => query.feed !== "details");
    if (!baseQueries.length) { setItems([]); setPage(0); setMore(false); setLoading(false); setError(""); return () => ctrl.abort(); }
    const run = async () => {
      setLoading(true); setError("");
      try {
        const results = await Promise.all(baseQueries.map((query) => api.discovery(profile, { ...query, page: 1, language }, ctrl.signal)));
        if (ctrl.signal.aborted || gen !== generation.current) return;
        const merged = mergeDiscoveryPages(results, []);
        itemsRef.current = merged.items;
        setItems(merged.items); setPage(1); setMore(merged.more && 1 < 500);
        writeGridCache(api, cacheKey, { items: merged.items, page: 1, more: merged.more && 1 < 500 });
      } catch (failure) {
        if (!ctrl.signal.aborted && gen === generation.current) setError(errorMessage(failure));
      } finally {
        if (!ctrl.signal.aborted && gen === generation.current) setLoading(false);
      }
    };
    void run();
    return () => ctrl.abort();
  }, [api, profile, language, cacheKey, retry, debouncedKey, active]);
  const loadMore = useCallback(async () => {
    if (!profile || loading || !more || page < 1 || page >= 500) return;
    const baseQueries = queriesRef.current.filter((query) => query.feed !== "details");
    if (!baseQueries.length) return;
    controller.current?.abort();
    const ctrl = new AbortController();
    controller.current = ctrl;
    const gen = ++generation.current;
    const nextPage = page + 1;
    setLoading(true);
    try {
      const results = await Promise.all(baseQueries.map((query) => api.discovery(profile, { ...query, page: nextPage, language }, ctrl.signal)));
      if (ctrl.signal.aborted || gen !== generation.current) return;
      const merged = mergeDiscoveryPages(results, itemsRef.current);
      const nextMore = merged.more && nextPage < 500;
      itemsRef.current = merged.items;
      setItems(merged.items); setPage(nextPage); setMore(nextMore); setError("");
      writeGridCache(api, cacheKey, { items: merged.items, page: nextPage, more: nextMore });
    } catch (failure) {
      if (!ctrl.signal.aborted && gen === generation.current) setError(errorMessage(failure));
    } finally {
      if (!ctrl.signal.aborted && gen === generation.current) setLoading(false);
    }
  }, [api, profile, language, loading, more, page, cacheKey]);
  const filtered = useMemo(() => {
    if (!clientFilters) return items;
    return applyClientFilters(items, clientFilters, savedIds, watchedIds);
  }, [items, clientFilters, savedIds, watchedIds]);
  const sentinel = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef(loadMore);
  loadMoreRef.current = loadMore;
  useEffect(() => {
    if (!more || loading) return;
    const node = sentinel.current;
    if (!node) return;
    if (typeof IntersectionObserver !== "function") return;
    const observer = new IntersectionObserver((entries) => { if (entries.some((entry) => entry.isIntersecting)) void loadMoreRef.current(); }, { root: document.getElementById("movirune-main"), rootMargin: "600px 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [more, loading, items.length]);
  useEffect(() => {
    if (loading || !more || items.length === 0 || filtered.length > 0 || page >= 3) return;
    void loadMoreRef.current();
  }, [loading, more, items.length, filtered.length, page]);
  const hasItems = filtered.length > 0;
  if (!active && !hasItems) {
    return (
      <section ref={row} className="mv-section mv-smart-results" aria-label={resultTitle}>
        <div className="mv-section-head"><div><h2>{resultTitle}</h2>{resultSubtitle && <p className="mv-muted">{resultSubtitle}</p>}</div></div>
        <SkeletonCards count={6} />
      </section>
    );
  }
  return (
    <section ref={row} className="mv-section mv-smart-results" aria-label={resultTitle}>
      <div className="mv-section-head">
        <div><h2>{resultTitle}</h2>{resultSubtitle && <p className="mv-muted">{resultSubtitle}</p>}</div>
        <div className="mv-actions mv-smart-results-actions">
          {hasItems && <span className="mv-muted mv-result-count">{t(locale, "discover.results.count", { count: filtered.length })}</span>}
          {hasActiveDefinition && onClearDefinition && <button type="button" className="mv-btn compact ghost" onClick={onClearDefinition}>{t(locale, "discover.filters.reset")}</button>}
        </div>
      </div>
      {error && !hasItems && !loading ? <div className="mv-inline-error" role="alert">{t(locale, "discover.results.error")} <button type="button" className="mv-btn compact" onClick={() => { setError(""); setRetry((value) => value + 1); }}>{t(locale, "discover.results.retry")}</button></div> : null}
      {loading && !hasItems ? <SkeletonCards count={12} /> : null}
      {hasItems ? <div className="mv-grid mv-discover-grid">{filtered.map((media) => <Poster key={media.id} media={media} onOpen={onOpen} onPlay={onPlay} saved={savedIds.includes(media.id)} onToggleSaved={onToggleSaved} locale={locale} onFeedback={onFeedback} onResetFeedback={onResetFeedback} />)}</div> : null}
      {!loading && !error && !hasItems && items.length === 0 ? <div className="mv-empty-state"><h3>{t(locale, "discover.results.empty")}</h3>{onResetFilters && <button type="button" className="mv-btn primary" onClick={onResetFilters}>{t(locale, "discover.filters.reset")}</button>}</div> : null}
      {!loading && !error && !hasItems && items.length > 0 && !more ? <div className="mv-empty-state"><h3>{t(locale, "discover.results.empty")}</h3>{onResetFilters && <button type="button" className="mv-btn primary" onClick={onResetFilters}>{t(locale, "discover.filters.reset")}</button>}</div> : null}
      {more && <div ref={sentinel} className="mv-discover-sentinel" aria-hidden="true" />}
      {loading && hasItems ? <div className="mv-inline-loading" role="status"><span className="mv-spinner" aria-hidden="true" /> {t(locale, "discover.results.loading")}</div> : null}
      {more && !loading && !hasItems && items.length > 0 ? <div className="mv-actions center"><button type="button" className="mv-btn" onClick={() => void loadMore()}>{t(locale, "discover.results.loading")}</button></div> : null}
      {error && hasItems ? <div className="mv-inline-error" role="alert">{t(locale, "discover.results.error")} <button type="button" className="mv-btn compact" onClick={() => void loadMore()}>{t(locale, "discover.results.retry")}</button></div> : null}
    </section>
  );
}

function DiscoverPeople({ api, profile, language, locale, onOpenPerson }: {
  api: Accounts; profile?: string; language: string; locale: string;
  onOpenPerson: (id: string, name: string, profile?: string) => void;
}) {
  const { row, near } = useNearServerShelf();
  const [people, setPeople] = useState<PersonSearchResult[]>([]);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [searched, setSearched] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const load = useCallback(async (search: string) => {
    controller.current?.abort();
    const ctrl = new AbortController();
    controller.current = ctrl;
    const gen = ++generation.current;
    setBusy(true); setError("");
    try {
      const trimmed = search.trim();
      const list = profile
        ? await api.people(profile, { query: trimmed || undefined, language, page: 1 }, ctrl.signal)
        : trimmed ? await api.publicPersonSearch(trimmed, language, 1, ctrl.signal) : [];
      if (ctrl.signal.aborted || gen !== generation.current) return;
      setPeople(Array.isArray(list) ? list : []);
      setSearched(Boolean(trimmed));
      setLoaded(true);
    } catch (failure) {
      if (!ctrl.signal.aborted && gen === generation.current) setError(errorMessage(failure));
    } finally {
      if (!ctrl.signal.aborted && gen === generation.current) setBusy(false);
    }
  }, [api, profile, language]);
  useEffect(() => {
    if (profile && near && !loaded) void load("");
    return () => { controller.current?.abort(); generation.current++; };
  }, [profile, near, loaded, load]);
  const groups = useMemo(() => {
    const acting: PersonSearchResult[] = [];
    const directing: PersonSearchResult[] = [];
    const writing: PersonSearchResult[] = [];
    const other: PersonSearchResult[] = [];
    for (const person of people) {
      const department = (person.department ?? "").toLowerCase();
      if (department.includes("direct")) directing.push(person);
      else if (department.includes("writ") || department.includes("creator") || department.includes("production")) writing.push(person);
      else if (department.includes("act")) acting.push(person);
      else other.push(person);
    }
    if (other.length) acting.push(...other);
    return [
      { key: "acting", title: t(locale, "discover.people.popularActors"), people: acting },
      { key: "directing", title: t(locale, "discover.people.directors"), people: directing },
      { key: "writing", title: t(locale, "discover.people.creators"), people: writing },
    ].filter((group) => group.people.length > 0);
  }, [people, locale]);
  if (!profile && !searched) return null;
  return (
    <section ref={row} className="mv-section mv-discover-people" aria-label={t(locale, "discover.people")}>
      <div className="mv-section-head"><div><h2>{t(locale, "discover.people")}</h2><p className="mv-muted">{t(locale, "discover.people.caption")}</p></div></div>
      <form className="mv-people-search-form" onSubmit={(event) => { event.preventDefault(); void load(query); }}>
        <label className="mv-search-inline"><Icon name="Search" size={17} /><input type="search" aria-label={t(locale, "discover.people.search")} placeholder={t(locale, "discover.people.search")} value={query} maxLength={120} onChange={(event) => setQuery(event.currentTarget.value)} /></label>
        <button type="submit" className="mv-btn" disabled={busy}>{t(locale, "discover.people.search")}</button>
      </form>
      {busy ? <SkeletonCards count={4} /> : error ? <div className="mv-inline-error" role="alert">{error}</div> : !loaded ? <SkeletonCards count={4} /> : groups.length ? groups.map((group) => (
        <div className="mv-people-group" key={group.key}><h3>{group.title}</h3>
          <div className="mv-people-grid">{group.people.slice(0, 12).map((person) => (
            <button type="button" className="mv-person" key={person.id} onClick={() => onOpenPerson(person.id, person.name, person.profile)}>
              <span className="mv-person-art">{artwork(person.profile, "poster") ? <img className="mv-person-photo" loading="lazy" decoding="async" src={artwork(person.profile, "poster")} alt={person.name} /> : <span className="mv-person-placeholder" aria-hidden="true">{person.name.slice(0, 1)}</span>}</span>
              <b>{person.name}</b><small>{person.department || "Person"}{person.knownFor?.length ? " · " + person.knownFor.slice(0, 2).join(", ") : ""}</small>
            </button>
          ))}</div>
        </div>
      )) : <p className="mv-empty">{t(locale, "discover.people.none")}</p>}
    </section>
  );
}

type DefinitionCacheEntry = { expires: number; data: { collections: DiscoveryDefinition[]; moods: DiscoveryDefinition[] } };
const definitionClientCaches = new WeakMap<Accounts, Map<string, DefinitionCacheEntry>>();
function definitionCacheMap(api: Accounts) {
  let map = definitionClientCaches.get(api);
  if (!map) { map = new Map(); definitionClientCaches.set(api, map); }
  return map;
}
function readDefinitionCache(api: Accounts, key: string) {
  const map = definitionCacheMap(api);
  const hit = map.get(key);
  if (!hit) return undefined;
  if (hit.expires <= Date.now()) { map.delete(key); return undefined; }
  return hit.data;
}
function writeDefinitionCache(api: Accounts, key: string, data: { collections: DiscoveryDefinition[]; moods: DiscoveryDefinition[] }) {
  const map = definitionCacheMap(api);
  map.delete(key);
  map.set(key, { data, expires: Date.now() + 300_000 });
  while (map.size > 8) map.delete(map.keys().next().value!);
}

function SmartDiscoverExplore({ api, profile, language, locale, filters, onFilters, moodId, collectionId, onMood, onCollection, saved, watchedIds, onOpen, onPlay, onToggleSaved, onFeedback, onResetFeedback, onOpenPerson, addonShelves, onNights }: {
  api: Accounts; profile?: string; language: string; locale: string; filters: DiscoverViewFilters;
  onFilters: (filters: DiscoverViewFilters) => void; moodId?: string; collectionId?: string;
  onMood: (id?: string) => void; onCollection: (id?: string) => void;
  saved: string[]; watchedIds: ReadonlySet<string>;
  onOpen: (media: MediaRecord) => void; onPlay: (media: MediaRecord) => void; onToggleSaved: (id: string, media?: MediaRecord) => void;
  onFeedback?: (id: string, signal: "like" | "dislike" | "not_interested" | "hide") => Promise<void>;
  onResetFeedback?: () => void;
  onOpenPerson: (id: string, name: string, profile?: string) => void;
  addonShelves?: React.ReactNode;
  onNights?: (mode: "surprise" | "tonight") => void;
}) {
  const definitionKey = profile ? profile + "|" + locale : "";
  const cachedDefinitions = profile ? readDefinitionCache(api, definitionKey) : undefined;
  const [definitions, setDefinitions] = useState<{ collections: DiscoveryDefinition[]; moods: DiscoveryDefinition[] }>(() => cachedDefinitions ?? { collections: fallbackCollections, moods: fallbackMoods });
  const featured = useDiscovery(api, profile, { kind: "movie", feed: "trending_day", page: 1, language });
  useEffect(() => {
    if (!profile) { setDefinitions({ collections: fallbackCollections, moods: fallbackMoods }); return; }
    const cached = readDefinitionCache(api, definitionKey);
    if (cached) { setDefinitions(cached); return; }
    const ctrl = new AbortController();
    api.discoverCollections(profile, { locale }, ctrl.signal).then((response) => {
      if (ctrl.signal.aborted) return;
      if (Array.isArray(response?.collections) && Array.isArray(response?.moods) && response.collections.length && response.moods.length) {
        const data = { collections: response.collections, moods: response.moods };
        writeDefinitionCache(api, definitionKey, data);
        setDefinitions(data);
      }
    }).catch(() => undefined);
    return () => ctrl.abort();
  }, [api, profile, locale, definitionKey]);
  const activeMood = moodId ? definitions.moods.find((item) => item.id === moodId) : undefined;
  const activeCollection = collectionId ? definitions.collections.find((item) => item.id === collectionId) : undefined;
  const activeDefinition = activeMood ?? activeCollection;
  const baseQueries = useMemo<Browse[]>(() => {
    if (activeDefinition) {
      const queries = [activeDefinition.query, ...(activeDefinition.extraQueries ?? [])];
      return queries.map((query) => ({ ...query, page: 1, language } as Browse));
    }
    return buildDiscoverQueries(filters, language, 1).map((query) => ({ ...query, page: 1, language } as Browse));
  }, [activeDefinition, filters, language]);
  const localizedDefinitionTitle = useCallback((definition: DiscoveryDefinition) => {
    const translated = t(locale, definition.titleKey);
    return translated === definition.titleKey ? definition.title : translated;
  }, [locale]);
  const resultTitle = activeMood
    ? t(locale, "discover.results.fromMood", { title: localizedDefinitionTitle(activeMood) })
    : activeCollection
      ? t(locale, "discover.results.fromCollection", { title: localizedDefinitionTitle(activeCollection) })
      : t(locale, "discover.results.title");
  const resetFilters = () => { onMood(undefined); onCollection(undefined); onFilters({ ...sharedDiscoverFilters, tab: "for-you" }); };
  const applyFilters = (next: DiscoverFilters) => { onMood(undefined); onCollection(undefined); onFilters({ ...next, tab: "for-you" }); };
  const activeCount = countActiveFilters(filters, sharedDiscoverFilters);
  const hero = featured.data?.Items?.[0];
  const row = (title: string, query: Browse) => <MediaRow key={title} title={title} query={{ ...query, language }} api={api} profile={profile} onOpen={onOpen} onPlay={onPlay} saved={saved} onToggleSaved={onToggleSaved} locale={locale} onFeedback={onFeedback} onResetFeedback={onResetFeedback} />;
  return (
    <div className="mv-smart-explore">
      {hero ? <Hero media={hero} saved={saved.includes(hero.id)} onDetails={() => onOpen(hero)} onPlay={() => onPlay(hero)} onWatchlist={() => onToggleSaved(hero.id, hero)} /> : <div className="mv-hero mv-hero-loading" aria-busy="true"><div className="mv-hero-skeleton"><span /><span /><span /></div></div>}
      <SmartFilterBar
        filters={filters}
        onChange={applyFilters}
        locale={locale}
        formats={formatOptions}
        sorts={sortOptions}
        baseline={sharedDiscoverFilters}
        onReset={resetFilters}
        className="mv-discover-filterbar"
        extraActions={onNights ? <button type="button" className="mv-btn primary compact" onClick={() => onNights("surprise")}><Icon name="Nights" size={15} /> {t(locale, "nights.surprise")}</button> : undefined}
      />
      <section className="mv-section mv-moods">
        <div className="mv-section-head"><div><h2>{t(locale, "discover.exploreMoods")}</h2><p className="mv-muted">{t(locale, "discover.exploreMoods.caption")}</p></div></div>
        <div className="mv-mood-grid">{definitions.moods.map((mood, index) => <button type="button" key={mood.id} className={"mv-mood-card mood-" + (index % 7) + (mood.id === moodId ? " active" : "")} aria-pressed={mood.id === moodId} onClick={() => { onCollection(undefined); onMood(mood.id === moodId ? undefined : mood.id); onFilters({ ...sharedDiscoverFilters, tab: "for-you" }); }}><span className="mv-mood-icon" aria-hidden="true"><Icon name={moodIcons[mood.id] ?? "Discover"} size={18} /></span><b>{localizedDefinitionTitle(mood)}</b></button>)}</div>
      </section>
      <section className="mv-section mv-collections">
        <div className="mv-section-head"><div><h2>{t(locale, "discover.collections")}</h2><p className="mv-muted">{t(locale, "discover.collections.caption")}</p></div></div>
        <div className="mv-collection-grid">{definitions.collections.map((collection, index) => <button type="button" key={collection.id} className={"mv-editorial-card editorial-" + (index % 5) + (collection.id === collectionId ? " active" : "")} aria-pressed={collection.id === collectionId} onClick={() => { onMood(undefined); onCollection(collection.id === collectionId ? undefined : collection.id); onFilters({ ...sharedDiscoverFilters, tab: "for-you" }); }}><span className="mv-editorial-index" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span><b>{localizedDefinitionTitle(collection)}</b>{collection.descriptionKey && <small>{t(locale, collection.descriptionKey) === collection.descriptionKey ? "" : t(locale, collection.descriptionKey)}</small>}</button>)}</div>
      </section>
      <DiscoverGrid api={api} profile={profile} queries={baseQueries} language={language} locale={locale} clientFilters={activeDefinition ? undefined : filters} savedIds={saved} watchedIds={watchedIds} resultTitle={resultTitle} resultSubtitle={activeDefinition ? localizedDefinitionTitle(activeDefinition) : undefined} onOpen={onOpen} onPlay={onPlay} onToggleSaved={onToggleSaved} onFeedback={onFeedback} onResetFeedback={onResetFeedback} onResetFilters={resetFilters} hasActiveDefinition={Boolean(activeDefinition)} onClearDefinition={() => { onMood(undefined); onCollection(undefined); }} forceLoad={Boolean(activeDefinition) || activeCount > 0} />
      <DiscoverPeople api={api} profile={profile} language={language} locale={locale} onOpenPerson={onOpenPerson} />
      <section className="mv-section mv-discover-trending">
        {row(t(locale, "discover.sections.trendingMovies"), { kind: "movie", feed: "trending_day", page: 1 })}
        {row(t(locale, "discover.sections.trendingSeries"), { kind: "tv", feed: "trending_day", page: 1 })}
        {row(t(locale, "discover.sections.trendingAnime"), { kind: "tv", feed: "filter", genre: 16, originalLanguage: "ja", sort: "popularity.desc", voteMin: 20, page: 1 })}
        {row(t(locale, "discover.sections.newReleases"), { kind: "movie", feed: "recent", page: 1 })}
        {row(t(locale, "discover.sections.upcoming"), { kind: "movie", feed: "upcoming", page: 1 })}
      </section>
      {addonShelves}
    </div>
  );
}

function DiscoverView({ api, profile, saved, watchedIds, language, locale, filters, onFilters, moodId, collectionId, onMood, onCollection, onOpen, onToggleSaved, onPlay, onFeedback, onResetFeedback, onOpenPerson, onViewAll, addonShelves, onNights }: {
  api: Accounts; profile?: string; saved: string[];
  watchedIds: ReadonlySet<string>;
  language: string; locale: string;
  filters: DiscoverViewFilters; onFilters: (filters: DiscoverViewFilters) => void;
  moodId?: string; collectionId?: string; onMood: (id?: string) => void; onCollection: (id?: string) => void;
  onOpen: (media: MediaRecord) => void; onToggleSaved?: (id: string, media?: MediaRecord) => void;
  onPlay: (media: MediaRecord) => void;
  onFeedback?: (id: string, signal: "like" | "dislike" | "not_interested" | "hide") => Promise<void>;
  onResetFeedback?: () => void;
  onOpenPerson: (id: string, name: string, profile?: string) => void;
  onViewAll: (title: string, query: Browse) => void;
  addonShelves?: React.ReactNode;
  onNights?: (mode: "surprise" | "tonight") => void;
}) {
  const { tab } = filters;
  const setTab = (next: DiscoverTab) => onFilters({ ...filters, tab: next });
  const today = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const row = (title: string, query: Browse) => <MediaRow key={title} title={title} query={{ ...query, language }} api={api} profile={profile} onOpen={onOpen} onPlay={onPlay} onViewAll={onViewAll} saved={saved} onToggleSaved={onToggleSaved} locale={locale} onFeedback={onFeedback} onResetFeedback={onResetFeedback} />;
  return (
    <div className="mv-page mv-discover-page mv-discover-v2">
      <div className="mv-page-head"><div><h1>{t(locale, "discover.title")}</h1><p>{t(locale, "discover.subtitle")}</p></div></div>
      <div className="mv-tabs mv-discover-tabs" aria-label={t(locale, "discover.title")}>{(["for-you", "movies", "series", "anime", "upcoming"] as const).map((item) => <button type="button" aria-pressed={tab === item} key={item} className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item === "for-you" ? t(locale, "discover.filters.all") : item === "movies" ? t(locale, "discover.filters.movies") : item === "series" ? t(locale, "discover.filters.series") : item === "anime" ? t(locale, "discover.filters.anime") : t(locale, "discover.sections.upcoming")}</button>)}</div>
      {tab === "for-you" ? (
        <SmartDiscoverExplore api={api} profile={profile} language={language} locale={locale} filters={filters} onFilters={onFilters} moodId={moodId} collectionId={collectionId} onMood={onMood} onCollection={onCollection} saved={saved} watchedIds={watchedIds} onOpen={onOpen} onPlay={onPlay} onToggleSaved={onToggleSaved ?? (() => undefined)} onFeedback={onFeedback} onResetFeedback={onResetFeedback} onOpenPerson={onOpenPerson} addonShelves={addonShelves} onNights={onNights} />
      ) : (
        <>
          {tab === "movies" && <>{row(t(locale, "discover.sections.trendingMovies"), { kind: "movie", feed: "trending", page: 1 })}{row(t(locale, "discover.filters.mostPopular"), { kind: "movie", feed: "popular", page: 1 })}{row(t(locale, "discover.filters.highestRated"), { kind: "movie", feed: "filter", sort: "vote_average.desc", voteMin: 200, page: 1 })}{row(t(locale, "discover.sections.newReleases"), { kind: "movie", feed: "recent", page: 1 })}{row(t(locale, "discover.sections.upcoming"), { kind: "movie", feed: "upcoming", page: 1 })}</>}
          {tab === "series" && <>{row(t(locale, "discover.sections.trendingSeries"), { kind: "tv", feed: "trending", page: 1 })}{row(t(locale, "discover.filters.mostPopular"), { kind: "tv", feed: "popular", page: 1 })}{row(t(locale, "discover.filters.highestRated"), { kind: "tv", feed: "filter", sort: "vote_average.desc", voteMin: 200, page: 1 })}{row(t(locale, "discover.sections.trendingAnime"), { kind: "tv", feed: "filter", status: 0, to: today, sort: "popularity.desc", page: 1 })}{row(t(locale, "discover.sections.newReleases"), { kind: "tv", feed: "filter", sort: "first_air_date.desc", page: 1 })}</>}
          {tab === "anime" && <>{row(t(locale, "discover.sections.trendingAnime"), { kind: "tv", feed: "filter", genre: 16, originalLanguage: "ja", sort: "popularity.desc", voteMin: 20, page: 1 })}{row(t(locale, "discover.filters.mostPopular"), { kind: "tv", feed: "filter", genre: 16, originalLanguage: "ja", sort: "popularity.desc", voteMin: 300, page: 1 })}{row(t(locale, "discover.filters.highestRated"), { kind: "tv", feed: "filter", genre: 16, originalLanguage: "ja", sort: "vote_average.desc", voteMin: 150, page: 1 })}{row(t(locale, "discover.sections.newReleases"), { kind: "tv", feed: "filter", genre: 16, originalLanguage: "ja", status: 0, to: today, sort: "popularity.desc", page: 1 })}{row(t(locale, "discover.sections.movies"), { kind: "movie", feed: "filter", genre: 16, originalLanguage: "ja", sort: "popularity.desc", page: 1 })}</>}
          {tab === "upcoming" && <>{row(t(locale, "discover.sections.upcoming"), { kind: "movie", feed: "upcoming", page: 1 })}{row(t(locale, "discover.sections.trendingSeries"), { kind: "tv", feed: "filter", from: today, sort: "popularity.desc", page: 1 })}{row(t(locale, "discover.sections.trendingAnime"), { kind: "movie", feed: "filter", genre: 16, originalLanguage: "ja", from: today, sort: "popularity.desc", page: 1 })}</>}
          {addonShelves}
        </>
      )}
    </div>
  );
}

function NightsDialog({ api, profile, language, locale, saved, initialMode, onClose, onOpenMedia, onPlay, onToggleSaved }: {
  api: Accounts; profile: string; language: string; locale: string; saved: string[];
  initialMode: "surprise" | "tonight";
  onClose: () => void;
  onOpenMedia: (media: MediaRecord) => void;
  onPlay: (media: MediaRecord) => void;
  onToggleSaved: (id: string, media?: MediaRecord) => void;
}) {
  const [mood, setMood] = useState("");
  const [genre, setGenre] = useState(0);
  const [originalLanguage, setOriginalLanguage] = useState("");
  const [maxRuntime, setMaxRuntime] = useState<number | null>(null);
  const [context, setContext] = useState<"alone" | "together" | "family">("alone");
  const [mode, setMode] = useState<"surprise" | "tonight">(initialMode);
  const [wizardOpen, setWizardOpen] = useState(initialMode === "tonight");
  const [step, setStep] = useState<1 | 2>(1);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [result, setResult] = useState<NightsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<NightErrorInfo | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const shownRef = useRef<Set<string>>(new Set());
  const lastAllowRelaxRef = useRef(false);
  const lastRequestRef = useRef<{ mode: "surprise" | "tonight"; allowRelaxTime: boolean }>({ mode: initialMode, allowRelaxTime: false });
  const autoRef = useRef(false);
  useEffect(() => () => controllerRef.current?.abort(), []);
  useEffect(() => {
    shownRef.current = new Set();
    lastAllowRelaxRef.current = false;
    setResult(null);
    setError(null);
  }, [mood, genre, originalLanguage, maxRuntime, context]);
  const request = useCallback(async (options: { mode?: "surprise" | "tonight"; allowRelaxTime?: boolean } = {}) => {
    controllerRef.current?.abort();
    const control = new AbortController();
    controllerRef.current = control;
    const targetMode = options.mode ?? mode;
    setMode(targetMode);
    lastRequestRef.current = { mode: targetMode, allowRelaxTime: Boolean(options.allowRelaxTime) };
    lastAllowRelaxRef.current = Boolean(options.allowRelaxTime);
    setLoading(true); setError(null);
    const body: NightRequestPayload = {
      context,
      limit: 5,
      ...(mood ? { mood } : {}),
      ...(genre ? { genre } : {}),
      ...(originalLanguage ? { originalLanguage } : {}),
      ...(maxRuntime ? { maxRuntime } : {}),
      ...(shownRef.current.size ? { exclude: Array.from(shownRef.current).slice(-20) } : {}),
      ...(options.allowRelaxTime ? { allowRelaxTime: true } : {}),
    };
    try {
      const response = await api.nights(profile, body, { language, locale }, control.signal);
      if (control.signal.aborted) return;
      setResult(response);
      if (response.suggestions.length) {
        const next = new Set(shownRef.current);
        for (const item of response.suggestions) next.add(item.id);
        shownRef.current = next;
      }
    } catch (failure) {
      if (!control.signal.aborted) setError(nightErrorInfo(failure));
    } finally {
      if (!control.signal.aborted) setLoading(false);
    }
  }, [api, profile, language, locale, mood, genre, originalLanguage, maxRuntime, context, mode]);
  useEffect(() => {
    if (initialMode !== "surprise" || autoRef.current) return;
    autoRef.current = true;
    void request({ mode: "surprise" });
  }, [initialMode, request]);
  const translate = useCallback((key: string, fallback: string) => {
    const value = t(locale, key);
    return value === key ? fallback : value;
  }, [locale]);
  const moodTitle = (item: { titleKey: string; title: string }) => translate(item.titleKey, item.title);
  const genreTitle = (item: { labelKey: string; label: string }) => translate(item.labelKey, item.label);
  const languageTitle = (item: { labelKey: string; label: string }) => translate(item.labelKey, item.label);
  const selectedMoodOption = fallbackMoods.find((item) => item.id === mood);
  const selectedGenreOption = genreOptions.find((item) => item.id === genre);
  const selectedLanguageOption = languageOptions.find((item) => item.code === originalLanguage);
  const contextKey = context === "alone" ? "nights.alone" : context === "together" ? "nights.together" : "nights.family";
  const summary = [
    selectedMoodOption ? moodTitle(selectedMoodOption) : "",
    selectedGenreOption ? genreTitle(selectedGenreOption) : "",
    selectedLanguageOption ? languageTitle(selectedLanguageOption) : "",
    maxRuntime ? maxRuntime + " min" : "",
    t(locale, contextKey),
  ].filter(Boolean);
  const openWizard = (targetStep: 1 | 2 = 1) => {
    setWizardOpen(true);
    setStep(targetStep);
  };
  const main = result?.suggestions[0];
  const alternatives = result?.suggestions.slice(1) ?? [];
  const mainReason = main ? result?.reasons?.[main.id] : undefined;
  const mainBackdrop = main ? artwork(main.Backdrop, "backdrop") : "";
  const pickCard = (media: MediaRecord, prominent = false) => {
    const reason = result?.reasons?.[media.id];
    const poster = artwork(media.Poster, "poster");
    const isSaved = saved.includes(media.id);
    if (!prominent) {
      return (
        <article className="mv-night-alt" key={media.id}>
          <button type="button" className="mv-night-alt-open" onClick={() => onOpenMedia(media)} aria-label={"Open " + media.Name}>
            <span className="mv-night-alt-art">{poster ? <img loading="lazy" decoding="async" referrerPolicy="no-referrer" src={poster} alt="" /> : <span className="mv-art-fallback"><Icon name="Movies" size={22} /></span>}</span>
            <span className="mv-night-alt-copy">
              <b>{media.Name}</b>
              <small>{[media.Date?.slice(0, 4), media.Runtime > 0 ? media.Runtime + " min" : t(locale, "nights.runtimeUnknown"), media.Rating != null ? "★ " + media.Rating.toFixed(1) : ""].filter(Boolean).join(" · ")}</small>
              {reason && <span className="mv-night-alt-reason">{reasonLabel(locale, reason)}</span>}
            </span>
          </button>
          <IconButton label={"Watch now " + media.Name} title={t(locale, "nights.watchNow")} className="mv-night-alt-play" onClick={() => onPlay(media)}><Icon name="Play" size={16} /></IconButton>
        </article>
      );
    }
    return (
      <article className="mv-night-pick prominent" key={media.id}>
        {mainBackdrop && <div className="mv-night-pick-backdrop" aria-hidden="true"><img loading="eager" decoding="async" referrerPolicy="no-referrer" src={mainBackdrop} alt="" /></div>}
        <div className="mv-night-pick-art">{poster ? <img loading="eager" decoding="async" referrerPolicy="no-referrer" src={poster} alt="" /> : <span className="mv-art-fallback"><Icon name="Movies" size={28} /></span>}</div>
        <div className="mv-night-pick-copy">
          <span className="mv-eyebrow">{t(locale, "nights.reasonLabel")}</span>
          <h3>{media.Name}</h3>
          <div className="mv-meta">
            {media.Date && <span>{media.Date.slice(0, 4)}</span>}
            <span>{media.Runtime > 0 ? media.Runtime + " min" : t(locale, "nights.runtimeUnknown")}</span>
            {media.Rating != null && <span className="mv-rating">★ {media.Rating.toFixed(1)}</span>}
            {(media.Genres ?? []).slice(0, 3).map((item) => <span key={item}>{item}</span>)}
          </div>
          {mainReason && <p className="mv-night-reason">{reasonLabel(locale, mainReason)}</p>}
          <div className="mv-actions">
            <button type="button" className="mv-btn primary" onClick={() => onPlay(media)}><Icon name="Play" size={16} /> {t(locale, "nights.watchNow")}</button>
            <button type="button" className="mv-btn" onClick={() => onOpenMedia(media)}>{t(locale, "nights.details")}</button>
            <button type="button" className={"mv-btn" + (isSaved ? " active" : "")} aria-pressed={isSaved} onClick={() => onToggleSaved(media.id, media)}><Icon name={isSaved ? "Check" : "Plus"} size={16} /> {isSaved ? t(locale, "nights.saved") : t(locale, "nights.save")}</button>
          </div>
        </div>
      </article>
    );
  };
  const wizard = (
    <div className="mv-night-wizard">
      <div className="mv-night-wizard-top">
        <div><span className="mv-eyebrow">{t(locale, "nights.find")}</span><p className="mv-muted">{t(locale, "nights.subtitle")}</p></div>
        <span className="mv-night-step-count" aria-label={step === 1 ? "Step 1 of 2" : "Step 2 of 2"}>{step} / 2</span>
      </div>
      {step === 1 ? (
        <>
          <section className="mv-night-wizard-section">
            <h3>{t(locale, "nights.wizard.moodHeading")}</h3>
            <div className="mv-night-mood-grid" role="group" aria-label={t(locale, "nights.mood")}>
              <button type="button" className={"mv-night-mood-card is-any" + (!mood ? " active" : "")} aria-pressed={!mood} onClick={() => setMood("")}><span>{t(locale, "nights.anyMood")}</span></button>
              {fallbackMoods.map((item, index) => (
                <button type="button" key={item.id} className={"mv-night-mood-card tone-" + (index % 7) + (mood === item.id ? " active" : "")} aria-pressed={mood === item.id} onClick={() => setMood(item.id)}><span>{moodTitle(item)}</span></button>
              ))}
            </div>
          </section>
          <section className="mv-night-wizard-section">
            <h3>{t(locale, "nights.genre")}</h3>
            <div className="mv-night-genre-grid" role="group" aria-label={t(locale, "nights.genre")}>
              <button type="button" className={"mv-night-genre-card is-any" + (!genre ? " active" : "")} aria-pressed={!genre} onClick={() => setGenre(0)}>{t(locale, "nights.anyGenre")}</button>
              {genreOptions.map((item, index) => (
                <button type="button" key={item.id} className={"mv-night-genre-card tone-" + (index % 5) + (genre === item.id ? " active" : "")} aria-pressed={genre === item.id} onClick={() => setGenre(item.id)}>{genreTitle(item)}</button>
              ))}
            </div>
          </section>
          <div className="mv-night-wizard-actions">
            <button type="button" className="mv-btn primary" onClick={() => setStep(2)}>{t(locale, "nights.wizard.continue")} <Icon name="Chevron" size={16} /></button>
          </div>
        </>
      ) : (
        <>
          <section className="mv-night-wizard-section">
            <h3>{t(locale, "nights.context")}</h3>
            <div className="mv-night-context-grid" role="group" aria-label={t(locale, "nights.context")}>
              {([["alone", "User", "nights.alone"], ["together", "Users", "nights.together"], ["family", "Heart", "nights.family"]] as const).map(([value, icon, key]) => (
                <button type="button" key={value} className={"mv-night-context-card" + (context === value ? " active" : "")} aria-pressed={context === value} onClick={() => setContext(value)}>
                  <span className="mv-night-context-icon"><Icon name={icon} size={20} /></span>
                  <b>{t(locale, key)}</b>
                </button>
              ))}
            </div>
            <p className="mv-muted mv-night-context-note">{t(locale, "nights.context.note")}</p>
          </section>
          <section className="mv-night-wizard-section">
            <h3><Icon name="Clock" size={16} /> {t(locale, "nights.time")}</h3>
            <div className="mv-night-duration-grid" role="group" aria-label={t(locale, "nights.time")}>
              <button type="button" className={"mv-night-duration-chip" + (maxRuntime === null ? " active" : "")} aria-pressed={maxRuntime === null} onClick={() => setMaxRuntime(null)}>{t(locale, "nights.anyTime")}</button>
              {[30, 60, 90, 120, 150, 180].map((value) => (
                <button type="button" key={value} className={"mv-night-duration-chip" + (maxRuntime === value ? " active" : "")} aria-pressed={maxRuntime === value} onClick={() => setMaxRuntime(value)}>{value} min</button>
              ))}
            </div>
          </section>
          <section className="mv-night-more">
            <button type="button" className="mv-night-more-toggle" aria-expanded={advancedOpen} onClick={() => setAdvancedOpen((value) => !value)}>
              <Icon name="Globe" size={16} /><span>{t(locale, "nights.moreOptions")}</span>
              <small>{selectedLanguageOption ? languageTitle(selectedLanguageOption) : t(locale, "nights.anyLanguage")}</small>
              <Icon name="Chevron" size={16} />
            </button>
            {advancedOpen && (
              <div className="mv-night-language-grid" role="group" aria-label={t(locale, "nights.language")}>
                <button type="button" className={"mv-chip" + (!originalLanguage ? " active" : "")} aria-pressed={!originalLanguage} onClick={() => setOriginalLanguage("")}>{t(locale, "nights.anyLanguage")}</button>
                {languageOptions.map((item) => (
                  <button type="button" key={item.code} className={"mv-chip" + (originalLanguage === item.code ? " active" : "")} aria-pressed={originalLanguage === item.code} onClick={() => setOriginalLanguage(item.code)}>{languageTitle(item)}</button>
                ))}
              </div>
            )}
          </section>
          <div className="mv-night-wizard-actions">
            <button type="button" className="mv-btn ghost" onClick={() => setStep(1)}><Icon name="ArrowLeft" size={16} /> {t(locale, "nights.wizard.back")}</button>
            <button type="button" className="mv-btn primary" disabled={loading} onClick={() => { setWizardOpen(false); void request({ mode: "tonight" }); }}>
              {loading ? <span className="mv-spinner" aria-hidden="true" /> : <Icon name="Nights" size={16} />} {t(locale, "nights.wizard.show")}
            </button>
          </div>
        </>
      )}
    </div>
  );
  return (
    <Modal title={t(locale, "nights.title")} onClose={onClose} wide>
      <div className="mv-nights-dialog">
        {wizardOpen ? wizard : (
          <div className="mv-night-stage">
            <div className="mv-night-stage-head">
              <div>
                <span className="mv-eyebrow">{t(locale, mode === "surprise" ? "nights.surprise" : "nights.find")}</span>
                <p className="mv-night-stage-lede">{mode === "surprise" ? t(locale, "nights.entry.description") : t(locale, "nights.subtitle")}</p>
              </div>
              {result && summary.length > 0 && <div className="mv-night-summary">{summary.map((item) => <span key={item}>{item}</span>)}</div>}
            </div>
            {loading && <div className="mv-night-loading" role="status"><span className="mv-spinner" aria-hidden="true" /><div><b>{t(locale, "nights.loading")}</b><p>{t(locale, "nights.entry.description")}</p></div></div>}
            {error && !loading && (
              <div className="mv-night-error" role="alert">
                <span className="mv-night-error-icon"><Icon name="Info" size={18} /></span>
                <div>
                  <b>{t(locale, error.key)}</b>
                  <div className="mv-actions">
                    {error.retryable && <button type="button" className="mv-btn compact primary" onClick={() => void request(lastRequestRef.current)}>{t(locale, "nights.retry")}</button>}
                    <button type="button" className="mv-btn compact ghost" onClick={() => openWizard(1)}>{t(locale, "nights.changeChoices")}</button>
                  </div>
                </div>
              </div>
            )}
            {!loading && !error && !result && (
              <div className="mv-night-welcome">
                <p>{t(locale, "nights.entry.description")}</p>
                <button type="button" className="mv-btn primary" onClick={() => openWizard(1)}><Icon name="Nights" size={16} /> {t(locale, "nights.find")}</button>
              </div>
            )}
            {!loading && !error && result?.relaxed && <div className="mv-night-notice" role="status">{t(locale, "nights.relaxed")}</div>}
            {!loading && !error && result && !result.suggestions.length && (
              <div className="mv-night-empty">
                <span className="mv-night-empty-icon"><Icon name="Nights" size={22} /></span>
                <h3>{t(locale, "nights.empty")}</h3>
                <p>{t(locale, "nights.emptyHint")}</p>
                <div className="mv-actions">
                  <button type="button" className="mv-btn primary" onClick={() => openWizard(1)}>{t(locale, "nights.changeChoices")}</button>
                  {maxRuntime !== null && context !== "family" && <button type="button" className="mv-btn" onClick={() => void request({ allowRelaxTime: true })}>{t(locale, "nights.relaxTime")}</button>}
                </div>
              </div>
            )}
            {!loading && !error && result && result.suggestions.length > 0 && (
              <>
                {main && pickCard(main, true)}
                {alternatives.length > 0 && (
                  <section className="mv-night-more-picks">
                    <h3>{t(locale, "nights.morePicks")}</h3>
                    <div className="mv-night-grid">{alternatives.map((media) => pickCard(media))}</div>
                  </section>
                )}
                <div className="mv-night-stage-actions">
                  <button type="button" className="mv-btn ghost" disabled={loading} onClick={() => void request({ allowRelaxTime: lastAllowRelaxRef.current })}><Icon name="Nights" size={16} /> {t(locale, "nights.reroll")}</button>
                  <button type="button" className="mv-btn" onClick={() => openWizard(1)}>{t(locale, "nights.find")}</button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

function ContinueWatching({ store, guest, api, profile, mediaCache, language, onCache, onResume, onViewDetails, onMarkWatched, onMarkUnwatched, onRemove, saved = [], onToggleSaved, showEmpty = false }: {
  store: ProfileStore | null; guest: Guest; api?: Accounts; profile?: string; language: string;
  mediaCache: Record<string, MediaRecord>;
  onCache: (id: string, media: MediaRecord) => void;
  onResume: (entryId: string, media: MediaRecord, episode?: Chapter, episodes?: Chapter[]) => void;
  onViewDetails: (parentId: string) => void;
  onMarkWatched: (entryId: string, name: string, duration: number) => void;
  onMarkUnwatched?: (entryId: string, name: string, duration: number) => void;
  onRemove: (entryId: string) => void;
  saved?: string[];
  onToggleSaved?: (id: string, media?: MediaRecord) => void;
  showEmpty?: boolean;
}) {
  const entries = useMemo(() => {
    const raw = store
      ? Array.from(store.view.history, ([id, p]) => ({ id, ...p, name: id }))
      : Object.entries(guest.progress).map(([id, p]) => ({ id, ...p }));
    const seen = new Set<string>();
    return raw.filter((entry) => Number.isFinite(entry.position) && entry.position > 0 && !entry.completed && !!entry.id && !isLiveChannelId(entry.id) && !seen.has(entry.id) && seen.add(entry.id)).slice(0, 12);
  }, [store?.view.history, guest.progress]);
  const [episodes, setEpisodes] = useState<Record<string, Chapter>>({});
  const [episodeLists, setEpisodeLists] = useState<Record<string, Chapter[]>>({});
  const [unavailable, setUnavailable] = useState<Record<string, boolean>>({});
  const [menu, setMenu] = useState<{ id: string; left: number; top: number } | null>(null);
  const cacheRef = useRef(mediaCache);
  cacheRef.current = mediaCache;
  const entryKey = entries.map(entry => entry.id).join(",");
  useEffect(() => {
    if (!api) return;
    const control = new AbortController();
    setEpisodes({});
    setEpisodeLists({});
    setUnavailable({});
    const parents = new Set<string>();
    const seasons = new Map<string, Array<{ id: string; number: number; season: number; episode: number }>>();
    const jobs: Array<() => Promise<void>> = [];
    for (const entry of entries) {
      const identity = canonicalMediaIdentity(entry.id);
      if (identity.provider !== "tmdb") continue;
      if (!cacheRef.current[identity.parentId] && !parents.has(identity.parentId)) {
        parents.add(identity.parentId);
        jobs.push(async () => {
          try {
            const result = await requestDiscovery(api, profile, { kind: identity.kind, feed: "details", id: identity.number, page: 1, language }, control.signal);
            if (!control.signal.aborted && result.Items[0]) onCache(identity.parentId, result.Items[0]);
            else if (!control.signal.aborted) setUnavailable(current => ({ ...current, [identity.parentId]: true }));
          } catch { if (!control.signal.aborted) setUnavailable(current => ({ ...current, [identity.parentId]: true })); }
        });
      }
      if (identity.kind === "tv" && identity.season !== undefined && identity.episode !== undefined) {
        const key = identity.parentId + ":s" + identity.season;
        const list = seasons.get(key) ?? [];
        list.push({ id: entry.id, number: identity.number, season: identity.season, episode: identity.episode });
        seasons.set(key, list);
      }
    }
    for (const [key, group] of seasons) {
      jobs.push(async () => {
        try {
          const { number, season } = group[0];
          const result = await requestDiscovery(api, profile, { kind: "tv", feed: "details", id: number, season, page: 1, language }, control.signal);
          if (control.signal.aborted) return;
          const list = result.Items[0]?.Episodes ?? [];
          if (list.length) setEpisodeLists(current => ({ ...current, [key]: list }));
          const found: Record<string, Chapter> = {}, missing: Record<string, boolean> = {};
          for (const entry of group) {
            const episode = list.find(item => item.Season === entry.season && item.Number === entry.episode);
            if (episode) found[entry.id] = episode;
            else missing[entry.id] = true;
          }
          if (Object.keys(found).length) setEpisodes(current => ({ ...current, ...found }));
          if (Object.keys(missing).length) setUnavailable(current => ({ ...current, ...missing }));
        } catch { if (!control.signal.aborted) {
          const missing: Record<string, boolean> = {};
          for (const entry of group) missing[entry.id] = true;
          setUnavailable(current => ({ ...current, ...missing }));
        } }
      });
    }
    let next = 0;
    void Promise.all(Array.from({ length: Math.min(3, jobs.length) }, async () => {
      while (!control.signal.aborted && next < jobs.length) await jobs[next++]();
    }));
    return () => control.abort();
  }, [entryKey, api, profile, language, onCache]);
  useEffect(() => {
    if (!menu) return;
    const target = document.getElementById("root") ?? document.body;
    const close = (event: PointerEvent) => {
      const node = event.target as Element | null;
      if (node?.closest?.(".mv-context-menu, .mv-continue-menu-btn")) return;
      setMenu(null);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(null);
    };
    const dismiss = () => setMenu(null);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", key);
    window.addEventListener("resize", dismiss);
    target.addEventListener("scroll", dismiss, true);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", key);
      window.removeEventListener("resize", dismiss);
      target.removeEventListener("scroll", dismiss, true);
    };
  }, [menu]);
  const pending = entries.some((entry) => {
    const identity = canonicalMediaIdentity(entry.id);
    if (identity.provider !== "tmdb") return false;
    if (unavailable[entry.id] || (unavailable[identity.parentId] && !mediaCache[identity.parentId])) return false;
    if (!api) return false;
    if (!mediaCache[identity.parentId]) return true;
    if (identity.kind === "tv" && identity.season !== undefined && identity.episode !== undefined && !episodes[entry.id]) return true;
    return false;
  });
  const visibleEntries = entries.filter((entry) => {
    const identity = canonicalMediaIdentity(entry.id);
    const media = mediaCache[identity.parentId];
    if (!media || unavailable[entry.id]) return false;
    if (identity.kind === "tv" && identity.season !== undefined && identity.episode !== undefined && !episodes[entry.id]) return false;
    return true;
  });
  if (pending && !visibleEntries.length) {
    return (
      <section className="mv-row">
        <ContentShelf label="Continue Watching" header={<h2>Continue Watching</h2>}>
          {entries.slice(0, Math.max(1, Math.min(entries.length, 4))).map((entry) => (
            <article key={entry.id} className="mv-continue-card-wrap mv-continue-skeleton" aria-busy="true" aria-label="Loading continue watching item">
              <div className="mv-continue-card" role="presentation">
                <span className="mv-continue-art mv-skeleton-art" />
                <span className="mv-skeleton-line wide" />
                <span className="mv-skeleton-line" />
                <span className="mv-skeleton-line short" />
              </div>
            </article>
          ))}
        </ContentShelf>
      </section>
    );
  }
  if (!visibleEntries.length) return showEmpty ? <div className="mv-empty-compact"><div><h3>No resumable titles</h3><p>Unfinished movies and episodes appear here. Live broadcasts are available in Live TV.</p></div></div> : null;
  return (
    <section className="mv-row">
      <ContentShelf label="Continue Watching" header={<div className="mv-shelf-title"><h2>Continue Watching</h2></div>}>
        {visibleEntries.map((entry) => {
          const identity = canonicalMediaIdentity(entry.id);
          const parentId = identity.parentId;
          const media = mediaCache[parentId];
          const episode = episodes[entry.id];
          const seasonNumber = identity.season;
          const episodeNumber = identity.episode;
          const durationValid = Number.isFinite(entry.duration) && entry.duration > 0;
          const percent = durationValid ? Math.max(0, Math.min(100, Math.round((entry.position / entry.duration) * 100))) : 0;
          const episodeLabel = seasonNumber !== undefined && episodeNumber !== undefined ? "S" + seasonNumber + " E" + episodeNumber : "";
          const isMovie = identity.kind === "movie";
          const isSeries = !isMovie;
          const metadataUnavailable = Boolean(unavailable[parentId]) || (!media && identity.provider !== "tmdb");
          const resolving = !media && identity.provider === "tmdb" && !metadataUnavailable;
          if (resolving) {
            return (
              <article key={entry.id} className="mv-continue-card-wrap mv-continue-skeleton" aria-busy="true" aria-label="Loading continue watching item">
                <div className="mv-continue-card" role="presentation">
                  <span className="mv-continue-art mv-skeleton-art" />
                  <span className="mv-skeleton-line wide" />
                  <span className="mv-skeleton-line" />
                  <span className="mv-skeleton-line short" />
                </div>
              </article>
            );
          }
          const title = media?.Name || "Metadata unavailable";
          const episodeTitle = episode?.Name || "";
          const art = episode ? artwork(episode.Still, "still") || artwork(media?.Backdrop, "backdrop") || artwork(media?.Poster, "poster") : artwork(media?.Backdrop, "backdrop") || artwork(media?.Poster, "poster");
          const canResume = Boolean(media && !metadataUnavailable && (!episodeLabel || episode));
          const remaining = metadataUnavailable ? "Legacy progress recorded on this device" : durationValid ? remainingLabel({ position: entry.position, duration: entry.duration, completed: false }) : "Duration unavailable";
          const actionName = title + (episodeLabel ? " " + episodeLabel : "");
          const resume = () => {
            if (media && canResume) onResume(entry.id, media, episode, episode && seasonNumber !== undefined ? episodeLists[parentId + ":s" + seasonNumber] : undefined);
            else onViewDetails(parentId);
          };
          const openMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
            if (menu?.id === entry.id) { setMenu(null); return; }
            const rect = event.currentTarget.getBoundingClientRect();
            const width = 238;
            const left = Math.max(12, Math.min(rect.right - width + 8, window.innerWidth - width - 12));
            const below = rect.bottom + 6;
            const top = below + 230 <= window.innerHeight ? below : Math.max(12, rect.top - 224);
            setMenu({ id: entry.id, left, top });
          };
          const savedParent = saved.includes(parentId);
          return (
            <article key={entry.id} className="mv-continue-card-wrap">
              <button type="button" className="mv-continue-card" aria-label={"Resume watching " + actionName} disabled={!media} onClick={resume}>
                <span className="mv-continue-art">
                  {art ? <img src={art} alt="" /> : <span className="mv-art-fallback"><Icon name={metadataUnavailable ? "Info" : "Play"} /></span>}
                  {!metadataUnavailable && <span className="mv-continue-play" aria-hidden="true"><Icon name="Play" size={19} /></span>}
                  {durationValid && !metadataUnavailable && <span className="mv-progress" aria-hidden="true"><span style={{ width: percent + "%" }} /></span>}
                </span>
                <span className="mv-continue-copy">
                  <b>{title}</b>
                  <small>{metadataUnavailable ? "Metadata unavailable · " + (episodeLabel || (isMovie ? "Movie" : "Episode")) : episodeLabel ? [episodeLabel, episodeTitle].filter(Boolean).join(" · ") : isSeries ? "Series" : "Movie"}</small>
                  <small className="mv-continue-remaining">{remaining}</small>
                </span>
              </button>
              <IconButton label={"More actions for " + title} title="More actions" className="mv-continue-menu-btn" onClick={openMenu}><Icon name="More" size={18} /></IconButton>
              {menu?.id === entry.id && createPortal(
                <div className="mv-context-menu" role="menu" aria-label={"Actions for " + title} style={{ left: menu.left, top: menu.top }}>
                  <button type="button" role="menuitem" disabled={metadataUnavailable} onClick={() => { setMenu(null); onViewDetails(parentId); }}><Icon name="Info" size={15} /> View Details</button>
                  <button type="button" role="menuitem" onClick={() => { setMenu(null); onMarkWatched(entry.id, actionName, durationValid ? entry.duration : Math.max(1, Math.floor(entry.position))); }}><Icon name="Check" size={15} /> Mark Watched</button>
                  {onMarkUnwatched && <button type="button" role="menuitem" onClick={() => { setMenu(null); onMarkUnwatched(entry.id, actionName, durationValid ? entry.duration : Math.max(1, Math.floor(entry.position))); }}><Icon name="ArrowLeft" size={15} /> Mark Unwatched</button>}
                  <button type="button" role="menuitem" onClick={() => { setMenu(null); onRemove(entry.id); }}><Icon name="Trash" size={15} /> Remove from Continue Watching</button>
                  {onToggleSaved && media && <button type="button" role="menuitem" onClick={() => { setMenu(null); onToggleSaved(parentId, media); }}><Icon name={savedParent ? "Check" : "Plus"} size={15} /> {savedParent ? "Remove from Watchlist" : "Add to Watchlist"}</button>}
                </div>,
                document.getElementById("root") ?? document.body,
              )}
            </article>
          );
        })}
      </ContentShelf>
    </section>
  );
}

function personAge(birthday?: string, deathday?: string): number | undefined {
  if (!birthday) return undefined;
  const birth = new Date(birthday);
  if (Number.isNaN(birth.getTime())) return undefined;
  const end = deathday ? new Date(deathday) : new Date();
  if (Number.isNaN(end.getTime())) return undefined;
  let age = end.getFullYear() - birth.getFullYear();
  const month = end.getMonth() - birth.getMonth();
  if (month < 0 || (month === 0 && end.getDate() < birth.getDate())) age -= 1;
  return age >= 0 && age < 130 ? age : undefined;
}
function formatPersonDate(value?: string): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}
type CreditRole = "acting" | "directing" | "writing" | "production" | "crew";
function creditRole(credit: PersonCredit): CreditRole {
  const department = (credit.department ?? "").toLowerCase();
  const job = (credit.job ?? "").toLowerCase();
  if (department === "directing" || job.includes("director") || job === "creator") return "directing";
  if (department === "writing" || job.includes("writer") || job.includes("screenplay") || job === "novel" || job === "story") return "writing";
  if (department === "production" || job.includes("producer")) return "production";
  if (credit.character || (credit.character === "" && !credit.job)) return "acting";
  return "crew";
}
function creditToMedia(credit: PersonCredit): MediaRecord {
  return {
    id: credit.id, Name: credit.name, Date: credit.date ?? "", Language: credit.language ?? "", Overview: credit.overview ?? "",
    Rating: credit.rating, Runtime: 0, Poster: credit.poster ?? "", Backdrop: credit.backdrop ?? "", Genres: [], Cast: null,
    Crew: null, Seasons: null, Episodes: null, Related: null,
  };
}

function PersonDetailsPage({ api, profile, personId, initial, onBack, onOpenMedia }: {
  api: Accounts; profile?: string; personId: string; initial?: { name: string; profile?: string }; onBack: () => void; onOpenMedia: (id: string) => void;
}) {
  const [person, setPerson] = useState<PersonDetails>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [typeFilter, setTypeFilter] = useState<"all" | "movie" | "tv" | "anime">("all");
  const [roleFilter, setRoleFilter] = useState<"all" | CreditRole>("all");
  const [sort, setSort] = useState<"popularity" | "date" | "rating">("popularity");
  const [limit, setLimit] = useState(24);
  useEffect(() => {
    const control = new AbortController();
    const numericId = personId.split(":").pop() || personId;
    setLoading(true); setError(""); setPerson(undefined); setExpanded(false);
    (profile ? api.person(profile, numericId, control.signal) : api.publicPerson(numericId, control.signal)).then(
      (data) => { if (!control.signal.aborted) { setPerson(data); setLoading(false); } },
      (failure) => { if (!control.signal.aborted) { setError(errorMessage(failure)); setLoading(false); } },
    );
    return () => control.abort();
  }, [api, profile, personId]);
  useEffect(() => { setLimit(24); }, [typeFilter, roleFilter, sort]);
  const credits = person?.credits ?? [];
  const presentRoles = useMemo(() => {
    const set = new Set<CreditRole>();
    for (const credit of credits) set.add(creditRole(credit));
    return Array.from(set);
  }, [credits]);
  const uniqueCredits = useMemo(() => {
    const seen = new Set<string>();
    return credits.filter((credit) => {
      if (seen.has(credit.id)) return false;
      seen.add(credit.id);
      return true;
    });
  }, [credits]);
  const knownFor = useMemo(() => [...uniqueCredits].sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0)).slice(0, 10), [uniqueCredits]);
  const filmography = useMemo(() => {
    const seen = new Set<string>();
    const rows = uniqueCredits.filter((credit) => {
      if (typeFilter === "movie" && credit.mediaType !== "movie") return false;
      if (typeFilter === "tv" && credit.mediaType !== "tv") return false;
      if (typeFilter === "anime" && !credit.anime) return false;
      if (roleFilter !== "all" && creditRole(credit) !== roleFilter) return false;
      if (seen.has(credit.id)) return false;
      seen.add(credit.id);
      return true;
    });
    if (sort === "date") rows.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    else if (sort === "rating") rows.sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1) || (b.popularity ?? 0) - (a.popularity ?? 0));
    else rows.sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
    return rows;
  }, [uniqueCredits, typeFilter, roleFilter, sort]);
  const shown = person ?? (loading ? { name: initial?.name ?? "Person", profile: initial?.profile } : undefined);
  const bio = person?.biography ?? "";
  const longBio = bio.length > 360 || bio.split(/\n+/).filter((line) => line.trim()).length > 3;
  const age = personAge(person?.birthday, person?.deathday);
  const roleLabels: Record<CreditRole, string> = { acting: "Acting", directing: "Directing", writing: "Writing", production: "Production", crew: "Other" };
  return (
    <div className="mv-person-details-page">
      <PageBackButton onClick={onBack} />
      {!shown && loading ? <div className="mv-page"><div className="mv-hero-skeleton"><span /><span /><span /></div></div> : error ? <div className="mv-page"><div className="mv-inline-error" role="alert">{error}</div></div> : shown ? (
        <>
          <header className="mv-person-header">
            <div className="mv-person-portrait-frame">
              {artwork(shown.profile, "poster") ? <img className="mv-person-portrait-photo" src={artwork(shown.profile, "poster")} alt={shown.name} decoding="async" /> : <div className="mv-person-portrait-missing" aria-label="Portrait unavailable"><span>{shown.name.slice(0, 1)}</span></div>}
            </div>
            <div className="mv-person-summary">
              <span className="mv-eyebrow">{person?.knownForDepartment || (loading ? "Loading biography…" : "Person")}</span>
              <h1>{shown.name}</h1>
              {person && (
                <dl className="mv-person-facts">
                  {person.birthday && <div><dt>Birth date</dt><dd>{formatPersonDate(person.birthday)}</dd></div>}
                  {age !== undefined && <div><dt>Age</dt><dd>{age}{person.deathday ? " (at death)" : ""}</dd></div>}
                  {person.placeOfBirth && <div><dt>Birthplace</dt><dd>{person.placeOfBirth}</dd></div>}
                  {person.knownForDepartment && <div><dt>Profession</dt><dd>{person.knownForDepartment}</dd></div>}
                </dl>
              )}
              {loading && !person ? <div className="mv-person-bio-skeleton"><span /><span /><span /></div> : bio ? (
                <>
                  <p className={"mv-person-biography" + (expanded ? "" : " clamped")}>{bio}</p>
                  {longBio && <button type="button" className="mv-link" onClick={() => setExpanded((value) => !value)}>{expanded ? "Read less" : "Read more"}</button>}
                  {expanded && <p className="mv-person-source">Biography source: TMDB</p>}
                </>
              ) : <p className="mv-muted">No biography is available for this person.</p>}
            </div>
          </header>
          <div className="mv-person-sections">
            {loading && !person && <section className="mv-section"><div className="mv-section-head"><h2>Known for</h2></div><SkeletonCards count={6} /></section>}
            {knownFor.length > 0 && (
              <section className="mv-section">
                <ContentShelf label="Known for" header={<h2>Known for</h2>}>{knownFor.map((credit) => {
                  const media = creditToMedia(credit);
                  return <Poster key={credit.id} media={media} onOpen={() => onOpenMedia(credit.id)} />;
                })}</ContentShelf>
              </section>
            )}
            <section className="mv-section mv-person-filmography">
              <div className="mv-section-head"><h2>Filmography</h2></div>
              {!person && loading ? <SkeletonCards count={12} /> : (
                <>
                  <div className="mv-person-filter-row">
                    <div className="mv-result-tabs">{(["all", "movie", "tv", "anime"] as const).map((type) => <button type="button" key={type} className={typeFilter === type ? "active" : ""} onClick={() => setTypeFilter(type)}>{type === "all" ? "All" : type === "movie" ? "Movies" : type === "tv" ? "Series" : "Anime"}</button>)}</div>
                    <label className="mv-field inline">Sort<select value={sort} onChange={(event) => setSort(event.currentTarget.value as typeof sort)}><option value="popularity">Popularity</option><option value="date">Release date</option><option value="rating">Rating</option></select></label>
                  </div>
                  {presentRoles.length > 1 && <div className="mv-result-tabs mv-person-role-tabs"><button type="button" className={roleFilter === "all" ? "active" : ""} onClick={() => setRoleFilter("all")}>All roles</button>{(["acting", "directing", "writing", "production", "crew"] as CreditRole[]).filter((role) => presentRoles.includes(role)).map((role) => <button type="button" key={role} className={roleFilter === role ? "active" : ""} onClick={() => setRoleFilter(role)}>{roleLabels[role]}</button>)}</div>}
                  {filmography.length ? <><div className="mv-grid">{filmography.slice(0, limit).map((credit) => {
                    const media = creditToMedia(credit);
                    return <Poster key={credit.id} media={media} onOpen={() => onOpenMedia(credit.id)} />;
                  })}</div>{filmography.length > limit && <div className="mv-pagination"><button type="button" className="mv-btn primary" onClick={() => setLimit((value) => value + 24)}>Load more ({filmography.length - limit} remaining)</button></div>}</> : <div className="mv-empty-compact"><div><h3>No credits match these filters</h3><p>Try another role, media type or sort option.</p></div></div>}
                </>
              )}
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
}

function addonMetaToMedia(meta: AddonMeta): MediaRecord {
  return {
    id: meta.id, Name: meta.name, Date: meta.year, Language: typeof meta.raw.originalLanguage === "string" ? meta.raw.originalLanguage : "",
    Overview: meta.description, Rating: meta.rating, Runtime: 0, Poster: meta.poster, Backdrop: meta.background,
    Logo: meta.logo || undefined, IMDB: /^tt[0-9]/i.test(meta.originalId) ? meta.originalId : undefined, Genres: meta.genres,
    Cast: null, Crew: null, Seasons: null, Episodes: null, Related: [],
  };
}

const AddonCatalogShelf = React.memo(function AddonCatalogShelf({ addon, catalog, account, onOpen, onViewAll }: {
  addon: LocalAddon; catalog: ManifestCatalog; account?: string;
  onOpen: (addon: LocalAddon, meta: AddonMeta) => void; onViewAll: (addon: LocalAddon, catalog: ManifestCatalog) => void;
}) {
  const { row, near } = useNearShelf();
  const [data, setData] = useState<AddonCatalogResult>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const title = catalog.name || addon.manifest.name;
  useEffect(() => {
    if (!near) return;
    let active = true;
    setLoading(true); setError(""); setData(undefined);
    if (catalog.type !== "movie" && catalog.type !== "series") { setLoading(false); return; }
    fetchAddonCatalog(addon, catalog.type, catalog, {}, account).then(
      (result) => { if (active) { setData(result); setLoading(false); } },
      (failure) => { if (active) { setError(errorMessage(failure)); setLoading(false); } },
    );
    return () => { active = false; };
  }, [addon.origin, addon.manifest.id, catalog.id, catalog.type, account, near]);
  if (!near || loading) return <section ref={row} className="mv-row mv-addon-shelf" aria-busy="true"><div className="mv-shelf-head standalone"><h2>{title}</h2><button type="button" className="mv-view-all" onClick={() => onViewAll(addon, catalog)}>View all</button></div><SkeletonCards count={6} shelf /></section>;
  if (error) return <section className="mv-row"><div className="mv-shelf-head standalone"><h2>{title}</h2><span className="mv-addon-provider-note">{addon.manifest.name}</span></div><p className="mv-empty">Provider catalogue unavailable: {error}</p></section>;
  if (!data?.metas.length) return null;
  return (
    <section ref={row} className="mv-row mv-addon-shelf">
      <ContentShelf label={title} memoryKey={JSON.stringify([addon.manifest.id, catalog.type, catalog.id])} header={<div className="mv-shelf-title"><h2>{title}</h2><span className="mv-addon-provider-note">{addon.manifest.name} · {catalog.type}</span><button type="button" className="mv-view-all" onClick={() => onViewAll(addon, catalog)}>View all</button></div>}>
        {data.metas.map((meta) => <Poster key={meta.id} media={addonMetaToMedia(meta)} onOpen={() => onOpen(addon, meta)} />)}
      </ContentShelf>
    </section>
  );
});

function AddonCataloguePage({ addon, catalog, account, onOpen, onBack }: {
  addon: LocalAddon; catalog: ManifestCatalog; account?: string;
  onOpen: (addon: LocalAddon, meta: AddonMeta) => void; onBack: () => void;
}) {
  const [metas, setMetas] = useState<AddonMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const requestRef = useRef(0);
  const title = catalog.name || addon.manifest.name;
  const load = useCallback(async (skip: number, replace: boolean) => {
    if (catalog.type !== "movie" && catalog.type !== "series") return;
    const request = ++requestRef.current;
    setLoading(true); setError("");
    try {
      const result = await fetchAddonCatalog(addon, catalog.type, catalog, skip > 0 ? { skip } : {}, account);
      if (request !== requestRef.current) return;
      setMetas((current) => {
        if (replace) return result.metas;
        const seen = new Set(current.map((meta) => meta.id));
        return [...current, ...result.metas.filter((meta) => !seen.has(meta.id))];
      });
      setHasMore(result.hasMore); setLoading(false);
    } catch (failure) { if (request === requestRef.current) { setError(errorMessage(failure)); setLoading(false); } }
  }, [addon, catalog.id, catalog.type, account]);
  useEffect(() => {
    setMetas([]); setHasMore(false);
    void load(0, true);
    return () => { requestRef.current += 1; };
  }, [addon.origin, catalog.id, catalog.type, account]);
  return (
    <div className="mv-catalogue-page">
      <PageBackButton onClick={onBack} />
      <div className="mv-page">
        <div className="mv-page-head"><div><span className="mv-eyebrow">{addon.manifest.name}</span><h1>{title}</h1><p>{catalog.type === "movie" ? "Movies" : "Series"} from this provider. Independent provider pagination.</p></div></div>
        {error && <div className="mv-inline-error" role="alert">{error} <button type="button" className="mv-btn compact" onClick={() => void load(metas.length, metas.length === 0)}>Retry</button></div>}
        {metas.length ? <div className="mv-grid">{metas.map((meta) => <Poster key={meta.id} media={addonMetaToMedia(meta)} onOpen={() => onOpen(addon, meta)} />)}</div> : loading ? <SkeletonCards count={12} /> : !error ? <div className="mv-empty-compact"><div><h3>No titles available</h3><p>This provider catalogue returned no items.</p></div></div> : null}
        {loading && metas.length > 0 && <div className="mv-grid mv-load-more-grid"><SkeletonCards count={4} /></div>}
        {!loading && metas.length > 0 && <div className="mv-pagination">{hasMore ? <button type="button" className="mv-btn primary" onClick={() => void load(metas.length, false)}>Load more</button> : <span>End of results</span>}</div>}
      </div>
    </div>
  );
}

function AddonDetailsPage({ addon, initial, account, history, onWatch, onBack }: {
  addon: LocalAddon; initial: AddonMeta; account?: string;
  history: Map<string, { position: number; duration: number; completed: boolean; series?: string }>;
  onWatch: (target: WatchTarget) => void; onBack: () => void;
}) {
  const [meta, setMeta] = useState<AddonMeta>(initial);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [season, setSeason] = useState<number>();
  const [animeExpanded, setAnimeExpanded] = useState(false);
  useEffect(() => {
    let active = true;
    setMeta(initial); setLoading(true); setError(""); setSeason(undefined);
    if (!addonSupports(addon.manifest, "meta", initial.type, initial.originalId)) { setLoading(false); return; }
    fetchAddonMeta(addon, initial.type, initial.originalId, account).then(
      (result) => { if (active) { setMeta(result); setLoading(false); } },
      (failure) => { if (active) { setError(errorMessage(failure)); setLoading(false); } },
    );
    return () => { active = false; };
  }, [addon.origin, addon.manifest.id, initial.id, account]);
  const seasons = useMemo(() => Array.from(new Set(meta.videos.map((video) => video.season))).sort((a, b) => a - b), [meta.videos]);
  useEffect(() => {
    if (season === undefined && seasons.length) setSeason(seasons.find((value) => value > 0) ?? seasons[0]);
  }, [seasons, season]);
  const episodes = useMemo(() => {
    const seasonVideos = meta.videos.filter((video) => video.season === season);
    const nextUpcomingIndex = seasonVideos.findIndex((video) => {
      if (!video.released) return false;
      const ts = Date.parse(video.released);
      return Number.isFinite(ts) && ts > Date.now();
    });
    return nextUpcomingIndex >= 0 ? seasonVideos.slice(0, nextUpcomingIndex + 1) : seasonVideos;
  }, [meta.videos, season]);
      function targetFor(video?: AddonVideo): WatchTarget | undefined {
    if (meta.type === "series" && !video?.id) return undefined;
    const sourceId = video?.id ?? meta.originalId;
    const key = addonSourceId(addon.manifest.id, meta.type, sourceId);
    const isReleased = (item: AddonVideo) => {
      if (!item.released) return true;
      const ts = Date.parse(item.released);
      return !Number.isFinite(ts) || ts <= Date.now();
    };
    const seasonVideos = video ? meta.videos.filter((item) => item.season === video.season) : [];
    const nextUpcomingIndex = seasonVideos.findIndex((item) => !isReleased(item));
    const visibleSeasonVideos = nextUpcomingIndex >= 0 ? seasonVideos.slice(0, nextUpcomingIndex + 1) : seasonVideos;
    return {
      key, sourceKind: "addon", mediaId: key, mediaType: meta.type, title: meta.name, overview: meta.description,
      logo: meta.logo || undefined, backdrop: meta.background || undefined, sourceBaseId: sourceId, addon,
      episode: video ? {
        season: video.season, number: video.episode, title: video.title, id: video.id, overview: video.overview,
        still: artwork(video.thumbnail, "still") || undefined,
        runtime: video.runtime ? Number(video.runtime.replace(/[^0-9]/g, "")) || undefined : undefined,
        date: video.released || undefined, rating: null,
      } : undefined,
      ...(video ? {
        season: video.season,
        episodes: visibleSeasonVideos.map((item) => ({
          season: item.season, number: item.episode, title: item.title, id: item.id, overview: item.overview,
          still: artwork(item.thumbnail, "still") || undefined,
          runtime: item.runtime ? Number(item.runtime.replace(/[^0-9]/g, "")) || undefined : undefined,
          date: item.released || undefined, rating: null,
        })),
      } : {}),
    };
  }
  function openWatch(video?: AddonVideo) {
    const target = targetFor(video);
    if (target) onWatch(target);
  }
  const isReleasedVideo = (video: AddonVideo) => {
    if (!video.released) return true;
    const ts = Date.parse(video.released);
    return !Number.isFinite(ts) || ts <= Date.now();
  };
  const heroEpisode = meta.type === "series"
    ? (episodes.find((video) => {
        const progress = history.get(addonSourceId(addon.manifest.id, "series", video.id));
        return Boolean(progress && !progress.completed && progress.position > 0 && isReleasedVideo(video));
      }) ?? episodes.find((video) => isReleasedVideo(video) && !history.get(addonSourceId(addon.manifest.id, "series", video.id))?.completed)
      ?? episodes.find(isReleasedVideo)
      ?? episodes[0]
      ?? meta.videos[0])
    : undefined;
  const heroKey = addonSourceId(addon.manifest.id, meta.type, heroEpisode?.id ?? meta.originalId);
  const heroProgress = history.get(heroKey);
  const backdrop = meta.background;
  return (
    <div className="mv-detail-page mv-addon-detail-page">
      <PageBackButton onClick={onBack} />
      <section className="mv-detail-hero">
        <CinematicBackdrop path={backdrop} priority />
        <div className="mv-hero-copy">
          <span className="mv-eyebrow">{meta.type === "series" ? "Series" : "Film"} · {addon.manifest.name}</span>
          {meta.logo ? <><img className="mv-hero-logo" src={meta.logo} alt={meta.name} /><h1 className="sr-only">{meta.name}</h1></> : <h1>{meta.name}</h1>}
          <div className="mv-meta">
            {meta.year && <span>{meta.year}</span>}
            {meta.releaseInfo && <span>{meta.releaseInfo}</span>}
            {meta.rating != null && <span className="mv-rating">★ {meta.rating.toFixed(1)}</span>}
            {meta.runtime && <span>{meta.runtime}</span>}
            {meta.genres.slice(0, 4).map((genre) => <span key={genre}>{genre}</span>)}
          </div>
          {meta.description && <p className={animeExpanded ? "" : "clamped"}>{meta.description}</p>}
          {meta.description?.length > 240 && <button type="button" className="mv-link" onClick={() => setAnimeExpanded((value) => !value)}>{animeExpanded ? "Show less" : "Read more"}</button>}
          {error && <div className="mv-inline-error" role="alert">Metadata refresh failed; showing catalogue summary. {error}</div>}
          <div className="mv-actions"><button type="button" className="mv-btn primary" onClick={() => openWatch(heroEpisode)}><Icon name="Play" /> {heroProgress && !heroProgress.completed && heroProgress.position > 0 ? "Resume watching" : "Watch now"}</button>{meta.poster && <span className="mv-addon-poster-thumb"><img src={meta.poster} alt="" /></span>}</div>
        </div>
      </section>
      {meta.type === "series" && seasons.length > 0 && (
        <section className="mv-section">
          <div className="mv-section-head"><h2>Episodes{episodes.length ? " · " + episodes.length : ""}</h2>{seasons.length > 12 && <label className="mv-field inline mv-season-select">Jump to season<select aria-label="Season selector" value={season ?? 0} onChange={(event) => setSeason(Number(event.currentTarget.value))}>{seasons.map((value) => <option key={value} value={value}>{value === 0 ? "Specials" : "Season " + value}</option>)}</select></label>}</div>
          {seasons.length > 1 && <div className="mv-season-shelf mv-addon-season-shelf" role="listbox" aria-label="Select season" aria-orientation="horizontal">{seasons.map((value) => { const selected = value === season; return <button type="button" role="option" aria-selected={selected} className={"mv-season-card mv-addon-season-card" + (selected ? " selected" : "")} key={value} onClick={() => setSeason(value)}><span className="mv-season-poster"><span className="mv-season-poster-fallback" aria-hidden="true"><Icon name="Series" size={24} /><small>{value === 0 ? "S0" : "S" + value}</small></span>{selected && <span className="mv-season-selected" aria-hidden="true"><Icon name="Check" size={14} /></span>}</span><b>{value === 0 ? "Specials" : "Season " + value}</b><small>{(meta.videos.filter((video) => video.season === value).length) + " episode" + (meta.videos.filter((video) => video.season === value).length === 1 ? "" : "s")}</small></button>; })}</div>}
          {episodes.length ? <div className="mv-episode-list">{episodes.map((video) => {
            const key = addonSourceId(addon.manifest.id, "series", video.id);
            const progress = history.get(key);
            return <article className="mv-episode" key={video.id}>
              {artwork(video.thumbnail, "still") ? <img loading="lazy" decoding="async" src={artwork(video.thumbnail, "still")} alt="" /> : <div className="mv-art-fallback">S{video.season} E{video.episode}</div>}
              <div><small>Episode {video.episode}{video.released ? " · " + video.released : ""}{video.runtime ? " · " + video.runtime : ""}{progress?.completed ? " · Watched" : progress?.position ? " · " + formatClock(progress.position) + " watched" : ""}</small><b>{video.episode} · {video.title}</b>{video.overview && <p>{video.overview}</p>}{progress && !progress.completed && <span className="mv-progress-label">Resume at {formatClock(progress.position)}</span>}
                <div className="mv-actions mv-episode-actions"><button type="button" className="mv-btn primary" onClick={() => openWatch(video)}><Icon name="Play" size={15} /> {progress && !progress.completed && progress.position > 0 ? "Resume watching" : "Watch now"}</button></div></div>
            </article>;
          })}</div> : <div className="mv-empty-compact"><div><h3>No episodes in this season</h3><p>The provider did not return episodes for this season.</p></div></div>}
        </section>
      )}
      {loading && !meta.videos.length && <section className="mv-section"><SkeletonCards count={6} /></section>}
    </div>
  );
}
type CatalogKey = "movies" | "series" | "anime";

const CATALOG_DEFAULTS: Record<CatalogKey, DiscoverFilters> = {
  movies: { ...sharedDiscoverFilters, type: "movie" },
  series: { ...sharedDiscoverFilters, type: "tv" },
  anime: { ...sharedDiscoverFilters, type: "anime", originalLanguage: "ja" },
};

function catalogDefaultFilters(kind: CatalogKey): DiscoverFilters {
  return CATALOG_DEFAULTS[kind];
}

function RecommendationRow({ api, profile, kind, language, locale, saved, onOpen, onPlay, onToggleSaved, onFeedback, onResetFeedback, title }: {
  api: Accounts; profile?: string; kind: "movie" | "tv" | "anime"; language: string; locale: string; saved: string[];
  onOpen: (media: MediaRecord) => void; onPlay?: (media: MediaRecord) => void; onToggleSaved?: (id: string, media?: MediaRecord) => void;
  onFeedback?: (id: string, signal: "like" | "dislike" | "not_interested" | "hide") => Promise<void>; onResetFeedback?: () => void;
  title: string;
}) {
  const [items, setItems] = useState<MediaRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!profile) { setLoading(false); return; }
    const control = new AbortController();
    setLoading(true); setError("");
    api.recommendations(profile, { language, locale, kind }, control.signal).then((response) => {
      if (control.signal.aborted) return;
      setItems(Array.isArray(response?.items) ? response.items : []);
      setLoading(false);
    }).catch((failure) => {
      if (control.signal.aborted) return;
      setError(errorMessage(failure)); setLoading(false);
    });
    return () => control.abort();
  }, [api, profile, language, locale, kind]);
  if (!profile) return null;
  if (loading) return <section className="mv-row"><div className="mv-shelf-head standalone"><h2>{title}</h2></div><SkeletonCards count={6} shelf /></section>;
  if (error) return <section className="mv-row"><div className="mv-shelf-head standalone"><h2>{title}</h2></div><div className="mv-inline-error" role="alert">{error}</div></section>;
  if (!items.length) return null;
  return <MediaRow title={title} items={items} api={api} profile={profile} onOpen={onOpen} onPlay={onPlay} saved={saved} onToggleSaved={onToggleSaved} locale={locale} onFeedback={onFeedback} onResetFeedback={onResetFeedback} />;
}

function RecentlyAiredRow({ api, profile, language, locale, saved, onOpen, onPlay, onToggleSaved, onFeedback, onResetFeedback }: {
  api: Accounts; profile?: string; language: string; locale: string; saved: string[];
  onOpen: (media: MediaRecord) => void; onPlay?: (media: MediaRecord) => void; onToggleSaved?: (id: string, media?: MediaRecord) => void;
  onFeedback?: (id: string, signal: "like" | "dislike" | "not_interested" | "hide") => Promise<void>; onResetFeedback?: () => void;
}) {
  const [items, setItems] = useState<MediaRecord[]>([]);
  useEffect(() => {
    if (!profile) return;
    const control = new AbortController();
    api.upcoming(profile, { language, locale }, control.signal).then((response) => {
      if (control.signal.aborted) return;
      const shelf = (response?.shelves ?? []).find((entry) => entry.id === "recent-episodes") ?? (response?.shelves ?? []).find((entry) => entry.id === "next-episodes");
      setItems(shelf?.items ?? []);
    }).catch(() => undefined);
    return () => control.abort();
  }, [api, profile, language, locale]);
  if (!profile || !items.length) return null;
  return <MediaRow title={t(locale, "catalog.sections.recentlyAired")} items={items} api={api} profile={profile} onOpen={onOpen} onPlay={onPlay} saved={saved} onToggleSaved={onToggleSaved} locale={locale} onFeedback={onFeedback} onResetFeedback={onResetFeedback} />;
}

function CatalogPage({ kind, api, profile, language, locale, saved, watchedIds, filters, onFilters, onOpen, onPlay, onToggleSaved, onViewAll, onFeedback, onResetFeedback }: {
  kind: CatalogKey; api: Accounts; profile?: string; language: string; locale: string; saved: string[];
  watchedIds: ReadonlySet<string>; filters: DiscoverFilters; onFilters: (filters: DiscoverFilters) => void;
  onOpen: (media: MediaRecord) => void; onPlay: (media: MediaRecord) => void; onToggleSaved: (id: string, media?: MediaRecord) => void;
  onViewAll?: (title: string, query: Browse) => void;
  onFeedback?: (id: string, signal: "like" | "dislike" | "not_interested" | "hide") => Promise<void>; onResetFeedback?: () => void;
}) {
  const baseline = useMemo(() => catalogDefaultFilters(kind), [kind]);
  const active = countActiveFilters(filters, baseline) > 0;
  const today = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const featureQuery: Browse | undefined = kind === "anime" ? { kind: "movie", feed: "filter", genre: 16, originalLanguage: "ja", sort: "popularity.desc", voteMin: 20, page: 1, language } : undefined;
  const feature = useDiscovery(api, profile, featureQuery);
  const formats: { value: DiscoverType; labelKey: string; label: string }[] = kind === "movies"
    ? [{ value: "movie", labelKey: "discover.filters.movies", label: "Movies" }]
    : kind === "series"
      ? [{ value: "tv", labelKey: "discover.filters.series", label: "Series" }]
      : [...animeFormatOptions];
  const queries = useMemo(() => buildDiscoverQueries(filters, language, 1) as Browse[], [filters, language]);
  const didMount = useRef(false);
  const filterKey = JSON.stringify(filters);
  useEffect(() => {
    if (!didMount.current) { didMount.current = true; return; }
    document.getElementById("movirune-main")?.scrollTo({ top: 0 });
  }, [filterKey]);
  const label = useCallback((key: string, fallback: string) => {
    const value = t(locale, key);
    return value === key ? fallback : value;
  }, [locale]);
  const genreName = (id: number) => {
    const option = genreOptions.find((item) => item.id === id);
    return option ? label(option.labelKey, option.label) : String(id);
  };
  const row = (title: string, query: Omit<Browse, "page" | "language"> & { page?: number }) => <MediaRow key={title} title={title} query={{ ...query, page: query.page ?? 1, language } as Browse} api={api} profile={profile} onOpen={onOpen} onPlay={onPlay} onViewAll={onViewAll} saved={saved} onToggleSaved={onToggleSaved} locale={locale} onFeedback={onFeedback} onResetFeedback={onResetFeedback} />;
  const featureMedia = feature.data?.Items?.[0];
  const title = kind === "movies" ? label("catalog.movies.title", "Movies") : kind === "series" ? label("catalog.series.title", "TV Series") : label("catalog.anime.title", "Anime");
  const description = kind === "movies" ? label("catalog.movies.description", "Trending films, new releases and international cinema from live metadata.") : kind === "series" ? label("catalog.series.description", "Trending, returning and completed series with real release status.") : label("catalog.anime.description", "Japanese animation films and series, separated by format.");
  const groupHeading = (heading: string) => <div className="mv-catalog-group-title"><h2>{heading}</h2></div>;
  return (
    <div className="mv-catalog-page">
      {kind === "anime" && <Hero media={featureMedia} saved={featureMedia ? saved.includes(featureMedia.id) : false} onDetails={() => featureMedia && onOpen(featureMedia)} onPlay={() => featureMedia && onPlay(featureMedia)} onWatchlist={() => featureMedia && onToggleSaved(featureMedia.id, featureMedia)} />}
      <div className="mv-page mv-catalog-page-inner">
        <div className="mv-page-head"><div><span className="mv-eyebrow">{kind === "movies" ? "Cinema" : kind === "series" ? "Television" : "Animation"}</span><h1>{title}</h1><p>{description}</p></div></div>
        <SmartFilterBar
          filters={filters}
          onChange={onFilters}
          locale={locale}
          formats={formats}
          sorts={sortOptions}
          baseline={baseline}
          onReset={() => onFilters(baseline)}
          className="mv-catalog-filterbar"
        />
        {active ? (
          <DiscoverGrid api={api} profile={profile} queries={queries} language={language} locale={locale} clientFilters={filters} savedIds={saved} watchedIds={watchedIds} resultTitle={label("catalog.results.title", "Matching titles")} onOpen={onOpen} onPlay={onPlay} onToggleSaved={onToggleSaved} onFeedback={onFeedback} onResetFeedback={onResetFeedback} onResetFilters={() => onFilters(baseline)} hasActiveDefinition={false} forceLoad />
        ) : kind === "movies" ? (
          <>
            {row(label("discover.sections.trendingMovies", "Trending Movies"), { kind: "movie", feed: "trending_day" })}
            {row(label("catalog.sections.popularMovies", "Popular Movies"), { kind: "movie", feed: "popular" })}
            {row(label("discover.sections.newReleases", "New Releases"), { kind: "movie", feed: "recent" })}
            {row(label("catalog.sections.topRated", "Top Rated"), { kind: "movie", feed: "filter", sort: "vote_average.desc", voteMin: 200 })}
            {row(label("catalog.sections.upcomingMovies", "Upcoming Movies"), { kind: "movie", feed: "upcoming" })}
            <RecommendationRow api={api} profile={profile} kind="movie" language={language} locale={locale} saved={saved} onOpen={onOpen} onPlay={onPlay} onToggleSaved={onToggleSaved} onFeedback={onFeedback} onResetFeedback={onResetFeedback} title={label("home.shelf.recommended", "Recommended for You")} />
            {groupHeading(label("catalog.sections.byGenre", "Movies by genre"))}
            {[28, 35, 18, 27, 878, 16].map((genre) => row(genreName(genre), { kind: "movie", feed: "filter", genre, sort: "popularity.desc", voteMin: 100 }))}
            {groupHeading(label("catalog.sections.byDecade", "Movies by decade"))}
            {[2020, 2010, 1990, 1980].map((decade) => row(decade + "s", { kind: "movie", feed: "filter", from: decade + "-01-01", to: decade + 9 + "-12-31", sort: "popularity.desc", voteMin: 100 }))}
            {groupHeading(label("catalog.sections.international", "International Cinema"))}
            {(["ko", "fr", "ja", "ar"] as const).map((code) => {
              const languageOption = languageOptions.find((item) => item.code === code);
              return row(languageOption ? label(languageOption.labelKey, languageOption.label) : code.toUpperCase(), { kind: "movie", feed: "filter", originalLanguage: code, sort: "popularity.desc", voteMin: 50 });
            })}
          </>
        ) : kind === "series" ? (
          <>
            {row(label("discover.sections.trendingSeries", "Trending Series"), { kind: "tv", feed: "trending_day" })}
            {row(label("catalog.sections.popularSeries", "Popular Series"), { kind: "tv", feed: "popular" })}
            {row(label("catalog.sections.newSeries", "New Series"), { kind: "tv", feed: "filter", sort: "first_air_date.desc", voteMin: 20 })}
            {row(label("catalog.sections.topRated", "Top Rated"), { kind: "tv", feed: "filter", sort: "vote_average.desc", voteMin: 100 })}
            <RecentlyAiredRow api={api} profile={profile} language={language} locale={locale} saved={saved} onOpen={onOpen} onPlay={onPlay} onToggleSaved={onToggleSaved} onFeedback={onFeedback} onResetFeedback={onResetFeedback} />
            {row(label("catalog.sections.returningSeries", "Returning Series"), { kind: "tv", feed: "filter", status: 0, to: today, sort: "popularity.desc", voteMin: 50 })}
            {row(label("catalog.sections.upcomingSeasons", "Upcoming Seasons"), { kind: "tv", feed: "filter", from: today, sort: "first_air_date.desc", voteMin: 10 })}
            {row(label("catalog.sections.completedSeries", "Completed Series"), { kind: "tv", feed: "filter", status: 3, sort: "popularity.desc", voteMin: 50 })}
            <RecommendationRow api={api} profile={profile} kind="tv" language={language} locale={locale} saved={saved} onOpen={onOpen} onPlay={onPlay} onToggleSaved={onToggleSaved} onFeedback={onFeedback} onResetFeedback={onResetFeedback} title={label("home.shelf.recommended", "Recommended for You")} />
          </>
        ) : (
          <>
            {row(label("discover.sections.trendingAnime", "Trending Anime"), { kind: "tv", feed: "filter", genre: 16, originalLanguage: "ja", sort: "popularity.desc", voteMin: 20 })}
            {row(label("catalog.sections.popularAnime", "Popular Anime"), { kind: "tv", feed: "filter", genre: 16, originalLanguage: "ja", sort: "popularity.desc", voteMin: 300 })}
            {row(label("catalog.sections.topRated", "Top Rated"), { kind: "tv", feed: "filter", genre: 16, originalLanguage: "ja", sort: "vote_average.desc", voteMin: 150 })}
            {row(label("catalog.sections.recentlyReleasedAnime", "Recently Released Anime"), { kind: "tv", feed: "filter", genre: 16, originalLanguage: "ja", sort: "first_air_date.desc", voteMin: 10 })}
            {row(label("catalog.sections.currentlyAiringAnime", "Currently Airing Anime"), { kind: "tv", feed: "filter", genre: 16, originalLanguage: "ja", status: 0, to: today, sort: "popularity.desc", voteMin: 20 })}
            {row(label("catalog.format.animeMovies", "Anime Movies"), { kind: "movie", feed: "filter", genre: 16, originalLanguage: "ja", sort: "popularity.desc", voteMin: 20 })}
            {row(label("catalog.format.animeSeries", "Anime Series"), { kind: "tv", feed: "filter", genre: 16, originalLanguage: "ja", sort: "popularity.desc", voteMin: 50 })}
            {row(label("catalog.sections.upcomingAnime", "Upcoming Anime"), { kind: "movie", feed: "filter", genre: 16, originalLanguage: "ja", from: today, sort: "popularity.desc" })}
            <RecommendationRow api={api} profile={profile} kind="anime" language={language} locale={locale} saved={saved} onOpen={onOpen} onPlay={onPlay} onToggleSaved={onToggleSaved} onFeedback={onFeedback} onResetFeedback={onResetFeedback} title={label("home.shelf.animePicks", "Anime Picks")} />
          </>
        )}
      </div>
    </div>
  );
}

function howProvider(p: { id: string; name: string }): { icon: string; blurb: string } {
  if (p.id === "tmdb") return { icon: "Movies", blurb: "Movies, series, cast and artwork." };
  if (p.id === "tvmaze") return { icon: "Series", blurb: "Television and episode metadata." };
  if (p.id === "local-media") return { icon: "My Library", blurb: "Browse and play your local files." };
  return { icon: "Add-ons", blurb: "Declarative metadata or authorized source provider." };
}

function configDefaults(manifest: ManifestInfo): AddonConfigValues {
  const values: AddonConfigValues = {};
  for (const field of manifest.configSchema ?? []) {
    if (field.type === "boolean") values[field.key] = false;
    else if (field.type === "multiselect") values[field.key] = [];
    else values[field.key] = "";
  }
  return values;
}

function AddonConfigFields({ manifest, values, secrets, onValue, onSecret }: {
  manifest: ManifestInfo; values: AddonConfigValues; secrets: Record<string, string>;
  onValue: (key: string, value: string | boolean | string[]) => void; onSecret: (key: string, value: string) => void;
}) {
  if (!manifest.configSchema?.length) return null;
  return (
    <div className="mv-addon-config">
      <h3>Configuration</h3>
      <p className="mv-muted">Non-secret settings stay local to this account/device. Secret values are stored in the operating-system credential service and never sent to Movirune sync.</p>
      {manifest.configSchema.map((field) => {
        if (field.type === "boolean") return <label className="mv-switch-row" key={field.key}><span>{field.label}{field.description ? " · " + field.description : ""}</span><input type="checkbox" checked={Boolean(values[field.key])} onChange={(e) => onValue(field.key, e.currentTarget.checked)} /></label>;
        if (field.type === "secret") return <label className="mv-field" key={field.key}>{field.label}{field.required ? " *" : ""}<input type="password" autoComplete="off" value={secrets[field.key] ?? ""} placeholder="Stored in OS credential service" onChange={(e) => onSecret(field.key, e.currentTarget.value)} />{field.description && <small className="mv-muted">{field.description}</small>}</label>;
        if (field.type === "select") return <label className="mv-field" key={field.key}>{field.label}{field.required ? " *" : ""}<select value={String(values[field.key] ?? "")} onChange={(e) => onValue(field.key, e.currentTarget.value)}><option value="">Choose…</option>{(field.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}</select></label>;
        if (field.type === "multiselect") {
          const selected = Array.isArray(values[field.key]) ? values[field.key] as string[] : [];
          return <div className="mv-field" key={field.key}><span>{field.label}{field.required ? " *" : ""}</span><div className="mv-chip-row">{(field.options ?? []).map((option) => <button type="button" key={option} className={"mv-chip" + (selected.includes(option) ? " active" : "")} aria-pressed={selected.includes(option)} onClick={() => onValue(field.key, selected.includes(option) ? selected.filter((item) => item !== option) : [...selected, option])}>{option}</button>)}</div></div>;
        }
        return <label className="mv-field" key={field.key}>{field.label}{field.required ? " *" : ""}<input type={field.type === "number" ? "number" : field.type === "url" ? "url" : "text"} value={String(values[field.key] ?? "")} placeholder={field.description || ""} onChange={(e) => onValue(field.key, e.currentTarget.value)} /></label>;
      })}
    </div>
  );
}

function addonPermissionLabel(permission: string) {
  return ({
    "metadata.read": "Read catalogue metadata",
    "catalog.read": "List provider catalogues",
    "stream.read": "Resolve playback sources",
    "subtitles.read": "Resolve subtitles",
  } as Record<string, string>)[permission] ?? permission;
}
function addonConfigSummary(manifest: ManifestInfo): string {
  const fields = manifest.configSchema ?? [];
  if (!fields.length) return "No configuration fields required.";
  const required = fields.filter((field) => field.required).length;
  const secret = fields.filter((field) => field.secret && !field.required).length;
  const parts = [required ? required + " required field" + (required === 1 ? "" : "s") : "All fields optional", (fields.length - required) + " optional field" + (fields.length - required === 1 ? "" : "s")];
  if (secret) parts.push(secret + " secret field" + (secret === 1 ? "" : "s") + " stored in the OS credential service");
  if (required || manifest.needsConfig) parts.push("complete before enabling");
  return parts.join(" · ");
}
function addonSupportedResources(manifest: ManifestInfo) {
  return manifest.resources.filter((resource) => !(manifest.unsupportedResources ?? []).includes(resource));
}

function AddonsView({ api, profile, guest, onGuestChange, account, onToast, onChanged }: {
  api?: Accounts; profile?: string; guest: Guest; onGuestChange: (guest: Guest) => void; account?: string; onToast: (message: string) => void; onChanged?: () => void;
}) {
  const localMode = !api || !profile;
  const [registry, setRegistry] = useState<ProviderRegistry>();
  const [entries, setEntries] = useState<CommunityEntry[]>([]);
  const [loading, setLoading] = useState(!localMode);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [installOpen, setInstallOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [preview, setPreview] = useState<ManifestInfo>();
  const [installError, setInstallError] = useState("");
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  const [configValues, setConfigValues] = useState<AddonConfigValues>({});
  const [secretValues, setSecretValues] = useState<Record<string, string>>({});
  const [configOpen, setConfigOpen] = useState<{ origin: string; manifest: ManifestInfo }>();
  const [configError, setConfigError] = useState("");
  const [details, setDetails] = useState<{ type: "builtin" | "community"; id: string }>();
  const [removeTarget, setRemoveTarget] = useState<CommunityEntry>();
  const [removeError, setRemoveError] = useState("");
  const [testMessage, setTestMessage] = useState("");
  const [diagnostic, setDiagnostic] = useState<AddonDiagnostic>();
  const refresh = useCallback(async () => {
    if (localMode) { setLoading(false); setError(""); return; }
    setLoading(true); setError("");
    try {
      const [r, list] = await Promise.all([api!.providerRegistry(profile!), api!.community<CommunityEntry[]>(profile!, { action: "list" })]);
      setRegistry(r); setEntries(Array.isArray(list) ? list : []);
      onChanged?.();
    } catch (e) { setError(errorMessage(e)); }
    finally { setLoading(false); }
  }, [api, profile, localMode, onChanged]);
  useEffect(() => { void refresh(); }, [refresh]);
  const displayRegistry: ProviderRegistry = localMode ? {
    categories: [],
    providers: (guest.providers ?? []).map((p): ProviderState => ({ id: p.id, name: p.name, kind: p.category, category: p.category, description: p.description, version: 1, builtin: p.builtin, enabled: p.enabled, installed: true, removed: p.removed, source: "builtin" })),
  } : (registry ?? { providers: [], categories: [] });
  const displayEntries: CommunityEntry[] = localMode ? (guest.addons ?? []).map((entry) => ({ manifest: entry.manifest, origin: entry.origin, checked: "", enabled: entry.enabled })) : entries;
  async function act(action: string, id?: string, extra: Record<string, unknown> = {}): Promise<boolean> {
    if (!api || !profile) return false;
    setBusy(true); setError("");
    try {
      await api.community<ManifestInfo>(profile, { action, id, ...extra });
      await refresh();
      onToast(action === "install" ? "Add-on installed for this account. Enable it on the profiles that should use it." : action === "remove" ? "Add-on removed from the account." : "Add-on updated.");
      return true;
    } catch (e) { setError(errorMessage(e)); return false; }
    finally { setBusy(false); }
  }
  async function initConfig(manifest: ManifestInfo, origin: string) {
    setConfigValues({ ...configDefaults(manifest), ...await loadAddonConfig(account, origin) });
    setSecretValues({});
  }
  function openInstall() {
    setInstallOpen(true); setPreview(undefined); setUrl(""); setInstallError(""); setDescriptionExpanded(false); setConfigValues({}); setSecretValues({});
  }
  function closeInstall() {
    setInstallOpen(false); setPreview(undefined); setUrl(""); setInstallError(""); setDescriptionExpanded(false); setConfigValues({}); setSecretValues({});
  }
  async function openConfig(manifest: ManifestInfo, origin: string) {
    await initConfig(manifest, origin); setConfigError(""); setConfigOpen({ origin, manifest });
  }
  function closeConfig() { setConfigOpen(undefined); setConfigError(""); }
  async function prepareConfig(manifest: ManifestInfo, origin: string, values: AddonConfigValues, secrets: Record<string, string>, report: (message: string) => void): Promise<boolean> {
    const issue = await validateAddonConfig(manifest, account, origin, values, secrets);
    if (issue) { report(issue); return false; }
    try {
      for (const field of manifest.configSchema ?? []) {
        if (field.secret && secrets[field.key]) await saveAddonSecret(account, origin, field.key, secrets[field.key]);
      }
    } catch { report("Secure OS credential storage is unavailable. Configure without secrets or check your system keyring."); return false; }
    try { await saveAddonConfig(account, origin, values); }
    catch { report("Provider configuration could not be saved locally. Check storage availability and try again."); return false; }
    return true;
  }
  async function previewUrl(raw: string) {
    const value = normalizeManifestInput(raw);
    if (!value || busy) return;
    setBusy(true); setInstallError(""); setPreview(undefined); setDescriptionExpanded(false);
    try {
      const manifest = isTauri() ? await fetchManifestNative(value) : await api!.community<ManifestInfo>(profile!, { action: "preview", url: value });
      setPreview(manifest); await initConfig(manifest, value); setUrl(value);
    } catch (e) { setInstallError(errorMessage(e)); }
    finally { setBusy(false); }
  }
  async function installAddon() {
    if (!preview || !url.trim() || busy) return;
    const origin = normalizeManifestInput(url);
    setBusy(true); setInstallError("");
    try {
      if (!await prepareConfig(preview, origin, configValues, secretValues, setInstallError)) return;
      if (localMode) {
        onGuestChange({ ...guest, addons: [...(guest.addons ?? []).filter((entry) => entry.origin !== origin), { origin, manifest: preview, enabled: false }] });
        onToast("Add-on installed locally on this device.");
        closeInstall();
        return;
      }
      if (!api || !profile) throw Error("Sign in to install account add-ons.");
      await api.community<ManifestInfo>(profile, { action: "install", id: preview.id, url: origin, manifest: preview });
      await refresh();
      onToast("Add-on installed for this account. Enable it on the profiles that should use it.");
      closeInstall();
    } catch (e) { setInstallError(errorMessage(e)); }
    finally { setBusy(false); }
  }
  async function toggleBuiltin(id: string, enabled: boolean) {
    setBusy(true); setError("");
    try {
      if (localMode) {
        onGuestChange({ ...guest, providers: guest.providers.map((provider) => provider.id === id ? { ...provider, enabled } : provider) });
        onToast(enabled ? "Provider enabled." : "Provider disabled.");
      } else { await api!.setProvider(profile!, id, { enabled }); await refresh(); onToast(enabled ? "Provider enabled." : "Provider disabled."); }
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }
  async function toggleCommunity(entry: CommunityEntry) {
    const nextEnabled = !entry.enabled;
    if (nextEnabled) {
      const config = { ...configDefaults(entry.manifest), ...await loadAddonConfig(account, entry.origin) };
      const issue = await validateAddonConfig(entry.manifest, account, entry.origin, config, {});
      if (issue) { await openConfig(entry.manifest, entry.origin); setConfigError(issue + " Configure this provider before enabling it."); return; }
    }
    if (localMode) {
      onGuestChange({ ...guest, addons: guest.addons.map((addon) => addon.origin === entry.origin ? { ...addon, enabled: nextEnabled } : addon) });
      onToast(nextEnabled ? "Add-on enabled on this device." : "Add-on disabled on this device.");
    } else { await act(nextEnabled ? "enable" : "disable", entry.manifest.id); }
  }
  async function removeAddon(target: CommunityEntry) {
    setRemoveError("");
    if (localMode) {
      onGuestChange({ ...guest, addons: guest.addons.filter((addon) => addon.origin !== target.origin) });
      for (const field of target.manifest.configSchema ?? []) if (field.secret) await deleteAddonSecret(account, target.origin, field.key);
      onToast("Add-on removed from this device.");
      setRemoveTarget(undefined);
      return;
    }
    if (!api || !profile) return;
    setBusy(true);
    try {
      await api.community<ManifestInfo>(profile, { action: "remove", id: target.manifest.id });
      for (const field of target.manifest.configSchema ?? []) if (field.secret) await deleteAddonSecret(account, target.origin, field.key);
      await refresh();
      onToast("Add-on removed from the account.");
      setRemoveTarget(undefined);
    } catch (e) { setRemoveError(errorMessage(e)); }
    finally { setBusy(false); }
  }
  async function testConnection(entry: CommunityEntry) {
    setBusy(true); setError(""); setTestMessage(""); setDiagnostic(undefined);
    try {
      const addon: LocalAddon = { origin: entry.origin, manifest: entry.manifest, enabled: entry.enabled };
      if (isTauri()) {
        const report = await testAddon(addon, account, await loadAddonConfig(account, entry.origin), {});
        setDiagnostic(report);
        setTestMessage("Connection check complete · " + report.manifest);
      } else {
        const checked = await api!.community<ManifestInfo>(profile!, { action: "preview", url: entry.origin });
        setTestMessage("Connection successful · " + checked.name + " v" + checked.version);
      }
    } catch (e) { setTestMessage("Connection failed: " + errorMessage(e)); }
    finally { setBusy(false); }
  }
  const selectedBuiltin = details?.type === "builtin" ? displayRegistry.providers.find((p) => p.id === details.id) : undefined;
  const selectedCommunity = details?.type === "community" ? displayEntries.find((e) => e.manifest.id === details.id) : undefined;
  return (
    <div className="mv-page mv-addons-view">
      <div className="mv-page-head"><div><h1>Add-ons</h1><p>{localMode ? "Install and configure compatible providers locally for guest use on this device." : "Manage metadata, catalogue and authorized playback extensions across your account."}</p></div>
        <button className="mv-btn primary" onClick={openInstall}><Icon name="Plus" size={16} /> Install add-on</button></div>
      {error && <div className="mv-inline-error" role="alert">{error}</div>}
      <section className="mv-section">
        <div className="mv-section-head"><h2>Installed</h2><span className="mv-section-note">{localMode ? "Guest add-ons are stored locally on this device" : "Installed once for this account · enable separately per profile"}</span></div>
        {loading ? <SkeletonCards count={3} /> : (
          <div className="mv-provider-list">
            {displayRegistry.providers.map((p) => {
              const meta = howProvider(p);
              return (
                <article className="mv-provider-row" key={p.id}>
                  <span className={"mv-provider-icon category-" + p.category}><Icon name={meta.icon} size={20} /></span>
                  <div className="mv-provider-copy"><h3>{p.name}</h3><p>{meta.blurb}</p><small>{p.category} · v{p.version} · Built-in{p.removed ? " · Removed" : ""}</small></div>
                  <span className={"mv-badge " + (p.removed ? "muted" : p.enabled ? "ok" : "muted")}>{p.removed ? "Removed" : p.enabled ? "Enabled" : "Disabled"}</span>
                  {!p.removed && <button type="button" role="switch" aria-checked={p.enabled} aria-label={(p.enabled ? "Disable " : "Enable ") + p.name} className={"mv-provider-switch" + (p.enabled ? " on" : "")} disabled={busy} onClick={() => void toggleBuiltin(p.id, !p.enabled)}><span /></button>}
                  <details className="mv-provider-menu"><summary aria-label={"Actions for " + p.name} title="Provider actions"><Icon name="More" size={18} /></summary><div className="mv-provider-menu-list">
                    <button type="button" onClick={() => { setDetails({ type: "builtin", id: p.id }); setTestMessage(""); }}>View details</button>
                    {p.removed && <button type="button" onClick={() => void toggleBuiltin(p.id, true)}>Restore</button>}
                  </div></details>
                </article>
              );
            })}
            {displayEntries.map((entry) => {
              const meta = howProvider({ id: entry.manifest.id, name: entry.manifest.name });
              const category = entry.manifest.resources.includes("stream") ? "Playback source" : entry.manifest.resources.includes("subtitles") ? "Subtitles" : entry.manifest.resources.includes("catalog") ? "Catalogue" : "Metadata";
              return (
                <article className="mv-provider-row" key={entry.manifest.id}>
                  <span className="mv-provider-icon category-community"><Icon name={entry.manifest.resources.includes("catalog") ? "Movies" : meta.icon} size={20} /></span>
                  <div className="mv-provider-copy"><h3>{entry.manifest.name}</h3><p>{entry.manifest.description || meta.blurb}</p><small>{category} · v{entry.manifest.version} · {entry.manifest.author || "Community"}{entry.manifest.needsConfig ? " · Configuration required" : ""}</small></div>
                  <span className={"mv-badge " + (entry.enabled ? "ok" : "muted")}>{entry.enabled ? "Enabled" : entry.manifest.needsConfig ? "Needs setup" : "Disabled"}</span>
                  <button type="button" role="switch" aria-checked={entry.enabled} aria-label={(entry.enabled ? "Disable on this profile " : "Enable on this profile ") + entry.manifest.name} className={"mv-provider-switch" + (entry.enabled ? " on" : "")} disabled={busy} onClick={() => void toggleCommunity(entry)}><span /></button>
                  <details className="mv-provider-menu"><summary aria-label={"Actions for " + entry.manifest.name} title="Provider actions"><Icon name="More" size={18} /></summary><div className="mv-provider-menu-list">
                    <button type="button" onClick={() => { setDetails({ type: "community", id: entry.manifest.id }); setTestMessage(""); setDiagnostic(undefined); }}>View details</button>
                    {(entry.manifest.configSchema?.length ?? 0) > 0 && <button type="button" onClick={() => void openConfig(entry.manifest, entry.origin)}>Configure</button>}
                    <button type="button" onClick={() => void testConnection(entry)}>Test connection</button>
                    <button type="button" className="danger" onClick={() => { setRemoveTarget(entry); setDetails(undefined); }}>Uninstall</button>
                  </div></details>
                </article>
              );
            })}
          </div>
        )}
        {!loading && displayEntries.length === 0 && (
          <div className="mv-empty-compact mv-addons-empty"><div><h3>Extend Movirune</h3><p>Install a compatible declarative provider from a public HTTPS manifest URL.</p><button type="button" className="mv-btn primary" onClick={openInstall}><Icon name="Plus" size={16} /> Install add-on</button></div></div>
        )}
      </section>

      {installOpen && (
        <Modal title="Install add-on" size="addon" onClose={busy ? () => undefined : closeInstall} footer={!preview ? (
          <>
            <div className="mv-dialog-footer-left" />
            <div className="mv-dialog-footer-right">
              <button type="button" className="mv-btn ghost" disabled={busy} onClick={closeInstall}>Cancel</button>
              <button type="submit" form="addon-url-form" className="mv-btn primary" disabled={busy || !url.trim()}>{busy ? <><span className="mv-spinner" aria-hidden="true" />Reviewing…</> : "Review manifest"}</button>
            </div>
          </>
        ) : (
          <>
            <div className="mv-dialog-footer-left"><button type="button" className="mv-btn ghost" disabled={busy} onClick={() => { setPreview(undefined); setInstallError(""); setDescriptionExpanded(false); }}><Icon name="Back" size={16} /> Back</button></div>
            <div className="mv-dialog-footer-right">
              <button type="button" className="mv-btn ghost" disabled={busy} onClick={closeInstall}>Cancel</button>
              <button type="button" className="mv-btn primary" disabled={busy} onClick={() => void installAddon()}>{busy ? <><span className="mv-spinner" aria-hidden="true" />Installing…</> : "Install add-on"}</button>
            </div>
          </>
        )}>
          {!preview ? (
            <form id="addon-url-form" className="mv-form" onSubmit={(e) => { e.preventDefault(); void previewUrl(url); }}>
              <label className="mv-field">Manifest URL<input autoFocus type="url" required value={url} placeholder="https://provider.example/manifest.json" onChange={(e) => { setUrl(e.currentTarget.value); if (installError) setInstallError(""); }} /></label>
              <p className="mv-muted">Enter an HTTPS manifest URL ending in /manifest.json (or a stremio:// manifest link). {localMode ? "Guest manifests are validated and stored locally on this device." : "Installed once for your account and available to all profiles."} Public network access, certificate, size and schema are checked before review.</p>
              {installError && <div className="mv-source-status error" role="alert"><p>{installError}</p><button type="button" className="mv-btn compact" disabled={busy || !url.trim()} onClick={() => void previewUrl(url)}>Retry</button></div>}
            </form>
          ) : (
            <div className="mv-form mv-addon-review">
              <div className="mv-provider-review-head">
                <span className="mv-provider-icon category-community">{preview.logo ? <img src={preview.logo} alt="" /> : <Icon name="Add-ons" size={20} />}</span>
                <div><h3>{preview.name} <small>v{preview.version}</small></h3><p>{preview.author || "Unknown author"} · Manifest v{preview.manifestVersion ?? 1}</p></div>
              </div>
              <div className="mv-addon-description">
                <p className={descriptionExpanded ? "" : "clamped"}>{preview.description || "No provider description supplied."}</p>
                {preview.description.length > 180 && <button type="button" className="mv-link" aria-expanded={descriptionExpanded} onClick={() => setDescriptionExpanded((value) => !value)}>{descriptionExpanded ? "Read less" : "Read more"}</button>}
              </div>
              <dl className="mv-details mv-addon-review-details">
                <div><dt>Media types</dt><dd>{preview.types.map((type) => type === "movie" ? "Movies" : type === "series" ? "Series" : type).join(", ")}</dd></div>
                <div><dt>Supported resources</dt><dd>{addonSupportedResources(preview).join(", ") || "None"}</dd></div>
                <div><dt>Playback compatibility</dt><dd>{addonPlaybackSummary(preview).text}</dd></div>
                <div><dt>Unsupported capabilities</dt><dd>{(preview.unsupportedResources ?? []).length ? preview.unsupportedResources!.join(", ") : "None"}</dd></div>
                <div><dt>Configuration</dt><dd>{addonConfigSummary(preview)}</dd></div>
                <div><dt>Permissions</dt><dd>{(preview.permissions ?? []).length ? preview.permissions!.map(addonPermissionLabel).join(", ") : "No extra permissions declared"}</dd></div>
                <div><dt>Provider origin</dt><dd className="mv-wrap-url">{url}</dd></div>
              </dl>
              <AddonConfigFields manifest={preview} values={configValues} secrets={secretValues} onValue={(key, value) => setConfigValues((current) => ({ ...current, [key]: value }))} onSecret={(key, value) => setSecretValues((current) => ({ ...current, [key]: value }))} />
              {installError && <div className="mv-source-status error" role="alert"><p>{installError}</p><button type="button" className="mv-btn compact" disabled={busy} onClick={() => void installAddon()}>Retry</button></div>}
            </div>
          )}
        </Modal>
      )}
      {configOpen && (
        <Modal title={"Configure " + configOpen.manifest.name} onClose={busy ? () => undefined : closeConfig} footer={
          <>
            <div className="mv-dialog-footer-left" />
            <div className="mv-dialog-footer-right">
              <button type="button" className="mv-btn ghost" disabled={busy} onClick={closeConfig}>Cancel</button>
              <button type="submit" form="addon-config-form" className="mv-btn primary" disabled={busy}>{busy ? <><span className="mv-spinner" aria-hidden="true" />Saving…</> : "Save configuration"}</button>
            </div>
          </>
        }>
          <form id="addon-config-form" className="mv-form" onSubmit={(e) => { e.preventDefault(); if (busy) return; void (async () => { setBusy(true); setConfigError(""); const ok = await prepareConfig(configOpen.manifest, configOpen.origin, configValues, secretValues, setConfigError); setBusy(false); if (ok) { onToast("Provider configuration saved."); closeConfig(); } })(); }}>
            <AddonConfigFields manifest={configOpen.manifest} values={configValues} secrets={secretValues} onValue={(key, value) => setConfigValues((current) => ({ ...current, [key]: value }))} onSecret={(key, value) => setSecretValues((current) => ({ ...current, [key]: value }))} />
            {configError && <div className="mv-inline-error" role="alert">{configError}</div>}
          </form>
        </Modal>
      )}
      {details && (selectedBuiltin || selectedCommunity) && (
        <Modal title={(selectedBuiltin?.name ?? selectedCommunity?.manifest.name) + " details"} onClose={() => { setDetails(undefined); setTestMessage(""); }} footer={selectedCommunity ? (
          <>
            <div className="mv-dialog-footer-left">{(selectedCommunity.manifest.configSchema?.length ?? 0) > 0 && <button type="button" className="mv-btn" onClick={() => { void openConfig(selectedCommunity.manifest, selectedCommunity.origin); setDetails(undefined); }}>Configure</button>}</div>
            <div className="mv-dialog-footer-right">
              <button type="button" className="mv-btn" disabled={busy} onClick={() => void testConnection(selectedCommunity)}>Test connection</button>
              <button type="button" className="mv-btn danger" disabled={busy} onClick={() => { setRemoveError(""); setRemoveTarget(selectedCommunity); setDetails(undefined); }}>Uninstall</button>
            </div>
          </>
        ) : undefined}>
          {selectedBuiltin ? (
            <div className="mv-form"><p>{selectedBuiltin.description}</p><dl className="mv-details"><div><dt>Category</dt><dd>{selectedBuiltin.category}</dd></div><div><dt>Version</dt><dd>{selectedBuiltin.version}</dd></div><div><dt>Type</dt><dd>Built-in provider</dd></div><div><dt>Status</dt><dd>{selectedBuiltin.removed ? "Removed" : selectedBuiltin.enabled ? "Enabled" : "Disabled"}</dd></div></dl></div>
          ) : selectedCommunity ? (
            <div className="mv-form"><p className="mv-wrap-url">{selectedCommunity.manifest.description}</p><dl className="mv-details"><div><dt>Version</dt><dd>{selectedCommunity.manifest.version}</dd></div><div><dt>Author</dt><dd>{selectedCommunity.manifest.author || "Community"}</dd></div><div><dt>Supported resources</dt><dd>{addonSupportedResources(selectedCommunity.manifest).join(", ") || "None"}</dd></div><div><dt>Playback compatibility</dt><dd>{addonPlaybackSummary(selectedCommunity.manifest).text}</dd></div><div><dt>Unsupported capabilities</dt><dd>{(selectedCommunity.manifest.unsupportedResources ?? []).length ? selectedCommunity.manifest.unsupportedResources!.join(", ") : "None"}</dd></div><div><dt>Permissions</dt><dd>{(selectedCommunity.manifest.permissions ?? []).length ? selectedCommunity.manifest.permissions!.map(addonPermissionLabel).join(", ") : "No extra permissions declared"}</dd></div><div><dt>Manifest URL</dt><dd className="mv-wrap-url">{selectedCommunity.origin}</dd></div><div><dt>Last checked</dt><dd>{selectedCommunity.checked ? new Date(selectedCommunity.checked).toLocaleString() : "Local"}</dd></div><div><dt>Configuration</dt><dd>{addonConfigSummary(selectedCommunity.manifest)}</dd></div></dl>
              {testMessage && <p role="status" className="mv-muted">{testMessage}</p>}
              {diagnostic && <dl className="mv-details mv-diagnostic-report"><div><dt>Manifest accessibility</dt><dd>{diagnostic.manifest}</dd></div><div><dt>Protocol compatibility</dt><dd>{diagnostic.compatibility}</dd></div><div><dt>Supported resources</dt><dd>{diagnostic.supported.join(", ") || "None"}</dd></div><div><dt>Unsupported capabilities</dt><dd>{diagnostic.unsupported.join(", ") || "None"}</dd></div><div><dt>Configuration validity</dt><dd>{diagnostic.configuration}</dd></div><div><dt>Catalogue availability</dt><dd>{diagnostic.catalog}</dd></div><div><dt>Metadata resolution</dt><dd>{diagnostic.metadata}</dd></div><div><dt>Playback sources</dt><dd>{diagnostic.streams}</dd></div><div><dt>Subtitles</dt><dd>{diagnostic.subtitles}</dd></div><div><dt>Add-on catalogue</dt><dd>{diagnostic.addonCatalog}</dd></div></dl>}
            </div>
          ) : null}
        </Modal>
      )}
      {removeTarget && (
        <Modal title={"Uninstall " + removeTarget.manifest.name + (localMode ? "?" : " for the whole account?")} onClose={busy ? () => undefined : () => setRemoveTarget(undefined)} footer={
          <>
            <div className="mv-dialog-footer-left" />
            <div className="mv-dialog-footer-right">
              <button type="button" className="mv-btn ghost" disabled={busy} onClick={() => setRemoveTarget(undefined)}>Cancel</button>
              <button type="button" className="mv-btn danger" disabled={busy} onClick={() => void removeAddon(removeTarget)}>{busy ? <><span className="mv-spinner" aria-hidden="true" />Removing…</> : "Uninstall"}</button>
            </div>
          </>
        }>
          <div className="mv-form"><p>{localMode ? "This removes the provider from this device and stops its catalogue or source actions. No files are changed." : "This removes the provider for every profile on this account and stops its catalogue or source actions. Per-profile enable choices are cleared. No files or account data are deleted."}</p>{removeError && <div className="mv-inline-error" role="alert">{removeError}</div>}</div>
        </Modal>
      )}
    </div>
  );
}

function SettingsView({ api, session, profile, store, environment, endpoint, onProfileSwitch, onSignOut, onAccountDeleted, onGuest, onToast, updatePrefs, interfaceLanguage, onLanguageChange, onPasswordChanged, initialSection, recControls, onToggleRecommendations, onResetRecommendations, connectEnabled, connectControllers, connectBusy, connectError, connectAvailable, onToggleConnect }: {
  api?: Accounts; session?: SessionState; profile?: Profile; store: ProfileStore | null; environment: string; endpoint: string;
  onProfileSwitch: () => void; onSignOut: () => void; onAccountDeleted: () => Promise<void> | void; onGuest: () => void;
  onToast: (m: string) => void; updatePrefs: (next: Partial<typeof defaults>) => Promise<void> | void;
  interfaceLanguage: string; onLanguageChange: (language: string) => void; onPasswordChanged: () => void;
  initialSection?: string;
  recControls: RecommendationControls; onToggleRecommendations: (enabled: boolean) => void; onResetRecommendations: () => void;
  connectEnabled: boolean; connectControllers: Array<{ id: string; device: string; attachedAt?: string; expiresAt?: string }>;
  connectBusy: boolean; connectError: string; connectAvailable: boolean; onToggleConnect: (enabled: boolean) => void | Promise<void>;
}) {
  const [section, setSection] = useState(initialSection || "General");
  const [sessions, setSessions] = useState<DeviceSession[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [renamingSession, setRenamingSession] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [sessionBusy, setSessionBusy] = useState(false);
  const [diagnostics, setDiagnostics] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [passwordCurrent, setPasswordCurrent] = useState("");
  const [passwordNext, setPasswordNext] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [externalPlayer, setExternalPlayer] = useState(() => typeof localStorage !== "undefined" && localStorage.getItem("movirune:external") === "yes");
  const [activityEnabled, setActivityEnabled] = useState<boolean | null>(null);
  const [activityBusy, setActivityBusy] = useState(false);
  const [activityMessage, setActivityMessage] = useState("");
  useEffect(() => {
    if (section !== "Privacy" || !api || !profile?.id) return;
    let live = true;
    setActivityMessage("");
    api.activityPreferences(profile.id).then((result) => { if (live) setActivityEnabled(Boolean(result.enabled)); }).catch(() => { if (live) setActivityMessage("Verified activity preferences are unavailable."); });
    return () => { live = false; };
  }, [section, api, profile?.id]);
  async function saveActivityEnabled(enabled: boolean) {
    if (!api || !profile?.id || activityBusy) return;
    setActivityBusy(true); setActivityMessage("");
    try { const result = await api.setActivityPreferences(profile.id, enabled); setActivityEnabled(Boolean(result.enabled)); onToast(enabled ? "Verified activity collection enabled." : "Verified activity collection disabled."); }
    catch { setActivityMessage("Unable to save verified activity preference."); }
    finally { setActivityBusy(false); }
  }
  async function clearVerifiedActivity() {
    if (!api || !profile?.id || activityBusy) return;
    if (typeof window !== "undefined" && !window.confirm("Delete all verified viewing activity for this profile? Saved progress and watch history are kept.")) return;
    setActivityBusy(true); setActivityMessage("");
    try { const result = await api.clearActivity(profile.id); onToast("Deleted " + result.deleted + " verified activity session" + (result.deleted === 1 ? "." : "s.")); }
    catch { setActivityMessage("Unable to delete verified viewing activity."); }
    finally { setActivityBusy(false); }
  }
  const [desktopConfig, setDesktopConfig] = useState<{ autostart: boolean } | null>(null);
  const [desktopConfigBusy, setDesktopConfigBusy] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    invoke<{ autostart: boolean }>("desktop_config_get")
      .then(setDesktopConfig)
      .catch(() => setDesktopConfig(null));
  }, []);
  async function deleteAccount(e: React.FormEvent) {
    e.preventDefault();
    if (!api || deleteBusy) return;
    if (deleteConfirm.trim() !== "DELETE") {
      setDeleteError(t(interfaceLanguage, "account.deleteMismatch"));
      return;
    }
    setDeleteBusy(true); setDeleteError("");
    try {
      await api.deleteAccount(deletePassword, "DELETE");
      setDeletePassword(""); setDeleteConfirm("");
      await onAccountDeleted();
    } catch {
      setDeleteError(t(interfaceLanguage, "account.deleteFailed"));
    } finally { setDeleteBusy(false); }
  }
  async function revokeOtherSessions() {
    if (!api || !session) return;
    try {
      const active = await api.sessions();
      await Promise.all(active.filter((item) => item.id !== session.current).map((item) => api.revoke(item.id)));
      setSessions(await api.sessions());
      onToast(t(interfaceLanguage, "account.revokeOthersDone"));
    } catch { setMessage("Unable to revoke other sessions."); }
  }
  async function updateDesktopConfig(patch: Partial<{ autostart: boolean }>) {
    if (!isTauri() || !desktopConfig) return;
    const next = { ...desktopConfig, ...patch };
    setDesktopConfigBusy(true);
    try {
      const saved = await invoke<typeof next>("desktop_config_set", { config: next });
      setDesktopConfig(saved);
      onToast("Desktop startup preference saved.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : typeof error === "string" ? error : "Unable to save desktop settings.");
    } finally { setDesktopConfigBusy(false); }
  }
  const [hwdecPreference, setHwdecPreference] = useState<"auto-safe" | "nvdec-copy" | "no">(() => {
    if (typeof localStorage === "undefined") return "auto-safe";
    try {
      const raw = localStorage.getItem("movirune:player:" + (profile?.id ?? "guest"));
      const stored = raw ? JSON.parse(raw) : {};
      return stored.hwdec === "nvdec-copy" || stored.hwdec === "no" ? stored.hwdec : "auto-safe";
    } catch { return "auto-safe"; }
  });
  function updateHwdecPreference(next: "auto-safe" | "nvdec-copy" | "no") {
    setHwdecPreference(next);
    try {
      const key = "movirune:player:" + (profile?.id ?? "guest");
      const raw = localStorage.getItem(key);
      const stored = raw ? JSON.parse(raw) : {};
      localStorage.setItem(key, JSON.stringify({ ...stored, hwdec: next }));
      onToast("Hardware acceleration preference saved for the next playback.");
    } catch { onToast("Hardware acceleration preference could not be saved."); }
  }
  const [storageUsage, setStorageUsage] = useState({ total: 0, mediaCache: 0, recent: 0, other: 0 });
  type P2pStorageInfo = { cachePath: string; cacheUsageBytes: number; availableBytes: number; totalBytes: number; configuredBudgetBytes: number; defaultBudgetBytes: number; minBudgetBytes: number; maxBudgetBytes: number; reserveBytes: number; overheadBytes: number; autoCleanup: boolean; activeSessions: number; cacheEntries: number; consentGranted: boolean; p2pEnabled: boolean; recoveryEnabled: boolean; fallbackEnabled: boolean; bandwidthLimitKbps: number };
  const [p2pStorage, setP2pStorage] = useState<P2pStorageInfo | null>(null);
  const [p2pBudgetGiB, setP2pBudgetGiB] = useState("");
  const [p2pStorageBusy, setP2pStorageBusy] = useState(false);
  const [p2pStorageError, setP2pStorageError] = useState("");
  function byteLabel(value: number | undefined) {
    if (value === undefined || !Number.isFinite(value)) return "Unavailable";
    if (value >= 1 << 30) return (value / (1 << 30)).toFixed(2) + " GiB";
    if (value >= 1 << 20) return (value / (1 << 20)).toFixed(1) + " MiB";
    if (value >= 1 << 10) return (value / (1 << 10)).toFixed(1) + " KiB";
    return Math.round(value) + " bytes";
  }
  async function loadP2pStorage() {
    if (!isTauri()) return;
    setP2pStorageError("");
    try {
      const info = await invoke<P2pStorageInfo>("p2p_storage_get");
      setP2pStorage(info);
      setP2pBudgetGiB((info.configuredBudgetBytes / (1 << 30)).toFixed(2).replace(/\.00$/, ""));
    } catch (error) { setP2pStorageError(error instanceof Error ? error.message : typeof error === "string" ? error : "P2P storage information is unavailable."); }
  }
  useEffect(() => { if (section === "Storage" || section === "Streaming") void loadP2pStorage(); }, [section]);
  async function updateP2pStreaming(patch: Partial<{ consentGranted: boolean; p2pEnabled: boolean; recoveryEnabled: boolean; fallbackEnabled: boolean; bandwidthLimitKbps: number }>) {
    if (!isTauri()) return;
    setP2pStorageBusy(true); setP2pStorageError("");
    try {
      const info = await invoke<P2pStorageInfo>("p2p_streaming_set", patch);
      setP2pStorage(info);
    } catch (error) { setP2pStorageError(error instanceof Error ? error.message : typeof error === "string" ? error : "Streaming settings could not be saved."); }
    finally { setP2pStorageBusy(false); }
  }
  async function saveP2pBudget() {
    if (!p2pStorage) return;
    const gib = Number(p2pBudgetGiB);
    if (!Number.isFinite(gib) || gib <= 0) { setP2pStorageError("Enter a valid storage budget in GiB."); return; }
    const bytes = Math.floor(gib * (1 << 30));
    if (bytes < p2pStorage.minBudgetBytes || bytes > p2pStorage.maxBudgetBytes) {
      setP2pStorageError("Budget must be between " + byteLabel(p2pStorage.minBudgetBytes) + " and " + byteLabel(p2pStorage.maxBudgetBytes) + ".");
      return;
    }
    setP2pStorageBusy(true); setP2pStorageError("");
    try {
      const info = await invoke<P2pStorageInfo>("p2p_storage_set", { budgetBytes: bytes, autoCleanup: p2pStorage.autoCleanup });
      setP2pStorage(info);
      onToast("P2P cache budget saved.");
    } catch (error) { setP2pStorageError(error instanceof Error ? error.message : typeof error === "string" ? error : "P2P cache budget could not be saved."); }
    finally { setP2pStorageBusy(false); }
  }
  async function toggleP2pAutoCleanup(next: boolean) {
    if (!p2pStorage) return;
    setP2pStorageBusy(true); setP2pStorageError("");
    try {
      const info = await invoke<P2pStorageInfo>("p2p_storage_set", { budgetBytes: p2pStorage.configuredBudgetBytes, autoCleanup: next });
      setP2pStorage(info);
    } catch (error) { setP2pStorageError(error instanceof Error ? error.message : typeof error === "string" ? error : "Automatic cleanup preference could not be saved."); }
    finally { setP2pStorageBusy(false); }
  }
  async function clearP2pCache() {
    if (!window.confirm("Clear completed P2P cache? Active playback sessions are preserved.")) return;
    setP2pStorageBusy(true); setP2pStorageError("");
    try {
      const info = await invoke<P2pStorageInfo>("p2p_storage_clear");
      setP2pStorage(info);
      onToast("Completed P2P cache cleared.");
    } catch (error) { setP2pStorageError(error instanceof Error ? error.message : typeof error === "string" ? error : "Completed P2P cache could not be cleared."); }
    finally { setP2pStorageBusy(false); }
  }
  useEffect(() => {
    if (section !== "Storage") return;
    let total = 0; let mediaCache = 0; let recent = 0;
    try {
      for (let index = 0; index < localStorage.length; index += 1) {
        const key = localStorage.key(index) ?? "";
        const bytes = new Blob([key + (localStorage.getItem(key) ?? "")]).size;
        total += bytes;
        if (key.startsWith("movirune:media-cache:")) mediaCache += bytes;
        else if (key === "movirune:recent-searches") recent += bytes;
      }
    } catch { /* storage unavailable */ }
    setStorageUsage({ total, mediaCache, recent, other: Math.max(0, total - mediaCache - recent) });
  }, [section, message]);
  useEffect(() => {
    if (section !== "Devices" || !session) return;
    setSessionsLoading(true);
    api?.sessions().then(setSessions, () => setMessage("Unable to load sessions.")).finally(() => setSessionsLoading(false));
  }, [section, session, api]);
  async function changePassword(event: React.FormEvent) {
    event.preventDefault();
    if (!api || !session) return;
    if (passwordNext !== passwordConfirm) { setPasswordError("New passwords do not match."); return; }
    setPasswordBusy(true); setPasswordError("");
    try {
      await api.password(passwordCurrent, passwordNext);
      setPasswordCurrent(""); setPasswordNext(""); setPasswordConfirm("");
      onToast("Password changed. Sign in again with your new password.");
      onPasswordChanged();
    } catch (e) {
      setPasswordError(e instanceof AccountError && e.status === 401 ? "Current password is incorrect." : e instanceof AccountError && e.status === 400 ? "Use a new password of at least 12 characters." : errorMessage(e));
    } finally { setPasswordBusy(false); }
  }
  useEffect(() => {
    if (!isTauri()) return;
    Promise.all([
      invoke<Record<string, string>>("diagnostics").catch(() => null),
      invoke<Record<string, boolean>>("playback_capabilities").catch(() => null),
    ]).then(([d, c]) => {
      const next: Record<string, string> = {};
      if (d) Object.entries(d).forEach(([k, v]) => { next[k] = String(v); });
      if (c) next["Playback capabilities"] = Object.entries(c).map(([k, v]) => k.split("_").join(" ") + ": " + (v ? "yes" : "no")).join(" · ");
      setDiagnostics(next);
    });
  }, []);
  useEffect(() => {
    if (section !== "Devices" || !api) return;
    let live = true;
    setSessionsLoading(true); setMessage("");
    api.sessions().then((rows) => { if (live) setSessions(rows); }).catch(() => { if (live) setMessage("Unable to load sessions."); }).finally(() => { if (live) setSessionsLoading(false); });
    return () => { live = false; };
  }, [section, api]);
  async function renameSession(id: string) {
    if (!api || sessionBusy) return;
    const name = renameValue.trim();
    if (!name) return;
    setSessionBusy(true); setMessage("");
    try {
      const result = await api.renameSession(id, name);
      setSessions((rows) => rows.map((row) => row.id === id ? { ...row, device: result.device } : row));
      setRenamingSession(null); setRenameValue("");
      onToast("Device name updated.");
    } catch { setMessage("Unable to rename that device."); }
    finally { setSessionBusy(false); }
  }
  function devicePlatform(device: string): string {
    const value = device.toLowerCase();
    if (value.includes("android tv") || value.includes("google tv")) return "Android TV (reported)";
    if (value.includes("android")) return "Android phone (reported)";
    if (value.includes("ios") || value.includes("iphone") || value.includes("ipad")) return "iOS (reported)";
    if (value.includes("windows")) return "Windows desktop (reported)";
    if (value.includes("linux") || value.includes("fedora")) return "Linux desktop (reported)";
    if (value.includes("browser") || value.includes("web")) return "Web browser (reported)";
    return "Client-reported device";
  }
  const nav = ["General", "Account", "Profiles", "Household", "Privacy", "Playback", "Recommendations", "Streaming", "Audio", "Subtitles", "Storage", "Devices", "Advanced", "About"];

  const currentPrefs = store?.view.prefs ?? defaults;
  return (
    <div className="mv-settings">
      <aside className="mv-settings-nav"><span className="mv-eyebrow">Settings</span><h1>Settings</h1>{nav.map((item) => <button key={item} className={section === item ? "active" : ""} onClick={() => setSection(item)}>{item}</button>)}</aside>
      <div className="mv-settings-body">
        {section === "General" && (
          <section className="mv-settings-section"><h2>General</h2><p>Application language and startup behaviour for this device.</p>
            <label className="mv-field">Interface language<select value={interfaceLanguage} onChange={(e) => { onLanguageChange(e.currentTarget.value); onToast("Interface language preference saved."); }}>{languages.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></label>
            <button className="mv-btn" onClick={onProfileSwitch}>Switch profile</button>
            <div className="mv-desktop-settings">
              <h3>Desktop startup</h3>
              {desktopConfig ? (
                <>
                  <label className="mv-switch-row"><span>Launch Movirune at system startup</span><input type="checkbox" disabled={desktopConfigBusy} checked={desktopConfig.autostart} onChange={(e) => void updateDesktopConfig({ autostart: e.currentTarget.checked })} /></label>
                  <p className="mv-muted">Closing the window stops playback and quits Movirune.</p>
                </>
              ) : <p className="mv-muted">Startup controls are available in the native desktop application.</p>}
              {message && <p className="mv-inline-error" role="alert">{message}</p>}
            </div>
          </section>
        )}
        {section === "Account" && (
          <section className="mv-settings-section"><h2>Account</h2>{session ? <><p>Signed in as {session.account}. Account identifiers are scoped to {endpoint}.</p>
            <form className="mv-form mv-password-form" onSubmit={(e) => void changePassword(e)}>
              <h3>Change password</h3>
              <label className="mv-field">Current password<input type="password" autoComplete="current-password" required value={passwordCurrent} onChange={(e) => setPasswordCurrent(e.currentTarget.value)} /></label>
              <label className="mv-field">New password<input type="password" autoComplete="new-password" minLength={12} required value={passwordNext} onChange={(e) => setPasswordNext(e.currentTarget.value)} placeholder="At least 12 characters" /></label>
              <label className="mv-field">Confirm new password<input type="password" autoComplete="new-password" minLength={12} required value={passwordConfirm} onChange={(e) => setPasswordConfirm(e.currentTarget.value)} /></label>
              {passwordError && <div className="mv-inline-error" role="alert">{passwordError}</div>}
              <button className="mv-btn primary" disabled={passwordBusy}>{passwordBusy ? "Updating…" : "Update password"}</button>
            </form>
            <p className="mv-muted">Changing your password signs out all sessions, including this device.</p>
            <p className="mv-muted">{t(interfaceLanguage, "account.emailUnverified")}</p>
            <button className="mv-btn" onClick={onSignOut}>Sign out</button>
            <div className="mv-account-danger">
              <h3>{t(interfaceLanguage, "account.deleteTitle")}</h3>
              <p className="mv-muted">{t(interfaceLanguage, "account.deleteDescription")}</p>
              <form className="mv-form mv-delete-account" onSubmit={(e) => void deleteAccount(e)} noValidate>
                <label className="mv-field">{t(interfaceLanguage, "account.deletePassword")}<input type="password" autoComplete="current-password" value={deletePassword} onChange={(e) => setDeletePassword(e.currentTarget.value)} /></label>
                <label className="mv-field">{t(interfaceLanguage, "account.deleteConfirm")}<input type="text" value={deleteConfirm} onChange={(e) => setDeleteConfirm(e.currentTarget.value)} placeholder="DELETE" /></label>
                {deleteError && <div className="mv-inline-error" role="alert">{deleteError}</div>}
                <button className="mv-btn danger" disabled={deleteBusy || !deletePassword || !deleteConfirm}>{deleteBusy ? "Deleting…" : t(interfaceLanguage, "account.deleteButton")}</button>
              </form>
            </div></> : <><p>You are browsing as a guest. Sign in to synchronize profiles, watchlists and progress.</p><button className="mv-btn" onClick={onGuest}>Back to welcome</button></>}</section>
        )}
        {section === "Profiles" && (
          <section className="mv-settings-section"><h2>Profiles</h2><p>Current profile: <b>{profile?.name ?? "Guest"}</b></p><button className="mv-btn primary" onClick={onProfileSwitch}>Switch or manage profiles</button></section>
        )}
        {section === "Household" && (
          <HouseholdSection api={api} profile={profile} onToast={onToast} />
        )}
        {section === "Privacy" && (
          <section className="mv-settings-section"><h2>Privacy</h2><p>Verified viewing activity records confirmed playback intervals for this profile with UTC timestamps. It is separate from saved progress and never uploaded to third parties.</p>
            {!profile?.id ? <p className="mv-muted">Sign in and choose a profile to manage verified activity.</p> : !api ? <p className="mv-muted">Sign in to manage verified viewing activity.</p> : (
              <div className="mv-desktop-settings">
                <h3>Verified viewing activity</h3>
                <label className="mv-switch-row"><span>Collect verified playback activity for this profile</span><input type="checkbox" disabled={activityBusy || activityEnabled === null} checked={activityEnabled ?? false} onChange={(e) => void saveActivityEnabled(e.currentTarget.checked)} /></label>
                <p className="mv-muted">Disabling stops new verified activity. Saved progress, watch history and existing verified totals remain available.</p>
                <div className="mv-actions"><button type="button" className="mv-btn danger" disabled={activityBusy} onClick={() => void clearVerifiedActivity()}>Delete verified viewing activity</button></div>
                <p className="mv-muted">Deleting verified activity does not remove saved playback progress or watch history. It permanently removes recorded viewing sessions for this profile.</p>
                {activityMessage && <p className="mv-inline-error" role="alert">{activityMessage}</p>}
              </div>
            )}
          </section>
        )}
        {section === "Playback" && (
          <section className="mv-settings-section"><h2>Playback</h2><label className="mv-field">Preferred language<select value={currentPrefs.language ?? "en"} onChange={(e) => void updatePrefs({ language: e.target.value })}>{languages.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></label><label className="mv-switch-row"><span>Autoplay next episode</span><input type="checkbox" checked={currentPrefs.autoplay ?? false} onChange={(e) => void updatePrefs({ autoplay: e.currentTarget.checked })} /></label><label className="mv-switch-row"><span>Open stream playback in a separate player window</span><input type="checkbox" checked={externalPlayer} onChange={(e) => { const next = e.currentTarget.checked; setExternalPlayer(next); localStorage.setItem("movirune:external", next ? "yes" : "no"); onToast("Player window preference saved."); }} /></label><label className="mv-field">Hardware acceleration<select value={hwdecPreference} onChange={(e) => updateHwdecPreference(e.currentTarget.value as "auto-safe" | "nvdec-copy" | "no")}><option value="auto-safe">Automatic (safe, NVIDIA NVDEC where available)</option><option value="nvdec-copy">NVIDIA NVDEC copy-back</option><option value="no">Software decoding</option></select></label><label className="mv-field">Source sorting<select value={currentPrefs.sourceSort ?? "best"} onChange={(e) => void updatePrefs({ sourceSort: e.currentTarget.value as "best" | "name" | "provider" })}><option value="best">Provider order</option><option value="name">Source name</option><option value="provider">Provider</option></select></label>
            <p className="mv-muted">Native hardware decoding and source selection use the active desktop player engine. Cinematic pause timers remain 2.5 s playing and 3 s paused.</p></section>
        )}
        {section === "Recommendations" && (
          <section className="mv-settings-section"><h2>Recommendations</h2>
            <p>Recommendations are profile-scoped and based on this profile's watch history, progress, watchlist/favorites and metadata preferences on this device. Movirune does not send viewing history to unrelated external services.</p>
            <label className="mv-switch-row"><span>Personalized recommendations</span><input type="checkbox" checked={recControls.enabled} onChange={(e) => onToggleRecommendations(e.currentTarget.checked)} /></label>
            <div className="mv-actions"><button type="button" className="mv-btn" onClick={onResetRecommendations}>Reset recommendations</button></div>
            <p className="mv-muted">Hidden titles: {recControls.hidden.length}. Use “Not interested” on a recommendation card to hide it from this profile.</p>
            {recControls.hidden.length > 0 && <details className="mv-about-build"><summary>Hidden recommendations</summary><ul className="mv-muted">{recControls.hidden.slice(-20).reverse().map((id) => <li key={id}>{id}</li>)}</ul></details>}
            <p className="mv-muted">Why you see recommendations: recent meaningful watches carry more weight than old activity, accidental/very short plays are ignored, and completed series are aggregated so one long show does not dominate.</p>
          </section>
        )}
        {section === "Streaming" && (
          <section className="mv-settings-section"><h2>Streaming</h2><p>Persistent device preferences for P2P playback, recovery and bandwidth. These settings apply across profiles and restarts.</p>
            {!isTauri() ? <p className="mv-muted">Native P2P streaming controls are available in the Linux desktop application.</p> : p2pStorage ? (
              <>
                <div className="mv-p2p-consent-card">
                  <h3>{p2pStorage.consentGranted && p2pStorage.p2pEnabled ? "BitTorrent P2P playback is enabled on this device" : "BitTorrent P2P playback is disabled"}</h3>
                  <p className="mv-muted">P2P connects directly to peers and trackers, can expose your IP address to peers, downloads selected media into the local cache and may upload pieces while a session is active. Use it only for content you are authorized to access. Movirune does not relay media through its account service.</p>
                  {p2pStorage.consentGranted && p2pStorage.p2pEnabled ? (
                    <label className="mv-switch-row"><span>P2P playback enabled</span><input type="checkbox" disabled={p2pStorageBusy} checked={p2pStorage.p2pEnabled} onChange={(e) => void updateP2pStreaming({ p2pEnabled: e.currentTarget.checked })} /></label>
                  ) : (
                    <div className="mv-actions">
                      <button type="button" className="mv-btn primary" disabled={p2pStorageBusy} onClick={() => void updateP2pStreaming({ consentGranted: true, p2pEnabled: true })}>Accept P2P disclosure and enable</button>
                      <button type="button" className="mv-btn ghost" disabled={p2pStorageBusy} onClick={() => void updateP2pStreaming({ consentGranted: false, p2pEnabled: false })}>Reset P2P consent</button>
                    </div>
                  )}
                </div>
                <label className="mv-switch-row"><span>Connection recovery</span><input type="checkbox" disabled={p2pStorageBusy} checked={p2pStorage.recoveryEnabled} onChange={(e) => void updateP2pStreaming({ recoveryEnabled: e.currentTarget.checked })} /></label>
                <label className="mv-switch-row"><span>Prefer automatic fallback to another compatible authorized source</span><input type="checkbox" disabled={p2pStorageBusy} checked={p2pStorage.fallbackEnabled} onChange={(e) => void updateP2pStreaming({ fallbackEnabled: e.currentTarget.checked })} /></label>
                <label className="mv-field">Bandwidth limit (KiB/s, 0 = unlimited)<input type="number" min="0" max="10000000" step="100" defaultValue={p2pStorage.bandwidthLimitKbps} key={p2pStorage.bandwidthLimitKbps} onBlur={(e) => { const value = Number(e.currentTarget.value); if (Number.isFinite(value) && value >= 0) void updateP2pStreaming({ bandwidthLimitKbps: Math.floor(value) }); }} /></label>
                <p className="mv-muted">Streaming cache budget: {byteLabel(p2pStorage.configuredBudgetBytes)} · current cache {byteLabel(p2pStorage.cacheUsageBytes)} · available disk {byteLabel(p2pStorage.availableBytes)}. Manage cache budget and cleanup in Storage.</p>
                <div className="mv-actions">
                  <button type="button" className="mv-btn" disabled={p2pStorageBusy} onClick={() => void loadP2pStorage()}>Refresh streaming diagnostics</button>
                  {p2pStorage.consentGranted && <button type="button" className="mv-btn danger" disabled={p2pStorageBusy} onClick={() => void updateP2pStreaming({ consentGranted: false, p2pEnabled: false })}>Revoke P2P consent</button>}
                </div>
                <p className="mv-muted">Diagnostics: {p2pStorage.activeSessions} active session(s) · {p2pStorage.cacheEntries} cache entries · {byteLabel(p2pStorage.reserveBytes)} free-space reserve · native keyring/addon sources remain subject to their own consent checks.</p>
                {p2pStorageError && <div className="mv-inline-error" role="alert">{p2pStorageError}</div>}
              </>
            ) : <p className="mv-muted">Loading streaming settings…</p>}
          </section>
        )}
        {section === "Audio" && (
          <section className="mv-settings-section"><h2>Audio</h2><label className="mv-field">Preferred audio language<select value={currentPrefs.audio ?? "en"} onChange={(e) => void updatePrefs({ audio: e.target.value })}>{languages.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></label><p className="mv-muted">Preferred audio is used when matching available tracks and source preferences.</p></section>
        )}
        {section === "Subtitles" && (
          <section className="mv-settings-section"><h2>Subtitles</h2><label className="mv-field">Preferred subtitles<select value={currentPrefs.subtitles ?? "off"} onChange={(e) => void updatePrefs({ subtitles: e.target.value })}><option value="off">Off</option><option value="auto">Automatic</option>{languages.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></label><p className="mv-muted">Preserve external SubRip import and styling controls inside the native player.</p></section>
        )}
        {section === "Storage" && (
          <section className="mv-settings-section"><h2>Storage</h2><p>Local profile state is stored in local browser/native storage; guest state uses bounded SQLite/local persistence. Clearing account data is available from sign-out.</p>
            <dl className="mv-details"><div><dt>Local storage reported by WebView</dt><dd>{(storageUsage.total / 1024).toFixed(1)} KB</dd></div><div><dt>Saved metadata cache</dt><dd>{(storageUsage.mediaCache / 1024).toFixed(1)} KB</dd></div><div><dt>Recent searches</dt><dd>{(storageUsage.recent / 1024).toFixed(1)} KB</dd></div><div><dt>Other local preferences</dt><dd>{(storageUsage.other / 1024).toFixed(1)} KB</dd></div></dl>
            <div className="mv-actions"><button type="button" className="mv-btn" disabled={storageUsage.mediaCache === 0 && storageUsage.recent === 0} onClick={() => { if (!window.confirm("Clear cached metadata and recent searches? Saved titles, watchlist, progress and settings are preserved.")) return; for (let index = localStorage.length - 1; index >= 0; index -= 1) { const key = localStorage.key(index) ?? ""; if (key.startsWith("movirune:media-cache:") || key === "movirune:recent-searches") localStorage.removeItem(key); } setMessage("Metadata cache and recent searches cleared."); onToast("Cache cleared."); }}>Clear metadata cache</button></div>
            <p className="mv-muted">No centralized media or artwork files are stored by Movirune. Local database usage is managed by the native app data directory.</p>
            <div className="mv-p2p-storage">
              <h3>P2P playback cache</h3>
              {!isTauri() ? <p className="mv-muted">Native P2P storage controls are available in the Linux desktop application.</p> : p2pStorage ? (
                <>
                  <dl className="mv-details">
                    <div><dt>Current cache usage</dt><dd>{byteLabel(p2pStorage.cacheUsageBytes)}</dd></div>
                    <div><dt>Available disk space</dt><dd>{byteLabel(p2pStorage.availableBytes)}</dd></div>
                    <div><dt>Configured cache budget</dt><dd>{byteLabel(p2pStorage.configuredBudgetBytes)}</dd></div>
                    <div><dt>Cache location</dt><dd><code>{p2pStorage.cachePath}</code></dd></div>
                    <div><dt>Automatic cleanup</dt><dd>{p2pStorage.autoCleanup ? "Enabled for stale inactive sessions" : "Disabled"}</dd></div>
                    <div><dt>Storage diagnostics</dt><dd>{byteLabel(p2pStorage.cacheUsageBytes)} used · {p2pStorage.cacheEntries} cache entries · {p2pStorage.activeSessions} active sessions · reserve {byteLabel(p2pStorage.reserveBytes)} · metadata overhead {byteLabel(p2pStorage.overheadBytes)} · disk total {byteLabel(p2pStorage.totalBytes)}</dd></div>
                  </dl>
                  <label className="mv-field">Cache budget (GiB)<input type="number" min={(p2pStorage.minBudgetBytes / (1 << 30))} max={(p2pStorage.maxBudgetBytes / (1 << 30))} step="0.5" value={p2pBudgetGiB} onChange={(e) => setP2pBudgetGiB(e.currentTarget.value)} /></label>
                  <p className="mv-muted">Allowed range: {byteLabel(p2pStorage.minBudgetBytes)} to {byteLabel(p2pStorage.maxBudgetBytes)}. Only the selected media file is requested from a torrent; a {byteLabel(p2pStorage.reserveBytes)} free-space safety reserve is preserved.</p>
                  <label className="mv-switch-row"><span>Automatically clean expired inactive P2P sessions</span><input type="checkbox" disabled={p2pStorageBusy} checked={p2pStorage.autoCleanup} onChange={(e) => void toggleP2pAutoCleanup(e.currentTarget.checked)} /></label>
                  <div className="mv-actions">
                    <button type="button" className="mv-btn primary" disabled={p2pStorageBusy} onClick={() => void saveP2pBudget()}>Save budget</button>
                    <button type="button" className="mv-btn" disabled={p2pStorageBusy || (p2pStorage.cacheUsageBytes === 0 && p2pStorage.cacheEntries === 0)} onClick={() => void clearP2pCache()}>Clear completed cache</button>
                    <button type="button" className="mv-btn" disabled={p2pStorageBusy} onClick={() => void loadP2pStorage()}>Refresh storage diagnostics</button>
                  </div>
                  {p2pStorageError && <div className="mv-inline-error" role="alert">{p2pStorageError}</div>}
                </>
              ) : <p className="mv-muted">Loading P2P storage information…</p>}
              {!p2pStorage && p2pStorageError && <div className="mv-inline-error" role="alert">{p2pStorageError}</div>}
            </div>
          </section>
        )}
        {section === "Devices" && (
          <section className="mv-settings-section"><h2>Connected devices</h2>{session ? <><p className="mv-muted">Devices with active Movirune sessions. Last active and platform labels are reported by the session; online presence is not inferred. Enable remote control below to allow an authorized phone on this account to control playback here.</p>
<div className="mv-p2p-consent-card"><h3>Remote control</h3><p className="mv-muted">Allow an authorized signed-in phone on this account to control playback on this device. Movirune relays only validated playback commands (play, pause, seek, volume, tracks and episodes) through short-lived expiring credentials. It never exposes shell, files, source URLs or provider credentials. Kids and PIN-locked profiles are not remotely controllable.</p>{connectAvailable ? <><label className="mv-switch-row"><span>Allow remote control on this device</span><input type="checkbox" disabled={connectBusy} checked={connectEnabled} onChange={(e) => void onToggleConnect(e.currentTarget.checked)} /></label><p className="mv-muted" role="status">{connectControllers.length > 0 ? "Remote connected: " + connectControllers.map((controller) => controller.device).join(", ") : connectEnabled ? "Remote control is enabled. No phone is currently connected." : "Remote control is disabled."}</p></> : <p className="mv-muted">Select an adult profile and sign in to enable remote control.</p>}{connectError && <div className="mv-inline-error" role="alert">{connectError}</div>}</div>{sessionsLoading && <p className="mv-muted">Loading sessions…</p>}{sessions.length === 0 && !sessionsLoading ? <p className="mv-muted">No active sessions were returned.</p> : null}{sessions.map((d) => <article className="mv-card mv-device-card" key={d.id}><div className="mv-device-copy"><b>{d.device}</b><small>{session.current === d.id ? "This device" : d.id}{d.last_active_at && Number.isFinite(Date.parse(d.last_active_at)) ? " · last active " + new Date(d.last_active_at).toLocaleString() : " · last active unavailable"} · expires {new Date(d.expires_at).toLocaleString()}</small><small>{devicePlatform(d.device)} · capabilities not remotely verified</small></div><div className="mv-actions">{renamingSession === d.id ? <><input className="mv-input compact" aria-label="Device name" value={renameValue} maxLength={80} onChange={(event) => setRenameValue(event.currentTarget.value)} /><button type="button" className="mv-btn compact primary" disabled={sessionBusy || !renameValue.trim()} onClick={() => void renameSession(d.id)}>Save name</button><button type="button" className="mv-btn compact ghost" onClick={() => { setRenamingSession(null); setRenameValue(""); }}>Cancel</button></> : <button type="button" className="mv-btn compact" onClick={() => { setRenamingSession(d.id); setRenameValue(d.device); }}>Rename</button>}{session.current !== d.id && <button className="mv-btn compact" onClick={() => void api?.revoke(d.id).then(() => { setSessions(sessions.filter((x) => x.id !== d.id)); onToast("Session revoked."); }, () => setMessage("Unable to revoke that session."))}>Disconnect</button>}</div></article>)}<p role="status">{message}</p><div className="mv-actions"><button className="mv-btn" onClick={() => { setSessionsLoading(true); api?.sessions().then(setSessions, () => setMessage("Unable to load sessions.")).finally(() => setSessionsLoading(false)); }}>Refresh sessions</button><button className="mv-btn ghost" disabled={sessionsLoading || sessions.filter((entry) => entry.id !== session.current).length === 0} onClick={() => void revokeOtherSessions()}>{t(interfaceLanguage, "account.revokeOthers")}</button></div></> : <p>Sign in to manage device sessions.</p>}</section>
        )}
        {section === "Advanced" && (
          <section className="mv-settings-section"><h2>Advanced</h2><dl className="mv-details"><div><dt>Account environment</dt><dd>{environment}</dd></div><div><dt>Account service</dt><dd>{endpoint || "Not configured"}</dd></div>{Object.entries(diagnostics).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
            <div className="mv-actions"><button type="button" className="mv-btn" onClick={() => { void navigator.clipboard?.writeText(JSON.stringify({ environment, endpoint, diagnostics }, null, 2)).then(() => onToast("Redacted diagnostics copied."), () => onToast("Unable to copy diagnostics.")); }}>Copy redacted diagnostics</button></div>
            <p className="mv-muted">Diagnostics contain environment, diagnostics, rendering and playback capability fields only. Credentials and tokens are excluded.</p></section>
        )}
        {section === "About" && (
          <section className="mv-settings-section mv-about">
            <div className="mv-about-hero">
              <img src={markUrl} alt="" className="mv-about-mark" />
              <div><h2>Movirune</h2><p className="mv-about-tagline">Your cinema, everywhere.</p><p>Movirune is a free and open-source, local-first media application designed for cinematic discovery, personal media libraries and native playback, with optional account synchronization.</p></div>
            </div>
            <div className="mv-about-meta"><span>{diagnostics.version ? "Version " + diagnostics.version : "Desktop alpha"}</span><span>GPL-3.0-or-later</span><span>Optional account sync</span></div>
            <article className="mv-about-creator">
              <img src={portraitUrl} alt="Sid-Ali Kharef" className="mv-about-portrait" />
              <div>
                <span className="mv-eyebrow">Creator &amp; Lead Developer</span>
                <h3>Sid-Ali Kharef</h3>
                <p className="mv-about-role">Senior Full-Stack Software Engineer · Algeria</p>
                <p>Sid-Ali Kharef is a software engineer passionate about open-source technology, performant applications and creating accessible digital experiences. Movirune is an independent initiative built around privacy, flexibility, native performance and a better entertainment experience.</p>
                <div className="mv-links-grid">
                  <a href="https://sidalikharef.cc" target="_blank" rel="noreferrer">Developer website</a>
                  <a href="https://github.com/sidalikharef" target="_blank" rel="noreferrer">Developer GitHub</a>
                  <a href="https://movirune.sidalikharef.cc/" target="_blank" rel="noreferrer">Movirune website</a>
                  <a href="https://github.com/sidalikharef/movirune" target="_blank" rel="noreferrer">Source code</a>
                </div>
              </div>
            </article>
            <div className="mv-about-grid">
              <article className="mv-about-card"><h3>Community &amp; support</h3><div className="mv-links-grid"><a href="https://github.com/sidalikharef/movirune/issues" target="_blank" rel="noreferrer">Report a bug</a><a href="https://github.com/sidalikharef/movirune/releases" target="_blank" rel="noreferrer">View releases</a><a href="https://github.com/sidalikharef/movirune" target="_blank" rel="noreferrer">Contribute</a><a href="https://discord.gg/bcdaaJrh5" target="_blank" rel="noreferrer">Join Discord</a></div></article>
              <article className="mv-about-card"><h3>Open-source credits</h3><p>Built with Rust, Tauri, React, TypeScript, Go, PostgreSQL and mpv. Metadata and artwork from TMDB; television and episode metadata from TVmaze. Third-party notices are included with the source distribution.</p><p className="mv-muted">This product uses the TMDB API but is not endorsed or certified by TMDB.</p></article>
            </div>
            <details className="mv-about-build">
              <summary>Build information</summary>
              <dl className="mv-details"><div><dt>Application version</dt><dd>{diagnostics.version || "Alpha"}</dd></div><div><dt>Operating system</dt><dd>{diagnostics.os || environment}</dd></div><div><dt>Architecture</dt><dd>{diagnostics.arch || "Desktop"}</dd></div>{Object.entries(diagnostics).filter(([key]) => !["version", "os", "arch"].includes(key)).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl>
              <button type="button" className="mv-btn" onClick={() => { void navigator.clipboard?.writeText(JSON.stringify({ application: "Movirune", version: diagnostics.version, os: diagnostics.os, arch: diagnostics.arch, environment, ...diagnostics }, null, 2)).then(() => onToast("Build information copied."), () => onToast("Unable to copy build information.")); }}>Copy build information</button>
            </details>
            <p role="status" className="mv-muted">{message}</p>
          </section>
        )}
      </div>
    </div>
  );
}

export default function AppV3() {
  const graphicsCompat = useGraphicsCompatibility();
  const [bootState, setBootState] = useState<"booting" | "checking" | "restoring" | "recoverable" | "ready">("booting");
  const [buildInfo, setBuildInfo] = useState<{ version?: string; revision?: string }>({});
  const [bootError, setBootError] = useState("");
  const [bootRetry, setBootRetry] = useState(0);
  const [stage, setStage] = useState<"auth" | "profiles" | "onboarding" | "main">("auth");
  const [endpoint, setEndpoint] = useState(isTauri() ? "" : browserEndpoint);
  const [environment, setEnvironment] = useState(isTauri() ? "" : "browser");
  const [session, setSession] = useState<SessionState>();
  const [profile, setProfile] = useState<Profile>();
  const [store, setStore] = useState<ProfileStore | null>(null);
  const [guest, setGuest] = useState<Guest>({ saved: [], favorites: [], collections: [], addons: [], hidden: [], progress: {}, providers: [], error: false });
  const [guestMode, setGuestMode] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [authInfo, setAuthInfo] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [recoveryStep, setRecoveryStep] = useState<"request" | "complete">("request");
  const [recoveryToken, setRecoveryToken] = useState("");
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryMessage, setRecoveryMessage] = useState("");
  const [onboarding, setOnboarding] = useState<{ profile: Profile; avatar: string; genres: string[]; languages: string[] } | null>(null);
  useEffect(() => {
    setError("");
  }, [authMode, displayName, email, password, confirm, acceptTerms]);
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [page, setPage] = useState<Page>("Home");
  const [homeUnavailable, setHomeUnavailable] = useState(false);
  const [nightsOpen, setNightsOpen] = useState(false);
  const [notificationUnread, setNotificationUnread] = useState(0);
  const [nightsMode, setNightsMode] = useState<"surprise" | "tonight">("surprise");
  const [discoverState, setDiscoverState] = useState<{ scope: string; filters: DiscoverViewFilters; moodId?: string; collectionId?: string }>();
  const [catalogState, setCatalogState] = useState<{ scope: string; filters: Partial<Record<CatalogKey, DiscoverFilters>> }>();
  const [catalogueView, setCatalogueView] = useState<{ title: string; query: Browse }>();
  const [detailId, setDetailId] = useState<string>();
  const [detailSummary, setDetailSummary] = useState<MediaRecord>();
  const [personId, setPersonId] = useState<string>();
  const [personInitial, setPersonInitial] = useState<{ name: string; profile?: string }>();
  const [selectedProfile, setSelectedProfile] = useState<Profile>();
  const [pin, setPin] = useState("");
  const [showNewProfile, setShowNewProfile] = useState(false);
  const [manageProfiles, setManageProfiles] = useState(false);
  const [libraryTab, setLibraryTab] = useState<"continue" | "watchlist" | "favorites" | "history" | "collections" | "statistics" | "local">("continue");
  const [accountAddons, setAccountAddons] = useState<CommunityEntry[]>([]);
  const [addonsTick, setAddonsTick] = useState(0);
  const refreshAddons = useCallback(() => setAddonsTick((value) => value + 1), []);
  const [addonCatalogueView, setAddonCatalogueView] = useState<{ addon: LocalAddon; catalog: ManifestCatalog }>();
  const [addonDetail, setAddonDetail] = useState<{ addon: LocalAddon; initial: AddonMeta }>();
  const [addonSearchResults, setAddonSearchResults] = useState<Array<{ addon: LocalAddon; meta: AddonMeta }>>([]);
  const [addonSearchLoading, setAddonSearchLoading] = useState(false);
  const [mediaCache, setMediaCache] = useState<Record<string, MediaRecord>>({});
  const [mediaCacheLoaded, setMediaCacheLoaded] = useState("");
  const [savedFailures, setSavedFailures] = useState<Record<string, string>>({});
  const [savedRetryTick, setSavedRetryTick] = useState(0);
  const [watchlistQuery, setWatchlistQuery] = useState("");
  const [watchlistType, setWatchlistType] = useState<"all" | "movie" | "tv">("all");
  const [watchlistSort, setWatchlistSort] = useState<"recent" | "title" | "year">("recent");
  const [favoritesQuery, setFavoritesQuery] = useState("");
  const [favoritesSort, setFavoritesSort] = useState<"recent" | "title" | "year">("recent");
  const [historyQuery, setHistoryQuery] = useState("");
  const [historyFilter, setHistoryFilter] = useState<"all" | "watched" | "in-progress">("all");
  const [newName, setNewName] = useState("");
  const [newPin, setNewPin] = useState("");
  const [newPinConfirm, setNewPinConfirm] = useState("");
  const [newPinEnabled, setNewPinEnabled] = useState(false);
  const [newAvatar, setNewAvatar] = useState<string>(avatarEntries[0]?.id ?? avatars[0]);
  const [avatarGalleryTarget, setAvatarGalleryTarget] = useState<"new" | "edit">();
  const [parentalOpen, setParentalOpen] = useState(false);
  const [parentalPassword, setParentalPassword] = useState("");
  const [parentalError, setParentalError] = useState("");
  const [parentalBusy, setParentalBusy] = useState(false);
  const [interfaceLanguage, setInterfaceLanguage] = useState(() => (typeof localStorage !== "undefined" && localStorage.getItem("movirune:interface-language")) || "en");
  const [editingProfile, setEditingProfile] = useState<Profile>();
  const [editName, setEditName] = useState("");
  const [editAvatar, setEditAvatar] = useState<string>(avatars[0]);
  const [editPin, setEditPin] = useState("");
  const [editPinConfirm, setEditPinConfirm] = useState("");
  const [editProtect, setEditProtect] = useState(false);
  const [removingProfile, setRemovingProfile] = useState<Profile>();
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    const stored = typeof localStorage !== "undefined" ? localStorage.getItem("movirune:sidebar-expanded") : null;
    if (stored !== null) return stored === "true";
    return typeof matchMedia === "function" ? matchMedia("(min-width: 1000px)").matches : true;
  });
  const [trailerPlayback, setTrailerPlayback] = useState<{ current: TrailerRecord; list: TrailerRecord[]; title: string }>();
  const [settingsStartSection, setSettingsStartSection] = useState("General");
  const [appLoading, setAppLoading] = useState(true);
  const [preparingProfile, setPreparingProfile] = useState<{ name: string; avatar: string } | null>(null);
  const [search, setSearch] = useState("");
  const debounced = search.trim();
  const [searchType, setSearchType] = useState<"all" | "movie" | "tv" | "anime" | "people">("all");
  const [searchFilters, setSearchFilters] = useState<DiscoverFilters>(sharedDiscoverFilters);
  const [searchResults, setSearchResults] = useState<MediaRecord[]>([]);
  const [searchPeople, setSearchPeople] = useState<PersonSearchResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchLoadingMore, setSearchLoadingMore] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [searchHasMore, setSearchHasMore] = useState(false);
  const [searchPage, setSearchPage] = useState(1);
  const [searchRetry, setSearchRetry] = useState(0);
  const [expandedSearchSections, setExpandedSearchSections] = useState<Set<string>>(new Set());
  const [searchBackdrop, setSearchBackdrop] = useState("");
  const searchGeneration = useRef(0);
  const [playing, setPlaying] = useState<{ id: string; title: string; source?: string; local?: { id: string; start?: number; external?: boolean }; p2p?: { infoHash: string; fileHint?: string; fileIdx?: number; trackers?: string[]; optIn: boolean }; subtitle?: { url: string; label: string }; subtitles?: Array<{ url: string; label: string }>; originalLanguage?: string; start?: number; episode?: string; overview?: string; logo?: string; backdrop?: string; provider?: string; quality?: string; live?: LivePlayback }>();
  const [watchTarget, setWatchTarget] = useState<WatchTarget>();
  const [, setTick] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchFocusRequested = useRef(false);
  const scrollMemory = useRef(new Map<string, number>());
  const lastScroll = useRef(0);
  const previousView = useRef<string>();
  const discoverScope = (session?.account ?? "guest") + ":" + (profile?.id ?? "local");
  const currentCatalogFilters = (kind: CatalogKey): DiscoverFilters => (catalogState?.scope === discoverScope && catalogState.filters[kind]) || catalogDefaultFilters(kind);
  const changeCatalogFilters = useCallback((kind: CatalogKey, filters: DiscoverFilters) => setCatalogState((previous) => ({
    scope: discoverScope,
    filters: { ...(previous?.scope === discoverScope ? previous.filters : {}), [kind]: filters },
  })), [discoverScope]);
  const currentDiscover = discoverState?.scope === discoverScope ? discoverState : { scope: discoverScope, filters: defaultDiscoverFilters, moodId: undefined as string | undefined, collectionId: undefined as string | undefined };
  const discoverFilters = currentDiscover.filters;
  const discoverMoodId = currentDiscover.moodId;
  const discoverCollectionId = currentDiscover.collectionId;
  const changeDiscoverFilters = useCallback((filters: DiscoverViewFilters) => setDiscoverState((previous) => ({
    scope: discoverScope,
    filters,
    moodId: previous?.scope === discoverScope ? previous.moodId : undefined,
    collectionId: previous?.scope === discoverScope ? previous.collectionId : undefined,
  })), [discoverScope]);
  const setDiscoverMood = useCallback((moodId?: string) => setDiscoverState((previous) => ({
    scope: discoverScope,
    filters: previous?.scope === discoverScope ? previous.filters : defaultDiscoverFilters,
    moodId,
    collectionId: previous?.scope === discoverScope ? previous.collectionId : undefined,
  })), [discoverScope]);
  const setDiscoverCollection = useCallback((collectionId?: string) => setDiscoverState((previous) => ({
    scope: discoverScope,
    filters: previous?.scope === discoverScope ? previous.filters : defaultDiscoverFilters,
    moodId: previous?.scope === discoverScope ? previous.moodId : undefined,
    collectionId,
  })), [discoverScope]);
  const mainViewKey = (session?.account ?? "guest") + ":" + (profile?.id ?? "local") + ":" + (addonDetail ? "addon-detail:" + addonDetail.addon.manifest.id + ":" + addonDetail.initial.id : addonCatalogueView ? "addon-catalogue:" + addonCatalogueView.addon.manifest.id + ":" + addonCatalogueView.catalog.id : personId ? "person:" + personId : detailId ? "detail:" + detailId : catalogueView ? "catalogue:" + JSON.stringify(catalogueView.query) : page === "My Library" ? page + ":" + libraryTab : page === "Discover" ? page + ":" + discoverFilters.tab + ":" + JSON.stringify(discoverFilters) + ":" + (discoverMoodId ?? "") + ":" + (discoverCollectionId ?? "") : page);
  useEffect(() => {
    if (stage !== "main") return;
    const main = document.getElementById("movirune-main");
    if (!main) return;
    const remember = () => { lastScroll.current = main.scrollTop; };
    main.addEventListener("scroll", remember, { passive: true });
    return () => main.removeEventListener("scroll", remember);
  }, [stage, profile?.id, store?.profile]);
  useLayoutEffect(() => {
    if (stage !== "main") return;
    const main = document.getElementById("movirune-main");
    if (!main) return;
    const previous = previousView.current;
    if (previous !== undefined) {
      scrollMemory.current.delete(previous);
      scrollMemory.current.set(previous, lastScroll.current);
      while (scrollMemory.current.size > 80) scrollMemory.current.delete(scrollMemory.current.keys().next().value!);
    }
    const target = searchFocusRequested.current ? 0 : scrollMemory.current.get(mainViewKey) ?? 0;
    main.scrollTop = target;
    lastScroll.current = target;
    previousView.current = mainViewKey;
    if (searchFocusRequested.current) {
      searchFocusRequested.current = false;
      searchRef.current?.focus({ preventScroll: true });
    }
  }, [stage, mainViewKey, store?.profile]);
  const compactViewport = useMediaQuery("(max-width: 999px)");
  const [documentHidden, setDocumentHidden] = useState(false);
  useEffect(() => {
    const update = () => setDocumentHidden(document.hidden);
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  useEffect(() => {
    if (typeof localStorage !== "undefined" && localStorage.getItem("movirune:sidebar-expanded") === null) setSidebarOpen(!compactViewport);
  }, [compactViewport]);
  function toggleSidebar() {
    setSidebarOpen((open) => {
      const next = !open;
      localStorage.setItem("movirune:sidebar-expanded", String(next));
      return next;
    });
  }

  useEffect(() => {
    if (!playing?.live) return;
    const timer = window.setInterval(() => setTick((value) => value + 1), 30_000);
    return () => window.clearInterval(timer);
  }, [playing?.live?.channel.id]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(""), 3000);
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    document.documentElement.lang = interfaceLanguage;
    document.documentElement.dir = interfaceLanguage === "ar" ? "rtl" : "ltr";
    localStorage.setItem("movirune:interface-language", interfaceLanguage);
  }, [interfaceLanguage]);
  useEffect(() => {
    const synced = (store?.view.prefs ?? defaults).interfaceLanguage;
    if (synced && synced !== interfaceLanguage) setInterfaceLanguage(synced);
  }, [store?.view.prefs.interfaceLanguage]);
  function chooseInterfaceLanguage(next: string) {
    setInterfaceLanguage(next);
    if (store) void updatePrefs({ interfaceLanguage: next });
  }
  const currentPrefs = store?.view.prefs ?? defaults;
  const preferredLanguage = currentPrefs.language || "en";
  useEffect(() => {
    let active = true;
    async function init() {
      if (active) { setBootState("checking"); setBootError(""); }
      if (isTauri()) {
        try {
          const info = await invoke<Record<string, string>>("diagnostics");
          if (active) setBuildInfo({ version: info.version, revision: info.revision });
        } catch { /* diagnostics are optional during startup */ }
      }
      let origin = isTauri() ? "" : browserEndpoint;
      let env = isTauri() ? "browser" : "browser";
      if (isTauri()) {
        try {
          origin = await invoke<string>("account_origin");
          env = await invoke<string>("account_environment_command");
        } catch { origin = ""; try { env = await invoke<string>("account_environment_command"); } catch { env = "unconfigured"; } }
      }
      const storedGuest = await loadGuest().catch(() => null);
      if (!active) return;
      if (storedGuest) setGuest(storedGuest);
      setEndpoint(origin); setEnvironment(env);
      if (origin && isTauri() && env !== "guest") {
        setBootState("restoring");
        try {
          const client = nativeAccount(origin, true);
          await client.restore();
          const me = await client.api.me();
          const profiles = await client.api.profiles();
          if (active) { setSession({ api: client.api, account: me.account, current: me.session, profiles }); setStage("profiles"); }
        } catch (failure) {
          if (active && failure instanceof AccountError && [502, 503, 507].includes(failure.status)) {
            setBootError(failure.status === 507 ? "Secure credential storage is unavailable. Retry or continue to sign in without restoring the saved session." : "The account service could not be reached to restore your saved session. Retry, or continue to sign in. Your remembered credential was not erased.");
            setBootState("recoverable");
            return;
          }
          if (active && failure instanceof AccountError && failure.status === 401) setError("Your saved session expired or was revoked. Sign in again.");
        }
      }
      if (active) { setBootState("ready"); setStage((current) => current === "profiles" ? current : "auth"); }
    }
    void init();
    return () => { active = false; };
  }, [bootRetry]);

  const saveGuest = useCallback((next: Guest) => { setGuest(next); void persistGuest(next); }, []);
  const refreshView = useCallback(() => setTick((n) => n + 1), []);
  const saved = store ? store.view.saved : guest.saved;
  const api = session?.api;
  const profileId = profile?.id;
  const connectBridge = useRef(createConnectBridge());
  useEffect(() => { setNotificationUnread(0); }, [profileId]);
  const publicApi = useMemo(() => {
    if (!endpoint) return undefined;
    return isTauri() ? nativeAccount(endpoint, false).api : new Accounts(endpoint);
  }, [endpoint]);
  const profileReady = stage === "main" && (!profileId || store?.profile === profileId);
  const discoveryApi = bootState === "ready" && profileReady ? api ?? publicApi : undefined;
  const favorites = store ? store.view.favorites : (guest.favorites ?? []);
  const collections = store ? store.view.collections : (guest.collections ?? []);
  const historyEntries = useMemo(() => store
    ? Array.from(store.view.history.entries()).map(([id, progress]) => ({ id, ...progress }))
    : Object.entries(guest.progress).map(([id, progress]) => ({ id, ...progress })), [store?.view.history, guest.progress]);
  const watchedParentIds = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of historyEntries) {
      const identity = canonicalMediaIdentity(entry.id);
      if (identity.provider === "tmdb") ids.add(identity.parentId);
    }
    return ids;
  }, [historyEntries.map((entry) => entry.id).join(",")]);
  const libraryIds = useMemo(() => {
    const ids = new Set<string>();
    const collectionIds: string[] = [];
    for (const collection of collections) collectionIds.push(...collection.items);
    for (const id of [...saved, ...favorites, ...historyEntries.map((entry) => entry.id), ...collectionIds]) {
      const identity = canonicalMediaIdentity(id);
      if (identity.provider === "tmdb") ids.add(identity.parentId);
    }
    return Array.from(ids);
  }, [saved.join(","), favorites.join(","), historyEntries.map((entry) => entry.id).join(","), collections.map((collection) => collection.id + ":" + collection.items.join(",")).join("|")]);
  const mediaCacheKey = "movirune:media-cache:" + (session?.account ?? "guest") + ":" + (profileId ?? "local");
  useEffect(() => {
    try {
      const raw = localStorage.getItem(mediaCacheKey);
      setMediaCache(raw ? JSON.parse(raw) as Record<string, MediaRecord> : {});
    } catch { setMediaCache({}); }
    setSavedFailures({});
    setMediaCacheLoaded(mediaCacheKey);
  }, [mediaCacheKey]);
  useEffect(() => {
    if (mediaCacheLoaded !== mediaCacheKey) return;
    // Persist a metadata cache, never user progress or credentials, off the
    // navigation/render path. Closing the app may discard only fresh cache rows.
    const persist = () => {
      try {
        const bounded: Record<string, MediaRecord> = {};
        for (const [id, item] of Object.entries(mediaCache).slice(-200)) bounded[id] = item;
        localStorage.setItem(mediaCacheKey, JSON.stringify(bounded));
      } catch { /* storage full */ }
    };
    if (typeof window.requestIdleCallback === "function") {
      const idle = window.requestIdleCallback(persist, { timeout: 2500 });
      return () => window.cancelIdleCallback(idle);
    }
    const timer = window.setTimeout(persist, 1000);
    return () => clearTimeout(timer);
  }, [mediaCache, mediaCacheLoaded, mediaCacheKey]);
  const libraryVisible = stage === "main" && page === "My Library" && !detailId && !personId && !catalogueView && !addonDetail && !addonCatalogueView;
  useEffect(() => {
    if (!libraryVisible || !discoveryApi || mediaCacheLoaded !== mediaCacheKey) return;
    const missing = libraryIds.filter((id) => !mediaCache[id] && !savedFailures[id]);
    if (!missing.length) return;
    const control = new AbortController();
    const queue = [...missing];
    // Hydrate in batches rather than re-rendering the entire shell for
    // every individual metadata response.
    const requestOne = async (id: string) => {
      try {
        const query: Browse = { kind: mediaKind(id), feed: "details", id: mediaNumber(id), page: 1, language: preferredLanguage };
        const result = await requestDiscovery(discoveryApi, profileId, query, control.signal);
        const item = result.Items[0];
        return { id, item, error: item ? "" : "Metadata unavailable" };
      } catch (failure) { return { id, item: undefined, error: errorMessage(failure) }; }
    };
    void (async () => {
      while (!control.signal.aborted && queue.length) {
        const batch = await Promise.all(queue.splice(0, 3).map(requestOne));
        if (control.signal.aborted) return;
        const hits = batch.filter(result => result.item);
        const misses = batch.filter(result => !result.item);
        if (hits.length) setMediaCache(previous => {
          const next = { ...previous };
          let changed = false;
          for (const result of hits) if (!next[result.id] && result.item) { next[result.id] = result.item; changed = true; }
          return changed ? next : previous;
        });
        if (misses.length) setSavedFailures(previous => {
          const next = { ...previous };
          for (const result of misses) next[result.id] = result.error;
          return next;
        });
      }
    })();
    return () => control.abort();
  }, [libraryVisible, discoveryApi, mediaCacheLoaded, mediaCacheKey, profileId, preferredLanguage, libraryIds.join(","), savedRetryTick]);
  const rememberMedia = useCallback((id: string, item: MediaRecord) => {
    setMediaCache((previous) => previous[id] ? previous : { ...previous, [id]: item });
  }, []);
  const watchlistItems = useMemo(() => {
    const needle = watchlistQuery.trim().toLowerCase();
    const rows = saved.map((id) => ({ id, media: mediaCache[id], failure: savedFailures[id] })).filter(({ media }) => {
      if (watchlistType !== "all" && media && mediaKind(media.id) !== watchlistType) return false;
      if (watchlistType !== "all" && !media) return false;
      if (needle && !(media?.Name ?? "").toLowerCase().includes(needle)) return false;
      return true;
    });
    if (watchlistSort === "title") rows.sort((a, b) => (a.media?.Name ?? "").localeCompare(b.media?.Name ?? ""));
    else if (watchlistSort === "year") rows.sort((a, b) => (b.media?.Date ?? "").localeCompare(a.media?.Date ?? ""));
    return rows;
  }, [saved.join(","), mediaCache, savedFailures, watchlistQuery, watchlistType, watchlistSort]);
  const favoriteItems = useMemo(() => {
    const needle = favoritesQuery.trim().toLowerCase();
    const rows = favorites.map((id) => ({ id, media: mediaCache[id], failure: savedFailures[id] })).filter(({ media }) => !needle || (media?.Name ?? "").toLowerCase().includes(needle));
    if (favoritesSort === "title") rows.sort((a, b) => (a.media?.Name ?? "").localeCompare(b.media?.Name ?? ""));
    else if (favoritesSort === "year") rows.sort((a, b) => (b.media?.Date ?? "").localeCompare(a.media?.Date ?? ""));
    return rows;
  }, [favorites.join(","), mediaCache, savedFailures, favoritesQuery, favoritesSort]);
  const historyVisible = useMemo(() => {
    const needle = historyQuery.trim().toLowerCase();
    const rows = historyEntries.filter((entry) => {
      if (historyFilter === "watched" && !entry.completed) return false;
      if (historyFilter === "in-progress" && entry.completed) return false;
      if (!needle) return true;
      const media = mediaCache[entry.id];
      const titles = [media?.Name, "name" in entry && typeof entry.name === "string" ? entry.name : "", "series" in entry && typeof entry.series === "string" ? entry.series : ""];
      return titles.filter(Boolean).join(" ").toLowerCase().includes(needle);
    });
    return [...rows].sort((a, b) => Number(b.completed) - Number(a.completed));
  }, [historyEntries, historyFilter, historyQuery, mediaCache]);
  const historyCounts = useMemo(() => ({
    inProgress: historyEntries.filter((entry) => !entry.completed && entry.position > 0 && !isLiveChannelId(entry.id)).length,
    watched: historyEntries.filter((entry) => entry.completed && !isLiveChannelId(entry.id)).length,
  }), [historyEntries]);

  const authText = useCallback((key: string, fallback: string): string => {
    const value = t(interfaceLanguage, key);
    return value === key ? fallback : value;
  }, [interfaceLanguage]);
  async function requestPasswordRecovery() {
    if (!endpoint || recoveryBusy) return;
    const trimmed = email.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmed)) { setRecoveryMessage(authText("auth.emailInvalid", "Enter a valid email address.")); return; }
    setRecoveryBusy(true); setRecoveryMessage("");
    try {
      const account = isTauri() ? nativeAccount(endpoint, false).api : new Accounts(endpoint);
      const result = await account.requestPasswordRecovery(trimmed);
      if (!result.deliveryAvailable) {
        setRecoveryMessage(authText("auth.passwordRecoveryUnavailable", "Password recovery email is not configured on this server. Contact the administrator."));
      } else {
        setRecoveryStep("complete");
        setRecoveryMessage("If that email exists, a single-use recovery code was sent. It expires in 30 minutes.");
      }
    } catch (e) {
      setRecoveryMessage(e instanceof AccountError && e.status === 429 ? "Too many recovery requests. Try again shortly." : errorMessage(e));
    } finally { setRecoveryBusy(false); }
  }
  async function completePasswordRecovery() {
    if (!endpoint || recoveryBusy) return;
    const code = recoveryToken.trim();
    if (code.length !== 43) { setRecoveryMessage("Enter the 43-character recovery code from your email."); return; }
    if (recoveryPassword.length < 12) { setRecoveryMessage("Use a new password of at least 12 characters."); return; }
    setRecoveryBusy(true); setRecoveryMessage("");
    try {
      const account = isTauri() ? nativeAccount(endpoint, false).api : new Accounts(endpoint);
      await account.completePasswordRecovery(code, recoveryPassword);
      setRecoveryMode(false); setRecoveryStep("request"); setRecoveryToken(""); setRecoveryPassword("");
      setPassword(""); setConfirm(""); setAuthMode("login");
      setAuthInfo("Password updated. All existing sessions were signed out. Sign in with your new password.");
    } catch (e) {
      setRecoveryMessage(e instanceof AccountError && e.status === 401 ? "The recovery code is invalid or expired. Request a new code." : e instanceof AccountError && e.status === 429 ? "Too many attempts. Try again shortly." : errorMessage(e));
    } finally { setRecoveryBusy(false); }
  }
  async function signIn() {
    if (!endpoint) return;
    const trimmedEmail = email.trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmedEmail)) { setError(authText("auth.emailInvalid", "Enter a valid email address.")); return; }
    if (!password) { setError(authText("auth.passwordShort", "Password must be at least 12 characters.")); return; }
    if (authMode === "register") {
      if (!displayName.trim()) { setError(authText("auth.nameRequired", "Enter a display name.")); return; }
      if (displayName.trim().length > 80) { setError(authText("auth.nameRequired", "Enter a display name.")); return; }
      if (password.length < 12) { setError(authText("auth.passwordShort", "Password must be at least 12 characters.")); return; }
      if (password !== confirm) { setError(authText("auth.passwordMatch", "Passwords do not match.")); return; }
      if (!acceptTerms) { setError(authText("auth.termsRequired", "Accept the Terms of Service and Privacy Policy to create an account.")); return; }
    }
    setBusy(true); setError(""); setAuthInfo("");
    try {
      const account = isTauri() ? nativeAccount(endpoint, remember).api : new Accounts(endpoint);
      await account.signIn(authMode, trimmedEmail, password, authMode === "register" ? { name: displayName.trim(), acceptTerms } : undefined);
      const me = await account.me();
      const profiles = await account.profiles();
      setSession({ api: account, account: me.account, current: me.session, profiles });
      setPassword(""); setConfirm(""); setShowPassword(false);
      if (authMode === "register") {
        const created = profiles.find((item) => item.system_kind !== "kids") ?? profiles[0];
        setDisplayName(""); setAcceptTerms(false);
        if (created) {
          setOnboarding({ profile: created, avatar: created.avatar, genres: [], languages: [] });
          setStage("onboarding");
        } else {
          setStage("profiles");
        }
      } else {
        setStage("profiles");
      }
    } catch (e) {
      if (e instanceof AccountError && e.status === 409) setError(authText("auth.duplicate", "An account with this email already exists. Sign in instead."));
      else if (e instanceof AccountError && e.status === 400) setError(authText("auth.registrationFailed", "Check your details and try again."));
      else setError(errorMessage(e));
    }
    finally { setBusy(false); }
  }
  async function finishOnboarding(skip = false) {
    if (!session || !onboarding || busy) return;
    setBusy(true); setError("");
    let target = onboarding.profile;
    try {
      const profile = onboarding.profile;
      if (!skip) {
        if (onboarding.avatar && onboarding.avatar !== profile.avatar) {
          await session.api.edit(profile, profile.name, undefined, onboarding.avatar, profile.max_age);
        }
        if (onboarding.genres.length || onboarding.languages.length) {
          await session.api.push(profile.id, [{
            key: crypto.randomUUID(), base: 0, kind: "preferences", item: "home",
            preferences: { ...defaults, hidden: [], preferredGenres: onboarding.genres, preferredLanguages: onboarding.languages },
          }]);
        }
      }
      const profiles = await session.api.profiles();
      target = profiles.find((item) => item.id === profile.id) ?? profile;
      setSession((current) => current ? { ...current, profiles } : current);
      setOnboarding(null);
      setBusy(false);
      await enterProfile(target);
    } catch {
      setError(authText("onboarding.error", "Could not save your onboarding choices. You can update them later in Settings."));
      setBusy(false);
    }
  }
  async function continueGuest() {
    setPreparingProfile({ name: "Guest", avatar: avatars[0] });
    store?.stop(); viewStack.current = []; scrollMemory.current.clear(); previousView.current=undefined; lastScroll.current=0; setAppLoading(true); setGuestMode(true); setSession(undefined); setStore(null); setProfile(undefined); setPage("Home"); setStage("main");
    setDetailId(undefined); setPersonId(undefined); setCatalogueView(undefined); setAddonDetail(undefined); setAddonCatalogueView(undefined);
  }
  async function chooseProfile(p: Profile) {
    if (!session) return;
    if (p.locked) { setSelectedProfile(p); setPin(""); return; }
    await enterProfile(p);
  }
  async function enterProfile(p: Profile, pinOverride?: string) {
    if (!session || busy) return;
    const enteredPin = pinOverride ?? pin;
    setBusy(true); setError("");
    try {
      if (p.locked) await session.api.unlock(p.id, enteredPin);
      const next = new ProfileStore(session.api, session.account, p.id);
      store?.stop(); setStore(null); viewStack.current = []; scrollMemory.current.clear(); previousView.current=undefined; lastScroll.current=0;
      setPreparingProfile({ name: p.name, avatar: p.avatar });
        setAppLoading(true); setProfile(p); setGuestMode(false); setSelectedProfile(undefined); setPin(""); setParentalPassword("");
      setPage("Home"); setStage("main"); setDetailId(undefined); setPersonId(undefined);
      setCatalogueView(undefined); setAddonDetail(undefined); setAddonCatalogueView(undefined);
      await next.start();
      setStore(next);
    } catch (e) {
      setError(errorMessage(e)); if (p.locked) setPin("");
      setAppLoading(false); setPreparingProfile(null); setProfile(undefined); setStore(null); setStage("profiles");
    }
    finally { setBusy(false); }
  }
  async function createProfile() {
    if (!session || !newName.trim()) return;
    if (newPinEnabled && (!/^[0-9]{4}$/.test(newPin) || newPin !== newPinConfirm)) { setError(newPin.length !== 4 ? "Enter a four-digit PIN." : "PIN confirmation does not match."); return; }
    setBusy(true); setError("");
    try {
      await session.api.create(newName.trim(), newPinEnabled ? newPin : "", newAvatar);
      const profiles = await session.api.profiles();
      setSession({ ...session, profiles });
      setShowNewProfile(false); setNewName(""); setNewPin(""); setNewPinConfirm(""); setNewPinEnabled(false); setNewAvatar(avatarEntries[0]?.id ?? avatars[0]);
      setToast("Profile created. Select it to start watching.");
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }
  function beginEditProfile(p: Profile) {
    setEditingProfile(p); setEditName(p.name); setEditAvatar(p.avatar); setEditPin(""); setEditPinConfirm(""); setEditProtect(p.locked); setError("");
  }
  async function saveProfileEdit() {
    if (!session || !editingProfile || !editName.trim()) return;
    let pin: string | undefined;
    if (editingProfile.system_kind !== "kids") {
      if (!editProtect) pin = "";
      else if (editPin) {
        if (!/^[0-9]{4}$/.test(editPin) || editPin !== editPinConfirm) { setError(!/^[0-9]{4}$/.test(editPin) ? "Enter a four-digit PIN." : "PIN confirmation does not match."); return; }
        pin = editPin;
      } else if (!editingProfile.locked) { setError("Enter a four-digit PIN or turn off profile protection."); return; }
    }
    setBusy(true); setError("");
    try {
      await session.api.edit(editingProfile, editingProfile.system_kind === "kids" ? editingProfile.name : editName.trim(), pin, editAvatar, editingProfile.max_age);
      const profiles = await session.api.profiles();
      setSession({ ...session, profiles });
      setEditingProfile(undefined); setEditPin(""); setEditPinConfirm("");
      setToast("Profile updated.");
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }
  async function removeProfile() {
    if (!session || !removingProfile) return;
    setBusy(true); setError("");
    try {
      await session.api.remove(removingProfile.id);
      const profiles = await session.api.profiles();
      setSession({ ...session, profiles });
      setRemovingProfile(undefined);
      setToast("Profile removed.");
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }
  async function exitKids() {
    if (!session || !profile) return;
    setParentalBusy(true); setParentalError("");
    try {
      await session.api.parental(profile.id, parentalPassword);
      const profiles = await session.api.profiles();
      setSession({ ...session, profiles });
      store?.stop(); setStore(null); setProfile(undefined); setParentalOpen(false); setParentalPassword(""); setStage("profiles"); setPage("Home");
      setToast("Kids mode locked. Choose a profile to continue.");
    } catch (e) {
      setParentalError(e instanceof AccountError && e.status === 401 ? "Parent password is incorrect." : errorMessage(e));
    } finally { setParentalBusy(false); }
  }
  function passwordChanged() {
    store?.stop();
    setSession(undefined); setProfile(undefined); setStore(null); setSelectedProfile(undefined); setGuestMode(false); setAuthMode("login"); setDisplayName(""); setAcceptTerms(false); setAuthInfo(""); setOnboarding(null); setStage("auth"); setEmail(""); setPassword("");
  }
  const toggleFavorite = useCallback(async (id: string, known?: MediaRecord) => {
    if (known) setMediaCache((previous) => previous[id] ? previous : { ...previous, [id]: known });
    if (store) {
      const remove = store.view.favorites.includes(id);
      try { await store.run({ kind: "favorite", item: id, delete: remove }); refreshView(); setToast(remove ? "Removed from favorites." : "Added to favorites."); }
      catch (e) { setToast(errorMessage(e)); }
    } else {
      const has = (guest.favorites ?? []).includes(id);
      saveGuest({ ...guest, favorites: has ? (guest.favorites ?? []).filter((item) => item !== id) : [...(guest.favorites ?? []), id] });
      setToast(has ? "Removed from favorites." : "Added to favorites.");
    }
  }, [store, guest, saveGuest, refreshView]);
  async function saveCollection(collection: LocalCollection | null, deleteId?: string) {
    if (store) {
      try {
        await store.run(deleteId ? { kind: "collection", item: deleteId, delete: true } : { kind: "collection", item: collection!.id, collection: { name: collection!.name, items: collection!.items } });
        refreshView(); setToast(deleteId ? "Collection deleted." : "Collection saved.");
      } catch (e) { setToast(errorMessage(e)); }
    } else {
      const current = guest.collections ?? [];
      saveGuest({ ...guest, collections: deleteId ? current.filter((item) => item.id !== deleteId) : [...current.filter((item) => item.id !== collection!.id), collection!] });
      setToast(deleteId ? "Collection deleted." : "Collection saved.");
    }
  }
  async function clearHistory() {
    if (!window.confirm("Clear viewing history? This removes stored progress entries for this profile.")) return;
    if (store) {
      try {
        for (const entry of historyEntries) await store.run({ kind: "progress", item: entry.id, delete: true });
        refreshView(); setToast("Viewing history cleared.");
      } catch (e) { setToast(errorMessage(e)); }
    } else {
      saveGuest({ ...guest, progress: {} }); setToast("Viewing history cleared.");
    }
  }
  async function logout() {
    setBusy(true); setError("");
    try { await session?.api.logout().catch(() => undefined); } finally {
      store?.stop();
      setSession(undefined); setProfile(undefined); setStore(null); setSelectedProfile(undefined); setGuestMode(false); setAuthMode("login"); setDisplayName(""); setAcceptTerms(false); setAuthInfo(""); setOnboarding(null); setStage("auth"); setBusy(false);
    }
  }
  const toggleSaved = useCallback(async (id: string, known?: MediaRecord) => {
    if (known) setMediaCache((previous) => previous[id] ? previous : { ...previous, [id]: known });
    if (store) {
      const remove = store.view.saved.includes(id);
      try { await store.run({ kind: "watchlist", item: id, delete: remove }); refreshView(); setToast(remove ? "Removed from watchlist." : "Added to watchlist."); }
      catch (e) { setToast(errorMessage(e)); }
    } else {
      const has = guest.saved.includes(id);
      saveGuest({ ...guest, saved: has ? guest.saved.filter((x) => x !== id) : [...guest.saved, id] });
      setToast(has ? "Removed from watchlist." : "Added to watchlist.");
    }
  }, [store, guest, saveGuest, refreshView]);
  async function updatePrefs(next: Partial<typeof defaults>) {
    if (store) {
      const current = store.view.prefs;
      try { await store.run({ kind: "preferences", item: "home", preferences: { ...current, ...next, hidden: current.hidden ?? [] } }); refreshView(); setToast("Preferences saved."); }
      catch (e) { setToast(errorMessage(e)); }
    } else {
      localStorage.setItem("movirune:guest-prefs", JSON.stringify({ ...defaults, ...next }));
      setToast("Guest preferences saved on this device.");
    }
  }
  function handleProgress(id: string, entry: LocalProgress | null) {
    // Live TV maintains recent channel IDs separately. Its transient buffer
    // duration is not a seekable VOD position; never create resume records.
    // Explicit removal of a legacy record remains available.
    if (entry && isLiveChannelId(id)) return;
    if (store) {
      void store.run(entry ? { kind: "progress", item: id, position: entry.position, duration: entry.duration, completed: entry.completed } : { kind: "progress", item: id, delete: true }).then(refreshView).catch(() => undefined);
      return;
    }
    const progress = { ...guest.progress };
    if (entry) progress[id] = entry; else delete progress[id];
    saveGuest({ ...guest, progress });
  }
  useEffect(() => {
    if (stage !== "main" || detailId || personId || catalogueView || addonDetail || addonCatalogueView || page !== "Search" || !debounced || !discoveryApi || searchType === "people") {
      if (page !== "Search" || !debounced || searchType === "people") { setSearchResults([]); setSearchLoading(false); setSearchLoadingMore(false); setSearchError(""); setSearchHasMore(false); setSearchPage(1); setExpandedSearchSections(new Set()); }
      return;
    }
    const control = new AbortController();
    const generation = ++searchGeneration.current;
    setSearchResults([]); setSearchLoading(true); setSearchLoadingMore(false); setSearchError(""); setSearchHasMore(false); setSearchPage(1); setExpandedSearchSections(new Set());
    const kinds: Array<"movie" | "tv"> = searchType === "tv" ? ["tv"] : searchType === "movie" ? ["movie"] : ["movie", "tv"];
    const queries: Browse[] = kinds.map((kind) => ({ kind, feed: "search", query: debounced, page: 1, language: preferredLanguage }));
    const found = new Map<string, MediaRecord>();
    let pending = queries.length;
    let succeeded = 0;
    let firstError: unknown;
    let more = false;
    const publish = () => {
      if (control.signal.aborted || generation !== searchGeneration.current) return;
      setSearchResults(Array.from(found.values()));
      if (more) setSearchHasMore(true);
      if (!pending || found.size) setSearchLoading(false);
      if (!pending && !succeeded) { setSearchLoading(false); setSearchError(errorMessage(firstError)); }
    };
    for (const query of queries) void requestDiscovery(discoveryApi, profileId, query, control.signal).then(
      (value) => {
        if (control.signal.aborted || generation !== searchGeneration.current) return;
        succeeded++;
        if (value.More || (value.Items?.length ?? 0) >= 20) more = true;
        for (const item of value.Items ?? []) {
          if (!found.has(item.id) && (searchType !== "anime" || item.Anime)) found.set(item.id, item);
        }
        pending--; publish();
      },
      (error) => {
        if (control.signal.aborted || generation !== searchGeneration.current) return;
        firstError ??= error; pending--; publish();
      },
    );
    return () => { control.abort(); };
  }, [stage, detailId, personId, catalogueView, addonDetail, addonCatalogueView, debounced, searchType, page, discoveryApi, profileId, preferredLanguage, searchRetry]);
  useEffect(() => {
    if (stage !== "main" || detailId || personId || catalogueView || addonDetail || addonCatalogueView || page !== "Search" || !debounced || !discoveryApi || (searchType !== "all" && searchType !== "people")) {
      setSearchPeople([]);
      return;
    }
    const control = new AbortController();
    discoveryApi.publicPersonSearch(debounced, preferredLanguage, 1, control.signal).then(
      (people) => { if (!control.signal.aborted) setSearchPeople(Array.isArray(people) ? people : []); },
      () => { if (!control.signal.aborted) setSearchPeople([]); },
    );
    return () => control.abort();
  }, [stage, detailId, personId, catalogueView, addonDetail, addonCatalogueView, debounced, searchType, page, discoveryApi, preferredLanguage]);
  useEffect(() => {
    if (!debounced) setSearchBackdrop("");
  }, [debounced]);
  const loadMoreSearch = useCallback(async () => {
    if (!discoveryApi || !debounced || searchLoadingMore || !searchHasMore || searchType === "people" || searchPage >= 5) return;
    const generation = searchGeneration.current;
    setSearchLoadingMore(true);
    const kinds: Array<"movie" | "tv"> = searchType === "tv" ? ["tv"] : searchType === "movie" ? ["movie"] : ["movie", "tv"];
    const nextPage = searchPage + 1;
    try {
      const results = await Promise.all(kinds.map((kind) => requestDiscovery(discoveryApi, profileId, { kind, feed: "search", query: debounced, page: nextPage, language: preferredLanguage }, new AbortController().signal)));
      if (generation !== searchGeneration.current) return;
      const current = new Map(searchResults.map((item) => [item.id, item]));
      for (const result of results) {
        if (result.More || (result.Items?.length ?? 0) >= 20) setSearchHasMore(true);
        for (const item of result.Items ?? []) if (!current.has(item.id) && (searchType !== "anime" || item.Anime)) current.set(item.id, item);
      }
      setSearchResults(Array.from(current.values()));
      setSearchPage(nextPage);
    } catch { /* keep current results on load-more failure */ }
    finally { setSearchLoadingMore(false); }
  }, [discoveryApi, debounced, searchLoadingMore, searchHasMore, searchType, searchPage, profileId, preferredLanguage, searchResults]);
  const filteredSearchResults = useMemo(
    () => applyClientFilters(searchResults, searchFilters, saved, watchedParentIds),
    [searchResults, searchFilters, saved, watchedParentIds],
  );
  const groupedSearch = useMemo(() => {
    if (!debounced) { const empty: Array<GroupedSection<MediaRecord> | GroupedPeopleSection> = []; return { all: empty, visible: empty }; }
    const mediaGroups = groupSearchResults(filteredSearchResults, debounced);
    const sections: Array<GroupedSection<MediaRecord>> = mediaGroups.sections.filter((section): section is GroupedSection<MediaRecord> => section.id !== "people").map((section) => {
      if (searchFilters.sort === "recommended") return section;
      const items = [...section.items].sort((left, right) => {
        const a = left.item as unknown as MediaRecord;
        const b = right.item as unknown as MediaRecord;
        switch (searchFilters.sort) {
          case "popularity.desc": return (b.Popularity ?? 0) - (a.Popularity ?? 0);
          case "vote_average.desc": return (b.Rating ?? 0) - (a.Rating ?? 0);
          case "primary_release_date.desc": return (b.Date ?? "").localeCompare(a.Date ?? "");
          case "oldest": return (a.Date ?? "").localeCompare(b.Date ?? "");
          case "upcoming": return (a.Date ?? "").localeCompare(b.Date ?? "");
          default: return 0;
        }
      });
      return { ...section, items };
    });
    const peopleGroup = (searchType === "all" || searchType === "people") ? groupSearchPeople(searchPeople, debounced) : null;
    const all: Array<GroupedSection<MediaRecord> | GroupedPeopleSection> = [...sections];
    if (peopleGroup) all.push(peopleGroup);
    if (searchFilters.sort === "recommended") all.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    const visible = searchType === "all" ? all : filterSearchSections(all, searchType);
    return { all, visible };
  }, [debounced, filteredSearchResults, searchPeople, searchType, searchFilters.sort]);
  const strongestBackdrop = useMemo(() => {
    const strongest = groupedSearch.all[0];
    if (!strongest || strongest.id === "people") return "";
    const first = strongest.items[0]?.item;
    return first ? artwork(asMediaRecord(first).Backdrop, "backdrop") : "";
  }, [groupedSearch.all]);
  useEffect(() => {
    if (!debounced || !strongestBackdrop) return;
    setSearchBackdrop((current) => current === strongestBackdrop ? current : strongestBackdrop);
  }, [debounced, strongestBackdrop]);
  const mainPageVisible = !detailId && !personId && !catalogueView && !addonCatalogueView && !addonDetail;
  const legacyHomeNeeded = !profileId || homeUnavailable;
  useEffect(() => { setHomeUnavailable(false); }, [profileId, discoveryApi]);
  const trending = useDiscovery(discoveryApi, profileId, mainPageVisible && page === "Home" && discoveryApi && legacyHomeNeeded ? { kind: "movie", feed: "trending", page: 1, language: preferredLanguage } : undefined);
  useEffect(() => {
    // Authentication/sync is mandatory; metadata is not. Reveal the shell once
    // the authorized profile is available, and let visible shelves load in place.
    if (!profileReady || !appLoading || bootState !== "ready") return;
    const frame = requestAnimationFrame(() => { setAppLoading(false); setPreparingProfile(null); });
    return () => cancelAnimationFrame(frame);
  }, [profileReady, appLoading, bootState]);
  useEffect(() => {
    if (!profileReady || !api || !profileId || profile?.system_kind === "kids") { setAccountAddons((current) => current.length ? [] : current); return; }
    let active = true;
    api.community<CommunityEntry[]>(profileId, { action: "list" }).then(
      (list) => { if (active) setAccountAddons(Array.isArray(list) ? list : []); },
      () => { if (active) setAccountAddons([]); },
    );
    return () => { active = false; };
  }, [profileReady, api, profileId, profile?.system_kind, addonsTick]);
  const localAddons = useMemo<LocalAddon[]>(() => (
    profileId ? accountAddons.map((entry) => ({ origin: entry.origin, manifest: entry.manifest, enabled: entry.enabled })) : (guest.addons ?? [])
  ), [profileId, accountAddons, guest.addons]);
  const addonCatalogShelves = useMemo(() => {
    if (profile?.system_kind === "kids") return [];
    const shelves: Array<{ addon: LocalAddon; catalog: ManifestCatalog }> = [];
    for (const addon of localAddons) {
      if (!addon.enabled) continue;
      for (const catalog of addon.manifest.catalogs ?? []) {
        if ((catalog.type === "movie" || catalog.type === "series") && addonSupports(addon.manifest, "catalog", catalog.type)) shelves.push({ addon, catalog });
        if (shelves.length >= 10) break;
      }
      if (shelves.length >= 10) break;
    }
    return shelves;
  }, [localAddons, profile?.system_kind]);
  useEffect(() => {
    if (stage !== "main" || !mainPageVisible || page !== "Search" || !debounced || searchType === "people" || !localAddons.length || profile?.system_kind === "kids") { setAddonSearchResults([]); setAddonSearchLoading(false); return; }
    let active = true;
    setAddonSearchLoading(true);
    const targets: Array<{ addon: LocalAddon; catalog: ManifestCatalog; type: "movie" | "series" }> = [];
    for (const addon of localAddons) {
      if (!addon.enabled) continue;
      for (const type of (searchType === "movie" ? ["movie"] : searchType === "tv" ? ["series"] : ["movie", "series"]) as Array<"movie" | "series">) {
        const catalog = (addon.manifest.catalogs ?? []).find((entry) => entry.type === type && addonSupports(addon.manifest, "catalog", type) && (entry.extra ?? []).some((extra) => extra.name === "search"));
        if (catalog) targets.push({ addon, catalog, type });
      }
    }
    if (!targets.length) { setAddonSearchResults([]); setAddonSearchLoading(false); return; }
    Promise.all(targets.slice(0, 8).map((target) => fetchAddonCatalog(target.addon, target.type, target.catalog, { search: debounced }, session?.account).then(
      (result) => result.metas.map((meta) => ({ addon: target.addon, meta })),
      () => [] as Array<{ addon: LocalAddon; meta: AddonMeta }>,
    ))).then((parts) => {
      if (!active) return;
      const seen = new Set<string>();
      const merged: Array<{ addon: LocalAddon; meta: AddonMeta }> = [];
      for (const part of parts) for (const item of part) if (!seen.has(item.meta.id)) { seen.add(item.meta.id); merged.push(item); }
      setAddonSearchResults(merged.slice(0, 40)); setAddonSearchLoading(false);
    });
    return () => { active = false; };
  }, [stage, mainPageVisible, page, debounced, searchType, localAddons, session?.account, profile?.system_kind]);

  const viewStack = useRef<Array<{ page: Page; catalogueView?: { title: string; query: Browse }; addonCatalogueView?: { addon: LocalAddon; catalog: ManifestCatalog }; addonDetail?: { addon: LocalAddon; initial: AddonMeta }; detailId?: string; detailSummary?: MediaRecord; personId?: string; personInitial?: { name: string; profile?: string } }>>([]);
  const recScope = (session?.account ?? "guest") + ":" + (profileId ?? (guestMode ? "guest" : "anon"));
  const [recControls, setRecControls] = useState<RecommendationControls>(() => loadControls("guest:guest"));
  const [recScopeLoaded, setRecScopeLoaded] = useState("guest:guest");
  const [recShelves, setRecShelves] = useState<RecommendationShelves>({ shelves: [], signature: "" });
  const [recLoading, setRecLoading] = useState(false);
  const [recError, setRecError] = useState("");
  const recRefreshRef = useRef(0);
  const [recNonce, setRecNonce] = useState(0);
  useEffect(() => { setRecControls(loadControls(recScope)); setRecShelves({ shelves: [], signature: "" }); setRecScopeLoaded(recScope); }, [recScope]);
  const recHistory = useMemo(() => historyEntries.map((entry) => {
    const value = entry as { id: string; name?: string; position?: number; duration?: number; completed?: boolean };
    return { id: value.id, name: value.name ?? value.id, position: value.position ?? 0, duration: value.duration ?? 0, completed: Boolean(value.completed) };
  }), [historyEntries]);
  const recSignature = useMemo(() => historySignature(recHistory, recControls, saved, favorites), [recHistory, recControls, saved.join(","), favorites.join(",")]);
  useEffect(() => {
    if (recScopeLoaded !== recScope || !profileReady || !mainPageVisible || page !== "Home" || !legacyHomeNeeded) return;
    if (!discoveryApi || !recControls.enabled) { setRecShelves({ shelves: [], signature: recSignature }); setRecLoading(false); return; }
    let active = true;
    setRecLoading(true);
    setRecError("");
    const control = new AbortController();
    const run = async () => {
      try {
        const shelves = await getRecommendations({
          scope: recScope,
          api: discoveryApi,
          profile: profileId,
          history: recHistory,
          known: mediaCache,
          savedIds: saved,
          favoriteIds: favorites,
          controls: recControls,
          language: preferredLanguage,
          kids: Boolean(profile?.system_kind === "kids" || ((profile?.max_age ?? 21) > 0 && (profile?.max_age ?? 21) <= 12)),
          force: recRefreshRef.current > 0,
          signal: control.signal,
        });
        if (!active) return;
        recRefreshRef.current = 0;
        setRecShelves(shelves);
        const additions: MediaRecord[] = shelves.hero ? [shelves.hero] : [];
        for (const shelf of shelves.shelves) additions.push(...shelf.items);
        setMediaCache((previous) => {
          const missing = additions.filter(item => !previous[item.id]);
          if (!missing.length) return previous;
          const next = { ...previous };
          for (const item of missing) next[item.id] = item;
          return next;
        });
      } catch (e) {
        if (!active || control.signal.aborted) return;
        setRecError(errorMessage(e));
      } finally {
        if (active) setRecLoading(false);
      }
    };
    void run();
    return () => { active = false; control.abort(); };
  }, [profileReady, mainPageVisible, page, discoveryApi, recScope, recScopeLoaded, profileId, preferredLanguage, recSignature, recNonce, profile?.system_kind, profile?.max_age, saved.join(","), favorites.join(","), legacyHomeNeeded]);
  const markNotInterested = useCallback((id: string) => {
    const parent = canonicalMediaIdentity(id).parentId;
    const next = { ...recControls, hidden: recControls.hidden.includes(parent) ? recControls.hidden : [...recControls.hidden, parent].slice(-1000), reasons: { ...recControls.reasons, [parent]: "Hidden by you" } };
    setRecControls(next); saveControls(recScope, next); clearRecommendationCache(recScope);
    setRecShelves((current) => ({ ...current, shelves: current.shelves.map((shelf) => ({ ...shelf, items: shelf.items.filter((item) => canonicalMediaIdentity(item.id).parentId !== parent) })).filter((shelf) => shelf.items.length > 0), hero: current.hero && canonicalMediaIdentity(current.hero.id).parentId === parent ? undefined : current.hero }));
    setToast("This title will be hidden from recommendations.");
  }, [recControls, recScope]);
  function resetRecommendations() {
    const next = defaultControls();
    recRefreshRef.current = Date.now();
    setRecControls(next); saveControls(recScope, next); clearRecommendationCache(recScope); setRecShelves({ shelves: [], signature: "" }); setRecNonce((v) => v + 1); setToast(t(interfaceLanguage, "home.feedback.resetDone"));
    if (api && profileId) {
      void api.sendRecommendationFeedback(profileId, { reset: true }).then(() => invalidateHomeCaches(api, profileId), (failure) => setToast(errorMessage(failure)));
    }
  }
  const sendFeedback = useCallback(async (id: string, signal: "like" | "dislike" | "not_interested" | "hide") => {
    const identity = canonicalMediaIdentity(id);
    const parent = identity.provider === "tmdb" ? identity.parentId : id;
    if (api && profileId && identity.provider === "tmdb") {
      try {
        await api.sendRecommendationFeedback(profileId, { item: parent, signal });
        invalidateHomeCaches(api, profileId);
        setToast(t(interfaceLanguage, "home.feedback.saved"));
      } catch (failure) {
        setToast(errorMessage(failure));
        throw failure;
      }
      return;
    }
    const hidden = signal === "like" ? recControls.hidden : Array.from(new Set([...recControls.hidden, parent])).slice(-1000);
    const next = { ...recControls, hidden, reasons: { ...recControls.reasons, [parent]: signal } };
    setRecControls(next); saveControls(recScope, next); clearRecommendationCache(recScope);
    if (signal !== "like") {
      setRecShelves((current) => ({ ...current, shelves: current.shelves.map((shelf) => ({ ...shelf, items: shelf.items.filter((item) => canonicalMediaIdentity(item.id).parentId !== parent) })).filter((shelf) => shelf.items.length > 0), hero: current.hero && canonicalMediaIdentity(current.hero.id).parentId === parent ? undefined : current.hero }));
    }
    setToast(t(interfaceLanguage, "home.feedback.saved"));
  }, [api, profileId, recControls, recScope, interfaceLanguage]);
  function toggleRecommendations(enabled: boolean) {
    const next = { ...recControls, enabled };
    recRefreshRef.current = Date.now();
    setRecControls(next); saveControls(recScope, next); clearRecommendationCache(recScope); setRecShelves({ shelves: [], signature: "" }); setRecNonce((v) => v + 1); setToast(enabled ? "Personalized recommendations enabled." : "Personalized recommendations disabled.");
  }
  const currentView = useRef({ page, catalogueView, addonCatalogueView, addonDetail, detailId, detailSummary, personId, personInitial });
  currentView.current = { page, catalogueView, addonCatalogueView, addonDetail, detailId, detailSummary, personId, personInitial };
  const pushView = useCallback(() => { viewStack.current = [...viewStack.current.slice(-40), currentView.current]; }, []);
  const resetNestedViews = useCallback(() => {
    setCatalogueView(undefined); setAddonCatalogueView(undefined); setAddonDetail(undefined);
    setDetailId(undefined); setDetailSummary(undefined); setPersonId(undefined); setPersonInitial(undefined);
  }, []);
  const goBack = useCallback(() => {
    const previous = viewStack.current.pop();
    if (!previous) { setPage("Home"); resetNestedViews(); return; }
    setPage(previous.page); setCatalogueView(previous.catalogueView); setAddonCatalogueView(previous.addonCatalogueView); setAddonDetail(previous.addonDetail); setDetailId(previous.detailId); setDetailSummary(previous.detailSummary); setPersonId(previous.personId); setPersonInitial(previous.personInitial);
  }, [resetNestedViews]);
  const navigatePage = useCallback((item: Page) => {
    const view = currentView.current;
    if (item === view.page && !view.detailId && !view.personId && !view.catalogueView && !view.addonCatalogueView && !view.addonDetail) {
      if (item === "Search") {
        const main = document.getElementById("movirune-main");
        if (main) main.scrollTop = 0;
        searchRef.current?.focus({ preventScroll: true });
      }
      return;
    }
    searchFocusRequested.current = item === "Search";
    pushView(); setPage(item); resetNestedViews();
  }, [pushView, resetNestedViews]);
  useEffect(() => {
    if (!profileReady || profile?.system_kind === "kids" || playing || watchTarget) return;
    const shortcut = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || (!event.ctrlKey && !event.metaKey)) return;
      event.preventDefault();
      navigatePage("Search");
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [profileReady, profile?.system_kind, playing, watchTarget, navigatePage]);
  useEffect(() => {
    const onBack = (event: KeyboardEvent) => { if (event.altKey && event.key === "ArrowLeft" && stage === "main") { event.preventDefault(); if (watchTarget) setWatchTarget(undefined); else goBack(); } };
    window.addEventListener("keydown", onBack);
    return () => window.removeEventListener("keydown", onBack);
  }, [stage, watchTarget, goBack]);
  const openCatalogue = useCallback((title: string, query: Browse) => { pushView(); setCatalogueView({ title, query: { ...query, page: 1 } }); setAddonCatalogueView(undefined); setAddonDetail(undefined); setDetailId(undefined); setDetailSummary(undefined); setPersonId(undefined); setPersonInitial(undefined); }, [pushView]);
  const openAddonCatalogue = useCallback((addon: LocalAddon, catalog: ManifestCatalog) => { pushView(); setAddonCatalogueView({ addon, catalog }); setAddonDetail(undefined); setDetailId(undefined); setDetailSummary(undefined); setPersonId(undefined); setPersonInitial(undefined); setCatalogueView(undefined); }, [pushView]);
  const openAddonMeta = useCallback((addon: LocalAddon, meta: AddonMeta) => { pushView(); setAddonDetail({ addon, initial: meta }); setDetailId(undefined); setDetailSummary(undefined); setPersonId(undefined); setPersonInitial(undefined); setCatalogueView(undefined); }, [pushView]);
  const openDetails = useCallback((media: MediaRecord) => { pushView(); setAddonDetail(undefined); setAddonCatalogueView(undefined); setDetailSummary(media); setDetailId(media.id); setPersonId(undefined); }, [pushView]);
  const openById = useCallback((id: string) => { pushView(); setAddonDetail(undefined); setAddonCatalogueView(undefined); setDetailSummary(undefined); setDetailId(id); setPersonId(undefined); }, [pushView]);
  const featured = trending.data?.Items?.[0];
  const kidsMode = profile?.system_kind === "kids";
  const desktopConnect = useDesktopConnect({ api, sessionId: session?.current, profileId, profileRestricted: kidsMode, bridge: connectBridge });
  const navItems: Page[] = kidsMode ? ["Home", "Discover", "Movies", "Series", "Anime"] : ["Home", "Discover", "Search", "Movies", "Series", "Anime", "Calendar", "Live TV", "My Library", "Add-ons"];
  const pageLabel = (item: Page) => item === "Calendar" ? t(interfaceLanguage, "calendar.title") : item === "Notifications" ? t(interfaceLanguage, "notifications.title") : item;
  const episodeIndex = watchTarget?.episodes && watchTarget.episode
    ? watchTarget.episodes.findIndex((item) => item.season === watchTarget.episode?.season && item.number === watchTarget.episode?.number)
    : -1;
  const nextEpisodeCandidate = episodeIndex >= 0 ? (watchTarget?.episodes ?? []).slice(episodeIndex + 1).find((item) => {
    if (!item.date) return true;
    const ts = Date.parse(item.date);
    return !Number.isFinite(ts) || ts <= Date.now();
  }) : undefined;
  const hasNextEpisode = Boolean(nextEpisodeCandidate);
  const hasPreviousEpisode = episodeIndex > 0;
    function targetForEpisode(seasonNumber: number, number: number): WatchTarget | undefined {
    const target = watchTarget;
    const episode = target?.episodes?.find((item) => item.season === seasonNumber && item.number === number);
    if (!target || !episode) return undefined;
    if (target.sourceKind === "addon" && !episode.id) return undefined;
    const key = target.sourceKind === "addon" && target.addon && episode.id
      ? addonSourceId(target.addon.manifest.id, target.mediaType, episode.id)
      : target.mediaId + ":s" + episode.season + ":e" + episode.number;
    return { ...target, key, episode, ...(target.sourceKind === "addon" && episode.id ? { sourceBaseId: episode.id } : {}) };
  }
  function resumeContinue(entryId: string, media: MediaRecord, episode?: Chapter, list?: Chapter[]) {
    const identity = canonicalMediaIdentity(entryId);
    if (identity.provider !== "tmdb") { openById(identity.parentId); return; }
    const episodesForTarget: WatchEpisode[] = (list ?? (episode ? [episode] : [])).map((item) => ({
      season: item.Season, number: item.Number, title: item.Name || "Episode " + item.Number,
      id: item.ID !== undefined ? String(item.ID) : undefined, overview: item.Overview || undefined,
      still: artwork(item.Still, "still") || undefined, runtime: item.Runtime > 0 ? item.Runtime : undefined,
      date: item.Date || undefined, rating: item.Rating ?? null,
    }));
    const selected: WatchEpisode | undefined = episode ? {
      season: episode.Season, number: episode.Number, title: episode.Name || "Episode " + episode.Number,
      id: episode.ID !== undefined ? String(episode.ID) : undefined, overview: episode.Overview || undefined,
      still: artwork(episode.Still, "still") || undefined, runtime: episode.Runtime > 0 ? episode.Runtime : undefined,
      date: episode.Date || undefined, rating: episode.Rating ?? null,
    } : undefined;
    setWatchTarget({
      key: entryId, sourceKind: "tmdb", mediaId: identity.parentId, mediaType: identity.kind === "tv" ? "series" : "movie",
      title: media.Name, overview: media.Overview, logo: artwork(media.Logo, "logo") || undefined,
      backdrop: artwork(media.Backdrop, "backdrop") || undefined, originalLanguage: media.Language || undefined,
      anime: Boolean(media.Anime), imdbId: media.IMDB || undefined, episode: selected,
      ...(episodesForTarget.length ? { episodes: episodesForTarget } : {}), ...(selected ? { season: selected.season } : {}),
    });
  }
  function playMedia(media: MediaRecord) {
    const identity = canonicalMediaIdentity(media.id);
    if (profile?.system_kind === "kids" || ((profile?.max_age ?? 21) > 0 && (profile?.max_age ?? 21) <= 12)) { openDetails(media); return; }
    if (identity.provider !== "tmdb" || identity.kind === "tv") { openDetails(media); return; }
    if (media.Date && media.Date > new Date().toISOString().slice(0, 10)) { openDetails(media); return; }
    resumeContinue(media.id, media);
  }
  function moveEpisode(delta: number) {
    const target = watchTarget;
    if (!target) return;
    if (delta > 0) {
      if (!nextEpisodeCandidate) return;
      const next = targetForEpisode(nextEpisodeCandidate.season, nextEpisodeCandidate.number);
      if (!next) return;
      setWatchTarget(next);
      setPlaying(undefined);
      return;
    }
    const episode = target?.episodes?.[episodeIndex + delta];
    if (!episode) return;
    const next = targetForEpisode(episode.season, episode.number);
    if (!next) return;
    setWatchTarget(next);
    setPlaying(undefined);
  }

  if (bootState !== "ready") {
    if (bootState === "recoverable") return (
      <div className="mv-startup" role="status" aria-live="polite">
        <p>{bootError}</p>
        <div className="mv-actions"><button type="button" className="mv-btn primary" onClick={() => setBootRetry((value) => value + 1)}>Retry</button><button type="button" className="mv-btn ghost" onClick={() => { setBootState("ready"); setStage("auth"); }}>Continue to sign in</button></div>
      </div>
    );
    return <LoadingScreen message={bootState === "restoring" ? "Restoring your session…" : "Starting Movirune…"} version={[buildInfo.version ? "Version " + buildInfo.version : "", buildInfo.revision ? "revision " + buildInfo.revision : ""].filter(Boolean).join(" · ") || undefined} />;
  }

  if (stage === "auth") return (
    <div className="mv-auth">
      <div className="mv-auth-art"><div className="mv-auth-glow" /><div className="mv-auth-copy"><Logo /><h1>Your cinema, everywhere.</h1><p>Discover films and series, keep your watchlist in sync and continue watching from any device.</p><p>Movirune is free and open source — create an account without a subscription or payment.</p></div></div>
      <main className="mv-auth-panel">
        <div className="mv-auth-card">
          <div className="mv-auth-head"><Logo compact /><h2>{authMode === "login" ? authText("auth.welcomeBack", "Welcome back") : authText("auth.createTitle", "Create your free account")}</h2><p>{authMode === "login" ? authText("auth.signInSubtitle", "Sign in to continue to your profiles.") : authText("auth.createSubtitle", "Movirune is free and open source. No subscription or payment is required.")}</p></div>
          <label className="mv-field mv-auth-language">Interface language<select value={interfaceLanguage} onChange={(e) => chooseInterfaceLanguage(e.currentTarget.value)}>{languages.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></label>
          {!endpoint ? <div className="mv-inline-error">No account service is configured for this build or launch. You can continue as a guest for local playback.{environment === "guest" ? " This launch is in guest-only mode." : ""}</div> : null}
          {endpoint && recoveryMode ? (
            <form onSubmit={(e) => { e.preventDefault(); if (recoveryStep === "request") void requestPasswordRecovery(); else void completePasswordRecovery(); }} className="mv-form" noValidate>
              <div className="mv-auth-head"><h2>Reset your password</h2><p>{recoveryStep === "request" ? "Request a single-use recovery code for your account email." : "Enter the code from your email and choose a new password."}</p></div>
              {recoveryStep === "request" ? (
                <label className="mv-field">Account email<input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" /></label>
              ) : (
                <>
                  <label className="mv-field">Recovery code<input type="text" autoComplete="one-time-code" required minLength={43} maxLength={43} value={recoveryToken} onChange={(e) => setRecoveryToken(e.target.value.replace(/\s+/g, ""))} placeholder="43-character code from email" /></label>
                  <label className="mv-field">New password<input type="password" autoComplete="new-password" required minLength={12} value={recoveryPassword} onChange={(e) => setRecoveryPassword(e.target.value)} placeholder="At least 12 characters" /></label>
                  <p className="mv-password-note">Resetting your password signs out every device session. Saved profiles and library stay with your account.</p>
                </>
              )}
              {recoveryMessage && <p className="mv-auth-info" role="status">{recoveryMessage}</p>}
              <button className="mv-btn primary wide" disabled={recoveryBusy || !endpoint}>{recoveryBusy ? authText("auth.pleaseWait", "Please wait…") : recoveryStep === "request" ? "Send recovery code" : "Update password"}</button>
              <div className="mv-auth-links">
                {recoveryStep === "complete" && <button type="button" className="mv-link" onClick={() => { setRecoveryStep("request"); setRecoveryMessage(""); }}>Send a new code</button>}
                <button type="button" className="mv-link" onClick={() => { setRecoveryMode(false); setRecoveryMessage(""); setRecoveryStep("request"); setRecoveryToken(""); setRecoveryPassword(""); }}>Back to sign in</button>
              </div>
            </form>
          ) : endpoint && (
            <form onSubmit={(e) => { e.preventDefault(); void signIn(); }} className="mv-form" noValidate>
              {authMode === "register" && <label className="mv-field">{authText("auth.displayName", "Display name")}<input type="text" autoComplete="name" required maxLength={80} value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder={authText("auth.displayNamePlaceholder", "How your first profile appears")} /></label>}
              <label className="mv-field">{authText("auth.email", "Email")}<input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" /></label>
              <label className="mv-field">{authText("auth.password", "Password")}<div className="mv-password"><input type={showPassword ? "text" : "password"} aria-label={authText("auth.password", "Password")} autoComplete={authMode === "login" ? "current-password" : "new-password"} minLength={12} required value={password} onChange={(e) => setPassword(e.target.value)} placeholder={authText("auth.passwordPlaceholder", "At least 12 characters")} /><button type="button" className="mv-link" aria-label={showPassword ? authText("auth.hidePassword", "Hide") : authText("auth.showPassword", "Show")} onClick={() => setShowPassword(!showPassword)}>{showPassword ? authText("auth.hidePassword", "Hide") : authText("auth.showPassword", "Show")}</button></div></label>
              {authMode === "register" && <p className="mv-password-note">{authText("auth.passwordRequirements", "Use 12–256 characters. A password manager passphrase is ideal.")}</p>}
              {authMode === "register" && <label className="mv-field">{authText("auth.confirmPassword", "Confirm password")}<input type={showPassword ? "text" : "password"} aria-label={authText("auth.confirmPassword", "Confirm password")} autoComplete="new-password" minLength={12} required value={confirm} onChange={(e) => setConfirm(e.target.value)} /></label>}
              {authMode === "register" && (
                <label className="mv-auth-terms">
                  <input type="checkbox" required checked={acceptTerms} onChange={(e) => setAcceptTerms(e.currentTarget.checked)} />
                  <span>{authText("auth.acceptTermsPrefix", "I accept the")} <a href="https://movirune.sidalikharef.cc/terms" target="_blank" rel="noreferrer">{authText("auth.termsOfService", "Terms of Service")}</a> {authText("auth.termsAnd", "and")} <a href="https://movirune.sidalikharef.cc/privacy" target="_blank" rel="noreferrer">{authText("auth.privacyPolicy", "Privacy Policy")}</a>.</span>
                </label>
              )}
              {isTauri() && <label className="mv-switch-row"><span>{authText("auth.remember", "Remember this session with secure system storage")}</span><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.currentTarget.checked)} /></label>}
              {error && <div className="mv-inline-error" role="alert">{error}</div>}
              <button className="mv-btn primary wide" disabled={busy || !endpoint}>{busy ? authText("auth.pleaseWait", "Please wait…") : authMode === "login" ? authText("auth.signIn", "Sign in") : authText("auth.createAccount", "Create free account")}</button>
              {isTauri() && authMode === "login" && endpoint && <button type="button" className="mv-btn wide" disabled={busy} onClick={() => void (async () => { setBusy(true); setError(""); try { const client = nativeAccount(endpoint, true); await client.restore(); const me = await client.api.me(); setSession({ api: client.api, account: me.account, current: me.session, profiles: await client.api.profiles() }); setStage("profiles"); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); } })()}>{authText("auth.restoreSaved", "Restore saved session")}</button>}
              <div className="mv-auth-links">
                <button type="button" className="mv-link" onClick={() => { setAuthMode(authMode === "login" ? "register" : "login"); setError(""); setAuthInfo(""); setShowPassword(false); }}>{authMode === "login" ? authText("auth.createAccountLink", "Create a free account") : authText("auth.alreadyHaveAccount", "Already have an account? Sign in")}</button>
                {authMode === "login" && <button type="button" className="mv-link" onClick={() => { setRecoveryMode(true); setRecoveryStep("request"); setRecoveryMessage(""); setRecoveryToken(""); setRecoveryPassword(""); setError(""); setAuthInfo(""); }}>{authText("auth.forgotPassword", "Forgot password?")}</button>}
              </div>
              {authInfo && <p className="mv-auth-info" role="status">{authInfo}</p>}
              {authMode === "register" && <p className="mv-auth-note">{authText("auth.emailVerificationUnavailable", "Email verification is not configured on this alpha service yet; your account is created and usable immediately.")}</p>}
            </form>
          )}
          <div className="mv-divider"><span>{authText("auth.or", "or")}</span></div>
          <button className="mv-btn wide" onClick={() => void continueGuest()}><Icon name="Play" /> {authText("auth.continueGuest", "Continue as guest")}</button>
          <p className="mv-auth-note">{authText("auth.guestNote", "Guest mode keeps watch history local on this device. Sign in to sync profiles and watchlists.")} {endpoint ? "Account service: " + endpoint : ""}</p>
        </div>
      </main>
    </div>
  );

  if (stage === "onboarding" && onboarding) {
    const label = (key: string, fallback: string) => authText(key, fallback);
    return (
      <div className="mv-onboarding">
        <header className="mv-profiles-head"><Logo /><div><span className="mv-muted">{onboarding.profile.name}</span></div></header>
        <main className="mv-onboarding-main">
          <span className="mv-eyebrow">{label("onboarding.eyebrow", "Your cinema is ready")}</span>
          <h1>{label("onboarding.title", "Welcome, {name}").replace("{name}", () => onboarding.profile.name)}</h1>
          <p>{label("onboarding.subtitle", "Choose an avatar and optional taste preferences for your first profile.")}</p>
          {error && <div className="mv-inline-error" role="alert">{error}</div>}
          <section className="mv-onboarding-section">
            <h2>{label("onboarding.avatar", "Choose an avatar")}</h2>
            <div className="mv-onboarding-avatar-grid" role="group" aria-label={label("onboarding.avatar", "Choose an avatar")}>
              {avatarEntries.map((entry) => (
                <button key={entry.id} type="button" className={"mv-onboarding-avatar" + (onboarding.avatar === entry.id ? " active" : "")} aria-pressed={onboarding.avatar === entry.id} aria-label={avatarLabel(entry.id)} onClick={() => setOnboarding((current) => current ? { ...current, avatar: entry.id } : current)}>
                  <img loading="lazy" decoding="async" src={entry.url} alt="" /><span>{avatarLabel(entry.id)}</span>
                </button>
              ))}
            </div>
          </section>
          <section className="mv-onboarding-section">
            <h2>{label("onboarding.genres", "Favorite genres (optional)")}</h2>
            <div className="mv-chip-row" role="group" aria-label={label("onboarding.genres", "Favorite genres (optional)")}>
              {genreOptions.map((genre) => {
                const active = onboarding.genres.includes(genre.label);
                return <button key={genre.id} type="button" className={"mv-chip" + (active ? " active" : "")} aria-pressed={active} onClick={() => setOnboarding((current) => current ? { ...current, genres: active ? current.genres.filter((value) => value !== genre.label) : [...current.genres, genre.label] } : current)}>{t(interfaceLanguage, genre.labelKey) === genre.labelKey ? genre.label : t(interfaceLanguage, genre.labelKey)}</button>;
              })}
            </div>
          </section>
          <section className="mv-onboarding-section">
            <h2>{label("onboarding.languages", "Preferred languages (optional)")}</h2>
            <div className="mv-chip-row" role="group" aria-label={label("onboarding.languages", "Preferred languages (optional)")}>
              {languageOptions.map((option) => {
                const active = onboarding.languages.includes(option.code);
                return <button key={option.code} type="button" className={"mv-chip" + (active ? " active" : "")} aria-pressed={active} onClick={() => setOnboarding((current) => current ? { ...current, languages: active ? current.languages.filter((value) => value !== option.code) : [...current.languages, option.code] } : current)}>{t(interfaceLanguage, option.labelKey) === option.labelKey ? option.label : t(interfaceLanguage, option.labelKey)}</button>;
              })}
            </div>
          </section>
          <div className="mv-actions mv-onboarding-actions">
            <button type="button" className="mv-btn primary" disabled={busy} onClick={() => void finishOnboarding(false)}>{busy ? label("onboarding.saving", "Preparing your Home…") : label("onboarding.finish", "Open my Home")}</button>
            <button type="button" className="mv-btn ghost" disabled={busy} onClick={() => void finishOnboarding(true)}>{label("onboarding.skip", "Skip for now")}</button>
          </div>
        </main>
      </div>
    );
  }

  if (stage === "profiles" && selectedProfile) return (
    <div className="mv-unlock-screen">
      <main className="mv-unlock-card" aria-label={"Unlock " + selectedProfile.name}>
        <ProfileAvatar id={selectedProfile.avatar} name={selectedProfile.name} className="mv-profile-avatar-large" />
        <h1>{selectedProfile.name}</h1>
        <p>Enter your PIN</p>
        <form className="mv-form" onSubmit={(e) => { e.preventDefault(); if (/^[0-9]{4}$/.test(pin)) void enterProfile(selectedProfile, pin); else setError("Enter the four-digit PIN."); }}>
          <PinInput value={pin} onChange={(value) => { setPin(value); setError(""); }} label="Profile PIN" autoFocus onComplete={(value) => { if (!busy) void enterProfile(selectedProfile, value); }} />
          {error && <div className="mv-inline-error" role="alert">{error}</div>}
          <button className="mv-btn primary wide" disabled={busy || pin.length !== 4}>{busy ? "Unlocking…" : "Unlock"}</button>
        </form>
        <button type="button" className="mv-btn ghost wide" onClick={() => { setSelectedProfile(undefined); setPin(""); setError(""); }}>Back to profiles</button>
      </main>
    </div>
  );

  if (stage === "profiles") return (
    <div className="mv-profiles">
      <header className="mv-profiles-head"><Logo /><div><button className="mv-btn" onClick={() => void logout()}>Sign out</button></div></header>
      <main className="mv-profiles-main">
        <span className="mv-eyebrow">Movirune</span><h1>Who's watching?</h1><p>Choose a profile to continue. Protected profiles ask for a PIN.</p>
        {error && <div className="mv-inline-error" role="alert">{error}</div>}
        <div className="mv-profile-grid">
          {session?.profiles.map((p) => {
            const kids = p.system_kind === "kids";
            return (
              <div className="mv-profile-card-wrap" key={p.id}>
                <button className="mv-profile-card" onClick={() => void chooseProfile(p)} aria-label={(kids ? "Kids profile " : "Profile ") + p.name}>
                  <ProfileAvatar id={p.avatar} name={p.name} />
                  {p.locked && <span className="mv-lock"><Icon name="Lock" size={16} /></span>}
                  <b>{p.name}</b><small>{kids ? "Kids profile" : p.locked ? "PIN protected" : p.max_age < 18 ? "Restricted profile" : "Profile"}</small>
                </button>
                {manageProfiles && <div className="mv-profile-card-actions">
                  <button type="button" className="mv-btn compact" aria-label={(kids ? "Change avatar for " : "Edit ") + p.name} onClick={() => beginEditProfile(p)}>{kids ? "Avatar" : "Edit"}</button>
                  {!kids && <button type="button" className="mv-btn compact" aria-label={"Delete " + p.name} onClick={() => { setError(""); setRemovingProfile(p); }}><Icon name="Trash" size={16} /></button>}
                </div>}
              </div>
            );
          })}
          <button className="mv-profile-card add" onClick={() => { setShowNewProfile(true); setError(""); }}><span className="mv-profile-avatar add"><Icon name="Plus" size={30} /></span><b>Add profile</b><small>Create a new space</small></button>
        </div>
        <div className="mv-actions center"><button className="mv-btn" onClick={() => setManageProfiles((v) => !v)}>{manageProfiles ? "Done managing" : "Manage profiles"}</button><button className="mv-btn" onClick={() => void continueGuest()}>Continue as guest</button><button className="mv-btn" onClick={() => setStage("auth")}>Use another account</button></div>
        {showNewProfile && (
          <Modal title="Create a profile" onClose={() => { setShowNewProfile(false); setError(""); }} footer={
            <>
              <div className="mv-dialog-footer-left" />
              <div className="mv-dialog-footer-right"><button type="button" className="mv-btn ghost" onClick={() => { setShowNewProfile(false); setError(""); }}>Cancel</button><button type="submit" form="create-profile-form" className="mv-btn primary" disabled={busy || !newName.trim()}>{busy ? <><span className="mv-spinner" aria-hidden="true" />Creating…</> : "Create profile"}</button></div>
            </>
          }>
            <form id="create-profile-form" className="mv-form" onSubmit={(e) => { e.preventDefault(); void createProfile(); }}>
              <div className="mv-profile-editor-preview"><ProfileAvatar id={newAvatar} name={newName || "New profile"} className="mv-profile-avatar-large" /><div><b>{newName || "New profile"}</b><button type="button" className="mv-btn compact" onClick={() => setAvatarGalleryTarget("new")}>Change avatar</button></div></div>
              <label className="mv-field">Display name<input autoFocus required maxLength={60} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Profile name" /></label>
              <label className="mv-switch-row"><span>Profile protection with a four-digit PIN</span><input type="checkbox" checked={newPinEnabled} onChange={(e) => { setNewPinEnabled(e.currentTarget.checked); if (!e.currentTarget.checked) { setNewPin(""); setNewPinConfirm(""); } }} /></label>
              {newPinEnabled && <><PinInput value={newPin} onChange={setNewPin} label="New PIN" confirm /><PinInput value={newPinConfirm} onChange={setNewPinConfirm} label="Confirm PIN" confirm /></>}
              {error && <div className="mv-inline-error" role="alert">{error}</div>}
            </form>
          </Modal>
        )}
        {editingProfile && (
          <Modal title={editingProfile.system_kind === "kids" ? "Kids profile avatar" : "Edit profile"} onClose={() => { setEditingProfile(undefined); setError(""); }} footer={
            <>
              <div className="mv-dialog-footer-left">{editingProfile.system_kind !== "kids" && <button type="button" className="mv-btn danger" onClick={() => { const target = editingProfile; setEditingProfile(undefined); setRemovingProfile(target); }}>Delete profile</button>}</div>
              <div className="mv-dialog-footer-right"><button type="button" className="mv-btn ghost" onClick={() => { setEditingProfile(undefined); setError(""); }}>Cancel</button><button type="submit" form="edit-profile-form" className="mv-btn primary" disabled={busy || (editingProfile.system_kind !== "kids" && !editName.trim())}>{busy ? <><span className="mv-spinner" aria-hidden="true" />Saving…</> : "Save changes"}</button></div>
            </>
          }>
            <form id="edit-profile-form" className="mv-form" onSubmit={(e) => { e.preventDefault(); void saveProfileEdit(); }}>
              {editingProfile.system_kind === "kids" ? (
                <>
                  <div className="mv-profile-editor-preview"><ProfileAvatar id={editAvatar} name={editingProfile.name} className="mv-profile-avatar-large" /><div><b>Kids</b><small>Permanent protected profile</small><button type="button" className="mv-btn compact" onClick={() => setAvatarGalleryTarget("edit")}>Change avatar</button></div></div>
                  <p className="mv-muted">Kids is a permanent system profile with mandatory maturity restrictions. Only its avatar can be changed.</p>
                </>
              ) : (
                <>
                  <div className="mv-profile-editor-preview"><ProfileAvatar id={editAvatar} name={editName} className="mv-profile-avatar-large" /><div><b>{editName || editingProfile.name}</b><button type="button" className="mv-btn compact" onClick={() => setAvatarGalleryTarget("edit")}>Change avatar</button></div></div>
                  <label className="mv-field">Display name<input autoFocus required maxLength={60} value={editName} onChange={(e) => setEditName(e.target.value)} /></label>
                  <label className="mv-switch-row"><span>Profile protection with a four-digit PIN</span><input type="checkbox" checked={editProtect} onChange={(e) => { setEditProtect(e.currentTarget.checked); if (e.currentTarget.checked && !editingProfile.locked) { setEditPin(""); setEditPinConfirm(""); } }} /></label>
                  {editProtect && (!editingProfile.locked || editPin.length > 0) && <><PinInput value={editPin} onChange={setEditPin} label={editingProfile.locked ? "New PIN (optional)" : "New PIN"} confirm /><PinInput value={editPinConfirm} onChange={setEditPinConfirm} label="Confirm PIN" confirm /></>}
                  {editingProfile.locked && editProtect && <p className="mv-muted">Leave PIN fields empty to keep the current PIN.</p>}
                </>
              )}
              {error && <div className="mv-inline-error" role="alert">{error}</div>}
            </form>
          </Modal>
        )}
        {avatarGalleryTarget && (
          <AvatarGallery selected={avatarGalleryTarget === "new" ? newAvatar : editAvatar} onClose={() => setAvatarGalleryTarget(undefined)} onSave={(id) => { if (avatarGalleryTarget === "new") setNewAvatar(id); else setEditAvatar(id); setAvatarGalleryTarget(undefined); }} />
        )}
        {removingProfile && (
          <Modal title={"Delete " + removingProfile.name + "?"} onClose={() => setRemovingProfile(undefined)} footer={
            <>
              <div className="mv-dialog-footer-left" />
              <div className="mv-dialog-footer-right"><button type="button" className="mv-btn ghost" onClick={() => setRemovingProfile(undefined)}>Cancel</button><button type="button" className="mv-btn danger" disabled={busy} onClick={() => void removeProfile()}>{busy ? <><span className="mv-spinner" aria-hidden="true" />Deleting…</> : "Delete profile"}</button></div>
            </>
          }>
            <div className="mv-form">
              <p>This permanently removes this profile, its watchlist and synced progress from this account. This cannot be undone.</p>
              {error && <div className="mv-inline-error" role="alert">{error}</div>}
            </div>
          </Modal>
        )}
      </main>
    </div>
  );

  if (!profileReady) return <LoadingScreen message="Preparing your library…" avatar={<ProfileAvatar id={preparingProfile?.avatar ?? profile?.avatar ?? avatars[0]} name={preparingProfile?.name ?? profile?.name ?? "Profile"} />} profileName={preparingProfile?.name ?? profile?.name} />;

  return (
    <div className={"mv-app " + (sidebarOpen ? "sidebar-expanded" : "sidebar-collapsed") + (watchTarget ? " watch-open" : "") + (playing ? " player-open" : "") + (graphicsCompat ? " is-graphics-compat" : "")}>
      {appLoading && (
        <LoadingScreen
          message="Preparing your library…"
          avatar={<ProfileAvatar id={preparingProfile?.avatar ?? profile?.avatar ?? avatars[0]} name={preparingProfile?.name ?? profile?.name ?? "Guest"} />}
          profileName={preparingProfile?.name ?? profile?.name}
        />
      )}
      <aside className={"mv-sidebar" + (sidebarOpen ? " expanded" : "")} aria-label="Primary navigation">
        <div className="mv-sidebar-top">
          <button type="button" className="mv-sidebar-brand" aria-label="Movirune home" onClick={() => navigatePage("Home")}><Logo compact={!sidebarOpen} /></button>
          <IconButton label={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"} title={sidebarOpen ? "Collapse sidebar" : "Expand sidebar"} className="mv-sidebar-toggle" expanded={sidebarOpen} onClick={toggleSidebar}><Icon name="Panel" size={18} /></IconButton>
        </div>
        <nav>
          {navItems.map((item) => <button key={item} aria-label={pageLabel(item)} aria-current={page === item && mainPageVisible ? "page" : undefined} title={sidebarOpen ? undefined : pageLabel(item)} className={page === item && !detailId && !personId ? "active" : ""} onClick={() => navigatePage(item)}><Icon name={item} /><span>{pageLabel(item)}</span></button>)}
        </nav>
        <div className="mv-sidebar-bottom">
          {!kidsMode && <button className="mv-sidebar-notifications" aria-label={t(interfaceLanguage, "notifications.title")} aria-current={page === "Notifications" && mainPageVisible ? "page" : undefined} title={sidebarOpen ? undefined : t(interfaceLanguage, "notifications.title")} onClick={() => navigatePage("Notifications")}><Icon name="Bell" /><span>{t(interfaceLanguage, "notifications.title")}</span>{notificationUnread > 0 && <span className="mv-nav-badge" aria-label={t(interfaceLanguage, "notifications.unread", { count: notificationUnread })}>{notificationUnread > 99 ? "99+" : notificationUnread}</span>}</button>}
          {!kidsMode && <button aria-label="Settings" aria-current={page === "Settings" && mainPageVisible ? "page" : undefined} title={sidebarOpen ? undefined : "Settings"} className={page === "Settings" && !detailId && !personId ? "active" : ""} onClick={() => { setSettingsStartSection("General"); navigatePage("Settings"); }}><Icon name="Settings" /><span>Settings</span></button>}
          {kidsMode ? (
            <button className="mv-avatar-menu" aria-label="Exit Kids mode" title={sidebarOpen ? undefined : "Exit Kids mode"} onClick={() => { setParentalOpen(true); setParentalPassword(""); setParentalError(""); }}><span className={"mv-avatar avatar-" + (profile?.avatar ?? avatars[0])}>{(profile?.name ?? "K").slice(0, 1).toUpperCase()}</span><span>Exit Kids</span></button>
          ) : profile ? (
            <button className="mv-avatar-menu" aria-label="Profile menu" title={sidebarOpen ? undefined : profile.name} onClick={() => { setStage("profiles"); setDetailId(undefined); setPersonId(undefined); }}><span className={"mv-avatar avatar-" + profile.avatar}>{profile.name.slice(0, 1).toUpperCase()}</span><span>{profile.name}</span></button>
          ) : (
            <button className="mv-avatar-menu" aria-label="Sign in or create account" title={sidebarOpen ? undefined : "Sign in"} onClick={() => { setStage("auth"); setGuestMode(false); setDetailId(undefined); setPersonId(undefined); }}><span className={"mv-avatar avatar-" + avatars[0]}>G</span><span>Sign in</span></button>
          )}
        </div>
      </aside>
      <ShelfViewContext.Provider value={mainViewKey}>
      <main className="mv-main" id="movirune-main">
        {toast && <div className="mv-toast" role="status">{toast}<IconButton label="Dismiss notification" title="Dismiss" className="mv-toast-close" onClick={() => setToast("")}><Icon name="Close" size={16} /></IconButton></div>}
        {kidsMode && !["Home", "Discover", "Movies", "Series", "Anime"].includes(page as string) ? (
          <div className="mv-page"><div className="mv-empty-compact"><div><h3>Not available in Kids mode</h3><p>Search, library administration, add-ons and settings are disabled for Kids profiles. Ask a parent to exit Kids mode.</p><button type="button" className="mv-btn" onClick={() => { setParentalOpen(true); setParentalPassword(""); setParentalError(""); }}>Exit Kids mode</button></div></div></div>
        ) : addonDetail ? (
          <AddonDetailsPage addon={addonDetail.addon} initial={addonDetail.initial} account={session?.account} history={store ? store.view.history : new Map(Object.entries(guest.progress).map(([key, value]) => [key, value]))} onWatch={setWatchTarget} onBack={goBack} />
        ) : addonCatalogueView ? (
          <AddonCataloguePage addon={addonCatalogueView.addon} catalog={addonCatalogueView.catalog} account={session?.account} onOpen={openAddonMeta} onBack={goBack} />
        ) : personId && discoveryApi ? (
          <PersonDetailsPage api={discoveryApi} profile={profileId} personId={personId} initial={personInitial} onBack={goBack} onOpenMedia={(id) => { pushView(); setPersonId(undefined); setPersonInitial(undefined); setDetailSummary(undefined); setDetailId(id); }} />
        ) : detailId && discoveryApi ? (
          <DetailsView key={detailId} api={discoveryApi} profile={profileId} id={detailId} initial={detailSummary && detailSummary.id === detailId ? detailSummary : undefined} history={store?.view.history ?? new Map()} saved={saved} favorites={favorites} onToggleSaved={toggleSaved} onToggleFavorite={toggleFavorite} onEpisodeProgress={(id, entry) => handleProgress(id, entry)} onWatch={setWatchTarget} onClose={goBack} language={preferredLanguage} locale={interfaceLanguage} onPerson={(id, name, profile) => { pushView(); setPersonInitial({ name: name ?? "Person", profile }); setPersonId(id); }} onOpenRelated={(id) => { pushView(); setDetailSummary(undefined); setDetailId(id); }} onPlayTrailer={(t, list, title) => setTrailerPlayback({ current: t, list, title })} />
        ) : catalogueView && discoveryApi ? (
          <CatalogueView key={mainViewKey} api={discoveryApi} profile={profileId} title={catalogueView.title} query={catalogueView.query} saved={saved} onOpen={openDetails} onToggleSaved={toggleSaved} onBack={goBack} />
        ) : page === "Calendar" ? (
          !discoveryApi || !profileId ? <AuthRequired title="Personal cinema calendar" description="Sign in and choose a profile to see release dates for your watchlist and followed series." onSignIn={() => setStage("auth")} /> : <CalendarPage api={discoveryApi} profile={profileId} language={preferredLanguage} locale={interfaceLanguage} onOpenMedia={(media) => openDetails(media)} />
        ) : page === "Notifications" ? (
          !discoveryApi || !profileId ? <AuthRequired title="Notifications" description="Sign in and choose a profile to see its notification inbox." onSignIn={() => setStage("auth")} /> : <NotificationsPage api={discoveryApi} profile={profileId} language={preferredLanguage} locale={interfaceLanguage} onOpenMediaId={(id) => openById(id)} onOpenDevices={() => { setSettingsStartSection("Devices"); navigatePage("Settings"); }} onUnreadChange={setNotificationUnread} />
        ) : page === "Home" ? (() => {
          const continueSection = <ContinueWatching store={store} guest={guest} api={discoveryApi} profile={profileId} mediaCache={mediaCache} language={preferredLanguage} saved={saved} onToggleSaved={toggleSaved} onCache={rememberMedia} onResume={resumeContinue} onViewDetails={(id) => openById(id)} onMarkWatched={(id, name, duration) => handleProgress(id, { name, position: duration, duration: Math.max(1, duration), completed: true })} onMarkUnwatched={(id, name, duration) => handleProgress(id, { name, position: 0, duration: Math.max(1, duration), completed: false })} onRemove={(id) => handleProgress(id, null)} />;
          const nightsBanner = profileId && discoveryApi ? (
            <section className="mv-nights-banner" aria-label={t(interfaceLanguage, "nights.title")}>
              <div className="mv-nights-emblem" aria-hidden="true"><Icon name="Nights" size={26} /><span /></div>
              <div className="mv-nights-banner-copy"><h2>{t(interfaceLanguage, "nights.title")}</h2><p>{t(interfaceLanguage, "nights.entry.description")}</p></div>
              <div className="mv-actions mv-nights-banner-actions">
                <button type="button" className="mv-btn primary" onClick={() => { setNightsMode("surprise"); setNightsOpen(true); }}><Icon name="Nights" size={17} /> {t(interfaceLanguage, "nights.surprise")}</button>
                <button type="button" className="mv-btn" onClick={() => { setNightsMode("tonight"); setNightsOpen(true); }}>{t(interfaceLanguage, "nights.find")}</button>
              </div>
            </section>
          ) : null;
          const legacyHome = (
            <>
              {!profileId && <div className="mv-inline-signin"><span>Browsing live metadata as a guest. Sign in to sync watchlists, profiles and progress across devices.</span><button className="mv-btn" onClick={() => { setStage("auth"); setGuestMode(false); }}>Sign in</button></div>}
              {(() => {
                const hero = (recControls.enabled ? recShelves.hero : undefined) ?? featured;
                return <Hero media={hero} saved={hero ? saved.includes(hero.id) : false} onDetails={() => hero && openDetails(hero)} onPlay={() => hero && playMedia(hero)} onWatchlist={() => hero && void toggleSaved(hero.id, hero)} />;
              })()}
              {trending.error && !recShelves.shelves.length && <div className="mv-inline-error">{trending.error}</div>}
              {nightsBanner}
              {continueSection}
              {recControls.enabled && recLoading && !recShelves.shelves.length && <section className="mv-row"><div className="mv-shelf-head standalone"><h2>{t(interfaceLanguage, "home.shelf.recommended")}</h2><p className="mv-muted mv-shelf-reason">Personalizing this profile…</p></div><SkeletonCards count={6} shelf /></section>}
              {recControls.enabled && recError && !recShelves.shelves.length && <div className="mv-inline-error">{recError}</div>}
              {recControls.enabled ? recShelves.shelves.map((shelf) => (
                <MediaRow key={shelf.key} title={shelf.title} items={shelf.items} reason={shelf.reason} onOpen={openDetails} onPlay={playMedia} saved={saved} onToggleSaved={toggleSaved} onNotInterested={markNotInterested} locale={interfaceLanguage} />
              )) : null}
              {(!recControls.enabled || (!recLoading && recShelves.shelves.length === 0)) && discoveryApi && <><MediaRow title={t(interfaceLanguage, "home.shelf.trendingToday")} query={{ kind: "movie", feed: "trending", page: 1, language: preferredLanguage }} api={discoveryApi} profile={profileId} onOpen={openDetails} onPlay={playMedia} onViewAll={openCatalogue} saved={saved} onToggleSaved={toggleSaved} locale={interfaceLanguage} />
              <MediaRow title={t(interfaceLanguage, "home.shelf.popularWeek")} query={{ kind: "movie", feed: "popular", page: 1, language: preferredLanguage }} api={discoveryApi} profile={profileId} onOpen={openDetails} onPlay={playMedia} onViewAll={openCatalogue} saved={saved} onToggleSaved={toggleSaved} locale={interfaceLanguage} />
              <MediaRow title={t(interfaceLanguage, "discover.sections.trendingSeries")} query={{ kind: "tv", feed: "trending", page: 1, language: preferredLanguage }} api={discoveryApi} profile={profileId} onOpen={openDetails} onPlay={playMedia} onViewAll={openCatalogue} saved={saved} onToggleSaved={toggleSaved} locale={interfaceLanguage} /></>}
              {addonCatalogShelves.map(({ addon, catalog }) => <AddonCatalogShelf key={addon.manifest.id + ":" + catalog.type + ":" + catalog.id} addon={addon} catalog={catalog} account={session?.account} onOpen={openAddonMeta} onViewAll={openAddonCatalogue} />)}
            </>
          );
          if (profileId && discoveryApi) {
            return <ProfileHome api={discoveryApi} profile={profileId} language={preferredLanguage} locale={interfaceLanguage} saved={saved} onOpen={openDetails} onPlay={playMedia} onToggleSaved={toggleSaved} onFeedback={sendFeedback} onResetFeedback={resetRecommendations} onSavePreferences={async (prefs) => { await updatePrefs(prefs); }} continueSection={continueSection} fallback={legacyHome} onUnavailable={() => setHomeUnavailable(true)} banner={nightsBanner} />;
          }
          return legacyHome;
        })() : page === "Discover" ? (
          !discoveryApi ? <AuthRequired title="Discover films and series" description="Connect to the Movirune service to browse live metadata." onSignIn={() => setStage("auth")} /> : <DiscoverView filters={discoverFilters} onFilters={changeDiscoverFilters} moodId={discoverMoodId} collectionId={discoverCollectionId} onMood={setDiscoverMood} onCollection={setDiscoverCollection} api={discoveryApi} profile={profileId} saved={saved} watchedIds={watchedParentIds} language={preferredLanguage} locale={interfaceLanguage} onOpen={openDetails} onToggleSaved={toggleSaved} onPlay={playMedia} onFeedback={sendFeedback} onResetFeedback={resetRecommendations} onOpenPerson={(id, name, avatar) => { pushView(); setPersonInitial({ name: name ?? "Person", profile: avatar }); setPersonId(id); }} onViewAll={openCatalogue} onNights={(mode) => { setNightsMode(mode); setNightsOpen(true); }} addonShelves={addonCatalogShelves.map(({ addon, catalog }) => <AddonCatalogShelf key={addon.manifest.id + ":" + catalog.type + ":" + catalog.id} addon={addon} catalog={catalog} account={session?.account} onOpen={openAddonMeta} onViewAll={openAddonCatalogue} />)} />
        ) : page === "Search" ? (
          <div className={"mv-search-page" + (search.trim() ? " has-query" : "") + (documentHidden ? " is-paused" : "")}>
            {!discoveryApi && <div className="mv-search-inner"><AuthRequired title="Search movies and series" description="Connect to the Movirune service to search live metadata." onSignIn={() => setStage("auth")} /></div>}
            {discoveryApi && debounced && searchBackdrop && <div className="mv-search-backdrop" aria-hidden="true"><img key={searchBackdrop} src={searchBackdrop} alt="" /><span /></div>}
            {discoveryApi && <div className="mv-search-inner">
              <SearchField value={search} onQuery={setSearch} inputRef={searchRef} placeholder={t(interfaceLanguage, "search.placeholder")} />
              {!debounced ? <div className="mv-search-empty mv-search-idle">
                <span className="mv-eyebrow">{t(interfaceLanguage, "search.title")}</span>
                <h2>{t(interfaceLanguage, "search.noQueryTitle")}</h2>
                <p>{t(interfaceLanguage, "search.noQueryHint")}</p>
                {localStorage.getItem("movirune:recent-searches") ? <div className="mv-search-recent"><span>{t(interfaceLanguage, "search.recent")}</span><div className="mv-chip-row">{JSON.parse(localStorage.getItem("movirune:recent-searches") || "[]").slice(0, 5).map((q: string) => <button key={q} className="mv-chip" onClick={() => setSearch(q)}>{q}</button>)}</div></div> : null}
              </div> : (
                <div className="mv-results">
                  <div className="mv-search-filterbar">
                    <FilterSegmented
                      label={t(interfaceLanguage, "search.title")}
                      value={searchType}
                      options={(["all", "movie", "tv", "anime", "people"] as const).map((type) => ({ value: type, label: type === "all" ? t(interfaceLanguage, "search.filter.all") : type === "movie" ? t(interfaceLanguage, "search.filter.movie") : type === "tv" ? t(interfaceLanguage, "search.filter.tv") : type === "anime" ? t(interfaceLanguage, "search.filter.anime") : t(interfaceLanguage, "search.filter.people") }))}
                      onChange={(type) => { setSearchType(type); setExpandedSearchSections(new Set()); }}
                      className="mv-search-format-tabs"
                    />
                    <SmartFilterBar filters={searchFilters} onChange={setSearchFilters} locale={interfaceLanguage} sorts={sortOptions} baseline={sharedDiscoverFilters} onReset={() => setSearchFilters(sharedDiscoverFilters)} sticky={false} compact className="mv-search-smart-filters" />
                  </div>
                  {searchError && !searchResults.length && !searchPeople.length && <div className="mv-inline-error" role="alert">{t(interfaceLanguage, "search.error")} <button type="button" className="mv-btn compact" onClick={() => setSearchRetry((value) => value + 1)}>{t(interfaceLanguage, "search.retry")}</button></div>}
                  {searchLoading && !searchResults.length && !searchPeople.length ? <SkeletonCards count={10} /> : null}
                  {groupedSearch.visible.length > 0 ? groupedSearch.visible.map((section) => {
                    const heading = t(interfaceLanguage, section.titleKey);
                    const expanded = expandedSearchSections.has(section.id);
                    const previewLimit = searchType === "all" ? (section.id === "people" ? 6 : 8) : 1000;
                    const shown = expanded ? section.items : section.items.slice(0, previewLimit);
                    const canSeeAll = section.items.length > shown.length || (searchHasMore && !expanded);
                    return (
                      <section className="mv-search-section" key={section.id} aria-label={heading}>
                        <div className="mv-section-head mv-search-section-head">
                          <div><h2>{heading}</h2><span className="mv-muted">{section.items.length}</span></div>
                          {canSeeAll && <button type="button" className="mv-view-all" onClick={() => {
                            setExpandedSearchSections((current) => new Set(current).add(section.id));
                            if (searchHasMore && !searchLoadingMore) void loadMoreSearch();
                          }}>{t(interfaceLanguage, "search.seeAll", { category: heading })}</button>}
                        </div>
                        {section.id === "people" ? (
                          <div className="mv-people-grid">
                            {(shown as Array<{ item: PersonSearchResult }>).map(({ item: person }) => (
                              <button type="button" className="mv-person" key={person.id} onClick={() => { pushView(); setPersonInitial({ name: person.name, profile: person.profile }); setPersonId(person.id); }}>
                                <span className="mv-person-art">{artwork(person.profile, "poster") ? <img className="mv-person-photo" loading="lazy" decoding="async" src={artwork(person.profile, "poster")} alt={person.name} /> : <span className="mv-person-placeholder" aria-hidden="true">{person.name.slice(0, 1)}</span>}</span>
                                <b>{person.name}</b><small>{person.department || "Person"}{person.knownFor?.length ? " · " + person.knownFor.slice(0, 2).join(", ") : ""}</small>
                              </button>
                            ))}
                          </div>
                        ) : (
                          <div className="mv-grid">
                            {(shown as unknown as Array<{ item: MediaRecord }>).map(({ item: media }) => (
                              <SearchPoster key={media.id} media={media} saved={saved.includes(media.id)} onToggleSaved={toggleSaved} onOpen={(selected) => {
                                const recent = JSON.parse(localStorage.getItem("movirune:recent-searches") || "[]").filter((value: string) => value !== debounced);
                                localStorage.setItem("movirune:recent-searches", JSON.stringify([debounced, ...recent].slice(0, 8)));
                                openDetails(selected);
                              }} />
                            ))}
                          </div>
                        )}
                      </section>
                    );
                  }) : null}
                  {!searchLoading && !searchError && groupedSearch.visible.length === 0 && <div className="mv-empty-state"><h3>{t(interfaceLanguage, "search.empty", { query: debounced })}</h3><p>{t(interfaceLanguage, "search.emptyHint")}</p></div>}
                  {searchLoadingMore && <div className="mv-inline-loading" role="status"><span className="mv-spinner" aria-hidden="true" /> {t(interfaceLanguage, "search.loading")}</div>}
                  {searchType !== "people" && (addonSearchLoading || addonSearchResults.length > 0) && <div className="mv-addon-search mv-search-section">
                    <div className="mv-section-head"><h3>From your add-ons</h3></div>
                    {addonSearchLoading ? <SkeletonCards count={4} /> : <div className="mv-grid">{addonSearchResults.map(({ addon, meta }) => <SearchPoster key={meta.id} media={addonMetaToMedia(meta)} onOpen={() => openAddonMeta(addon, meta)} />)}</div>}
                  </div>}
                </div>
              )}
            </div>}
          </div>
        ) : page === "Movies" ? (
          !discoveryApi ? <AuthRequired title="Browse movies" description="Connect to the Movirune service to browse live movie metadata." onSignIn={() => setStage("auth")} /> : <CatalogPage kind="movies" api={discoveryApi} profile={profileId} language={preferredLanguage} locale={interfaceLanguage} saved={saved} watchedIds={watchedParentIds} filters={currentCatalogFilters("movies")} onFilters={(filters) => changeCatalogFilters("movies", filters)} onOpen={openDetails} onPlay={playMedia} onToggleSaved={toggleSaved} onViewAll={openCatalogue} onFeedback={sendFeedback} onResetFeedback={resetRecommendations} />
        ) : page === "Series" ? (
          !discoveryApi ? <AuthRequired title="Browse series" description="Connect to the Movirune service to browse live series metadata." onSignIn={() => setStage("auth")} /> : <CatalogPage kind="series" api={discoveryApi} profile={profileId} language={preferredLanguage} locale={interfaceLanguage} saved={saved} watchedIds={watchedParentIds} filters={currentCatalogFilters("series")} onFilters={(filters) => changeCatalogFilters("series", filters)} onOpen={openDetails} onPlay={playMedia} onToggleSaved={toggleSaved} onViewAll={openCatalogue} onFeedback={sendFeedback} onResetFeedback={resetRecommendations} />
        ) : page === "Anime" ? (
          discoveryApi ? <CatalogPage kind="anime" api={discoveryApi} profile={profileId} language={preferredLanguage} locale={interfaceLanguage} saved={saved} watchedIds={watchedParentIds} filters={currentCatalogFilters("anime")} onFilters={(filters) => changeCatalogFilters("anime", filters)} onOpen={openDetails} onPlay={playMedia} onToggleSaved={toggleSaved} onViewAll={openCatalogue} onFeedback={sendFeedback} onResetFeedback={resetRecommendations} /> : <AuthRequired title="Explore anime" description="Connect to the Movirune service to browse live anime metadata." onSignIn={() => setStage("auth")} />
        ) : page === "My Library" ? (
          <div className="mv-page mv-library-page">
            <section className="mv-library-hero" aria-label="Library overview">
              <div className="mv-library-hero-copy">
                <span className="mv-eyebrow">My Library</span>
                <h1>Your library</h1>
                <p>Continue Watching, Watchlist and local media on this device.</p>
                <div className="mv-library-hero-actions">
                  <span className={"mv-library-sync" + (profileId ? " synced" : " local")}><Icon name={profileId ? "Check" : "Lock"} size={14} />{profileId ? "Synced to " + (profile?.name ?? "your profile") : "Local device library"}</span>
                  <button type="button" className="mv-btn compact" onClick={() => navigatePage("Movies")}>Discover something new</button>
                </div>
              </div>
              <div className="mv-library-stats">
                <button type="button" className="mv-library-stat" aria-label={"Open continue watching section, " + historyCounts.inProgress + " in progress"} onClick={() => setLibraryTab("continue")}><span className="mv-library-stat-icon"><Icon name="Play" size={17} /></span><strong>{historyCounts.inProgress}</strong><small>In progress</small></button>
                <button type="button" className="mv-library-stat" aria-label={"Open watchlist section, " + saved.length + " saved titles"} onClick={() => setLibraryTab("watchlist")}><span className="mv-library-stat-icon"><Icon name="Plus" size={17} /></span><strong>{saved.length}</strong><small>Saved titles</small></button>
                <button type="button" className="mv-library-stat" aria-label={"Open favorites section, " + favorites.length + " favorite titles"} onClick={() => setLibraryTab("favorites")}><span className="mv-library-stat-icon"><Icon name="Heart" size={17} /></span><strong>{favorites.length}</strong><small>Favorites</small></button>
                <button type="button" className="mv-library-stat" aria-label={"Open viewing history section, " + historyCounts.watched + " watched titles"} onClick={() => setLibraryTab("history")}><span className="mv-library-stat-icon"><Icon name="Check" size={17} /></span><strong>{historyCounts.watched}</strong><small>Finished</small></button>
              </div>
            </section>
            <div className="mv-tabs mv-library-tabs" role="tablist" aria-label="Library sections">
              {([["continue", "Continue Watching", "Play"], ["watchlist", "Watchlist", "Plus"], ["favorites", "Favorites", "Heart"], ["history", "History", "Clock"], ["collections", "Collections", "My Library"], ["statistics", "Statistics", "Bolt"], ["local", "Local Media", "Movies"]] as const).map(([key, label, icon]) => <button type="button" role="tab" aria-selected={libraryTab === key} key={key} className={libraryTab === key ? "active" : ""} onClick={() => setLibraryTab(key)}><Icon name={icon} size={16} /><span>{key === "watchlist" ? label + " (" + saved.length + ")" : key === "favorites" ? label + " (" + favorites.length + ")" : key === "collections" ? label + " (" + collections.length + ")" : label}</span></button>)}
            </div>
            {!profileId && <div className="mv-inline-signin"><span>Local media works without an account. Sign in to sync your watchlist and profiles.</span><button className="mv-btn" onClick={() => setStage("auth")}>Sign in</button></div>}
            {libraryTab === "continue" && <div role="tabpanel"><ContinueWatching showEmpty store={store} guest={guest} api={discoveryApi} profile={profileId} mediaCache={mediaCache} language={preferredLanguage} saved={saved} onToggleSaved={toggleSaved} onCache={rememberMedia} onResume={resumeContinue} onViewDetails={(id) => openById(id)} onMarkWatched={(id, name, duration) => handleProgress(id, { name, position: duration, duration: Math.max(1, duration), completed: true })} onMarkUnwatched={(id, name, duration) => handleProgress(id, { name, position: 0, duration: Math.max(1, duration), completed: false })} onRemove={(id) => handleProgress(id, null)} /></div>}
            {libraryTab === "watchlist" && <div role="tabpanel"><section className="mv-section">
              <div className="mv-section-head"><h2>Watchlist</h2></div>
              <div className="mv-watchlist-toolbar">
                <label className="mv-search-inline"><Icon name="Search" size={17} /><input type="search" value={watchlistQuery} placeholder="Search watchlist" aria-label="Search watchlist" onChange={(e) => setWatchlistQuery(e.currentTarget.value)} /></label>
                <FilterSegmented label="Format" value={watchlistType} options={[{ value: "all", label: "All" }, { value: "movie", label: "Movies" }, { value: "tv", label: "Series" }]} onChange={setWatchlistType} />
                <FilterMenu label="Sort" summary={watchlistSort === "recent" ? "Recently added" : watchlistSort === "title" ? "Title" : "Release year"} active={watchlistSort !== "recent"}>
                  {(close) => (
                    <div className="mv-filter-option-list" role="group" aria-label="Sort">
                      {([["recent", "Recently added"], ["title", "Title"], ["year", "Release year"]] as const).map(([value, label]) => (
                        <button key={value} type="button" className={"mv-filter-option" + (watchlistSort === value ? " active" : "")} aria-pressed={watchlistSort === value} onClick={() => { setWatchlistSort(value); close(); }}>{label}</button>
                      ))}
                    </div>
                  )}
                </FilterMenu>
              </div>
              {saved.length === 0 ? <div className="mv-empty-compact"><div><h3>No saved titles yet</h3><p>Add movies and series to watch later.</p><button className="mv-btn primary" onClick={() => navigatePage("Movies")}>Browse movies</button></div></div> : watchlistItems.length === 0 ? <div className="mv-empty-compact"><div><h3>No matching saved titles</h3><p>Try another search or filter.</p><button className="mv-btn" onClick={() => { setWatchlistQuery(""); setWatchlistType("all"); }}>Clear filters</button></div></div> : <div className="mv-grid">{watchlistItems.map(({ id, media, failure }) => media ? (
                <Poster key={id} media={media} onOpen={openDetails} saved onToggleSaved={toggleSaved} favorite={favorites.includes(id)} onToggleFavorite={toggleFavorite} onPlay={(item) => openDetails(item)} />
              ) : (
                <article className="mv-poster mv-poster-unavailable" key={id}>
                  <div className="mv-poster-art mv-art-fallback"><Icon name="Movies" size={28} /></div>
                  <b>{failure ? "Title unavailable" : "Loading title…"}</b>
                  <small title={failure || "Metadata is being resolved"}>{failure ? "Metadata could not be loaded." : "Resolving saved title…"}</small>
                  <div className="mv-actions"><button type="button" className="mv-btn compact" onClick={() => { setSavedFailures((previous) => { const next = { ...previous }; delete next[id]; return next; }); setSavedRetryTick((tick) => tick + 1); }}>Retry</button><button type="button" className="mv-btn compact ghost" onClick={() => void toggleSaved(id)}>Remove</button></div>
                </article>
              ))}</div>}
            </section></div>}
            {libraryTab === "favorites" && <div role="tabpanel"><section className="mv-section">
              <div className="mv-section-head"><h2>Favorites</h2><small className="mv-muted">{favorites.length} titles</small></div>
              {favorites.length === 0 ? <div className="mv-empty-compact"><div><h3>No favorite titles yet</h3><p>Mark movies and series you love from their details page or quick actions.</p><button className="mv-btn primary" onClick={() => navigatePage("Movies")}>Browse movies</button></div></div> : <>
                <div className="mv-watchlist-toolbar">
                  <label className="mv-search-inline"><Icon name="Search" size={17} /><input type="search" value={favoritesQuery} placeholder="Search favorites" aria-label="Search favorites" onChange={(e) => setFavoritesQuery(e.currentTarget.value)} /></label>
                  <FilterMenu label="Sort" summary={favoritesSort === "recent" ? "Recently added" : favoritesSort === "title" ? "Title" : "Release year"} active={favoritesSort !== "recent"}>
                    {(close) => (
                      <div className="mv-filter-option-list" role="group" aria-label="Sort favorites">
                        {([["recent", "Recently added"], ["title", "Title"], ["year", "Release year"]] as const).map(([value, label]) => (
                          <button key={value} type="button" className={"mv-filter-option" + (favoritesSort === value ? " active" : "")} aria-pressed={favoritesSort === value} onClick={() => { setFavoritesSort(value); close(); }}>{label}</button>
                        ))}
                      </div>
                    )}
                  </FilterMenu>
                </div>
                {favoriteItems.length === 0 ? <div className="mv-empty-compact"><div><h3>No matching favorite titles</h3><p>Try another search.</p><button className="mv-btn" onClick={() => setFavoritesQuery("")}>Clear search</button></div></div> : <div className="mv-grid">{favoriteItems.map(({ id, media, failure }) => media ? (
                  <Poster key={id} media={media} onOpen={openDetails} favorite onToggleFavorite={toggleFavorite} onPlay={(item) => openDetails(item)} />
                ) : (
                  <article className="mv-poster mv-poster-unavailable" key={id}>
                    <div className="mv-poster-art mv-art-fallback"><Icon name="Heart" size={28} /></div><b>{failure ? "Title unavailable" : "Loading title…"}</b><small>{failure ? "Metadata could not be loaded." : "Resolving favorite…"}</small>
                    <div className="mv-actions"><button type="button" className="mv-btn compact" onClick={() => setSavedRetryTick((tick) => tick + 1)}>Retry</button><button type="button" className="mv-btn compact ghost" onClick={() => void toggleFavorite(id)}>Remove</button></div>
                  </article>
                ))}</div>}
              </>}
            </section></div>}
            {libraryTab === "history" && <div role="tabpanel"><section className="mv-section">
              <div className="mv-section-head"><h2>Viewing history</h2>{historyEntries.length > 0 && <button type="button" className="mv-btn ghost" onClick={() => void clearHistory()}>Clear history</button>}</div>
              {historyEntries.length === 0 ? <div className="mv-empty-compact"><div><h3>No viewing history yet</h3><p>Playback progress from movies, episodes and local media will appear here.</p><button className="mv-btn primary" onClick={() => navigatePage("Movies")}>Browse movies</button></div></div> : <>
                <div className="mv-watchlist-toolbar">
                  <label className="mv-search-inline"><Icon name="Search" size={17} /><input type="search" value={historyQuery} placeholder="Search history" aria-label="Search history" onChange={(e) => setHistoryQuery(e.currentTarget.value)} /></label>
                  <FilterSegmented label="Status" value={historyFilter} options={[{ value: "all", label: "All" }, { value: "in-progress", label: "In progress" }, { value: "watched", label: "Watched" }]} onChange={setHistoryFilter} />
                </div>
                {historyVisible.length === 0 ? <div className="mv-empty-compact"><div><h3>No matching history</h3><p>Try another search or status filter.</p><button className="mv-btn" onClick={() => { setHistoryQuery(""); setHistoryFilter("all"); }}>Clear filters</button></div></div> : <div className="mv-history-list">{historyVisible.map((entry) => {
                const media = mediaCache[entry.id];
                if (isLiveChannelId(entry.id)) {
                  const name = media?.Name || ("name" in entry && typeof entry.name === "string" ? entry.name : "");
                  return <article className="mv-history-row" key={entry.id}>
                    <div className="mv-history-thumb"><span className="mv-art-fallback"><Icon name="Live TV" size={20} /></span></div>
                    <div><b>{name && !isLiveChannelId(name) ? name : "Live TV channel"}</b><small>Live broadcast · no resume position</small></div>
                    <div className="mv-actions"><button type="button" className="mv-btn primary" onClick={() => navigatePage("Live TV")}>Open Live TV</button><button type="button" className="mv-btn ghost" onClick={() => handleProgress(entry.id, null)}>Remove</button></div>
                  </article>;
                }
                const title = media?.Name ?? ("name" in entry && entry.name ? entry.name : savedFailures[entry.id] ? "Title unavailable" : "Loading title…");
                const percent = entry.duration > 0 ? Math.min(100, Math.round(entry.position / entry.duration * 100)) : 0;
                return <article className="mv-history-row" key={entry.id}>
                  <div className="mv-history-thumb">{media && (media.Backdrop || media.Poster) ? <img loading="lazy" decoding="async" src={artwork(media.Backdrop, "backdrop") || artwork(media.Poster)} alt="" /> : <span className="mv-art-fallback"><Icon name="Play" size={20} /></span>}{percent > 0 && !entry.completed && <span className="mv-progress"><span style={{ width: percent + "%" }} /></span>}</div>
                  <div><b>{title}</b><small>{entry.completed ? "Watched" : entry.position > 0 ? formatClock(entry.position) + " of " + formatClock(entry.duration) : "In history"}{"series" in entry && entry.series ? " · " + entry.series : ""}</small></div>
                  <div className="mv-actions"><button type="button" className="mv-btn primary" onClick={() => openById(entry.id)}>{entry.completed ? "View details" : "Resume watching"}</button><button type="button" className="mv-btn" onClick={() => openById(entry.id)}>Details</button><button type="button" className="mv-btn ghost" onClick={() => handleProgress(entry.id, null)}>Remove</button></div>
                </article>;
              })}</div>}
              </>}
            </section></div>}
            {libraryTab === "collections" && <div role="tabpanel"><section className="mv-section">
              <div className="mv-section-head"><h2>Collections</h2></div>
              <CollectionsPanel collections={collections} mediaCache={mediaCache} availableIds={libraryIds} onOpen={openById} onSave={(collection, deleteId) => saveCollection(collection, deleteId)} />
            </section></div>}
            {libraryTab === "statistics" && <div role="tabpanel"><LibraryStats api={api} profileId={profileId} profileName={profile?.name} entries={historyEntries} mediaCache={mediaCache} savedCount={saved.length} favoritesCount={favorites.length} collectionsCount={collections.length} onOpen={(id) => openById(canonicalMediaIdentity(id).parentId)} onBrowse={() => navigatePage("Movies")} /></div>}
            {libraryTab === "local" && <div role="tabpanel"><LocalMediaPanel onPlay={(file) => setPlaying({ id: file.id, title: file.name, local: { id: file.id, start: file.completed ? 0 : Math.max(0, Math.floor(file.position)), external: localStorage.getItem("movirune:external") === "yes" } })} /></div>}
          </div>
        ) : page === "Live TV" ? (
          <LiveTvPage
            profileKey={profileId ?? "guest"}
            kidsMode={kidsMode}
            addons={localAddons}
            account={session?.account}
            onToast={setToast}
            onPlay={(channel, sourceName, channels, epg, epgId) => {
              setPlaying({ id: "live:" + channel.id, title: channel.name, source: channel.url, provider: sourceName, live: { channel, channels, sourceName, epg, epgId } });
            }}
          />
        ) : page === "Add-ons" ? (
          <AddonsView api={api} profile={profileId} guest={guest} onGuestChange={saveGuest} account={session?.account} onToast={setToast} onChanged={refreshAddons} />
        ) : page === "Settings" ? (
          <SettingsView api={api} session={session} profile={profile} store={store} environment={environment} endpoint={endpoint} onProfileSwitch={() => setStage("profiles")} onSignOut={() => void logout()} onAccountDeleted={async () => { if (session) { await purgeAccount(session.api, session.account).catch(() => undefined); } await logout(); }} onGuest={() => { setStage("auth"); setGuestMode(false); }} onToast={setToast} updatePrefs={updatePrefs} interfaceLanguage={interfaceLanguage} onLanguageChange={chooseInterfaceLanguage} onPasswordChanged={passwordChanged} initialSection={settingsStartSection} recControls={recControls} onToggleRecommendations={toggleRecommendations} onResetRecommendations={resetRecommendations} connectEnabled={desktopConnect.enabled} connectControllers={desktopConnect.controllers} connectBusy={desktopConnect.busy} connectError={desktopConnect.error} connectAvailable={desktopConnect.available} onToggleConnect={desktopConnect.toggle} />
        ) : null}
      </main>
      </ShelfViewContext.Provider>
      {watchTarget && (
        <WatchPage
          target={watchTarget}
          progress={store ? store.view.history.get(watchTarget.key) : guest.progress[watchTarget.key]}
          account={session?.account}
          profile={profileId}
          api={api}
          guestAddons={guest.addons}
          preferredAudio={currentPrefs.audio}
          preferredSubtitles={currentPrefs.subtitles}
          hidden={Boolean(playing)}
          onClose={() => setWatchTarget(undefined)}
          onManageAddons={() => { setWatchTarget(undefined); navigatePage("Add-ons"); }}
          onSelectEpisode={(seasonNumber, number) => { const next = targetForEpisode(seasonNumber, number); if (next) setWatchTarget(next); }}
          onPlay={(source, start, subtitle, subtitleChoices) => {
            const target = watchTarget;
            const ep = target.episode;
            const common = { id: target.key, title: target.title, start, episode: ep ? "S" + ep.season + " E" + ep.number + " · " + ep.title : undefined, overview: ep?.overview ?? target.overview, logo: target.logo, backdrop: ep?.still || target.backdrop, provider: source.provider, quality: source.resolution, subtitle, subtitles: subtitleChoices, originalLanguage: target.originalLanguage };
            if (source.kind === "p2p") {
              if (!source.infoHash || !isTauri()) return;
              setPlaying({ ...common, p2p: { infoHash: source.infoHash, fileHint: source.fileHint, fileIdx: source.fileIdx, trackers: source.trackers, optIn: true } });
              return;
            }
            if (!source.url) return;
            if (!isTauri()) { window.open(source.url, "_blank", "noopener,noreferrer"); return; }
            setPlaying({ ...common, source: source.url });
          }}
        />
      )}
      {playing && (
        <Library
          stream={{
            id: playing.id, name: playing.title, title: playing.title, source: playing.source, local: playing.local, p2p: playing.p2p,
            subtitle: playing.subtitle, subtitles: playing.subtitles, originalLanguage: playing.originalLanguage,
            episodes: watchTarget?.episodes?.map((item) => ({
              season: item.season, number: item.number, title: item.title,
              current: item.season === watchTarget.episode?.season && item.number === watchTarget.episode?.number,
              still: item.still, runtime: item.runtime, date: item.date,
              progress: (() => { const key = watchTarget.key.startsWith("addon:") ? undefined : (watchTarget.mediaId + ":s" + item.season + ":e" + item.number); const p = key ? store?.view.history.get(key) : undefined; return p?.completed ? 1 : (p && p.duration > 0 ? p.position / p.duration : 0); })(),
              completed: (() => { const key = watchTarget.key.startsWith("addon:") ? undefined : (watchTarget.mediaId + ":s" + item.season + ":e" + item.number); return Boolean(key && store?.view.history.get(key)?.completed); })(),
            })),
            nextEpisode: hasNextEpisode ? () => moveEpisode(1) : undefined,
            previousEpisode: hasPreviousEpisode ? () => moveEpisode(-1) : undefined,
            onSelectEpisode: (seasonNumber, number) => { const next = targetForEpisode(seasonNumber, number); if (next) { setWatchTarget(next); setPlaying(undefined); } },
            changeSource: () => setPlaying(undefined),
            start: playing.start, episode: playing.episode, overview: playing.overview, logo: playing.logo, backdrop: playing.backdrop,
            provider: playing.provider, quality: playing.quality, close: () => setPlaying(undefined),
            live: playing.live ? (() => {
              const context = playing.live;
              const index = context.channels.findIndex((item) => item.id === context.channel.id);
              const current = context.epg && context.epgId ? nowNext(context.epg.programmes, context.epgId, Date.now()) : { now: null, next: null };
              const switchTo = (delta: number) => {
                if (context.channels.length < 2) return;
                const next = context.channels[(index + delta + context.channels.length) % context.channels.length];
                if (!next || next.id === context.channel.id) return;
                try {
                  const key = "movirune:livetv:v1:" + (profileId ?? "guest");
                  const raw = JSON.parse(localStorage.getItem(key) || "{}");
                  const recent = [next.id, ...(Array.isArray(raw.recent) ? raw.recent.filter((id: unknown) => id !== next.id) : [])].slice(0, 150);
                  localStorage.setItem(key, JSON.stringify({ ...raw, recent }));
                } catch { /* storage unavailable */ }
                const epgId = context.epg ? matchEpgChannel(next, context.epg) : null;
                setPlaying({ id: "live:" + next.id, title: next.name, source: next.url, provider: context.sourceName, live: { ...context, channel: next, epgId } });
              };
              return {
                channelName: context.channel.name,
                sourceName: context.sourceName,
                programNow: current.now?.title,
                programNext: current.next?.title,
                channelIndex: index,
                channelCount: context.channels.length,
                channels: context.channels.map((item, position) => ({ name: item.name, current: position === index })),
                onChannelUp: () => switchTo(-1),
                onChannelDown: () => switchTo(1),
                onSelectChannel: (target: number) => {
                  const next = context.channels[target];
                  if (!next || next.id === context.channel.id) return;
                  const epgId = context.epg ? matchEpgChannel(next, context.epg) : null;
                  setPlaying({ id: "live:" + next.id, title: next.name, source: next.url, provider: context.sourceName, live: { ...context, channel: next, epgId } });
                },
                onOpenSource: () => setPlaying(undefined),
              };
            })() : undefined,
          }}
          profile={profileId}
          connectBridge={connectBridge}
          remoteControllers={desktopConnect.controllers}
          preferredAudio={currentPrefs.audio}
          preferredSubtitles={currentPrefs.subtitles}
          autoplay={currentPrefs.autoplay}
          onProgress={(id, entry) => handleProgress(id, entry)}
          onActivity={(update) => { if (api && profileId) void api.recordActivity(profileId, update).catch(() => undefined); }}
          onPlayerActive={() => undefined}
          onManageStorage={() => {
            setSettingsStartSection("Storage");
            setPlaying(undefined);
            setWatchTarget(undefined);
            setCatalogueView(undefined); setAddonCatalogueView(undefined); setAddonDetail(undefined);
            setDetailId(undefined); setDetailSummary(undefined); setPersonId(undefined); setPersonInitial(undefined);
            setPage("Settings");
          }}
        />
      )}
      {parentalOpen && (
        <Modal title="Exit Kids mode" onClose={() => { setParentalOpen(false); setParentalPassword(""); setParentalError(""); }} footer={
          <>
            <div className="mv-dialog-footer-left" />
            <div className="mv-dialog-footer-right"><button type="button" className="mv-btn ghost" onClick={() => { setParentalOpen(false); setParentalPassword(""); setParentalError(""); }}>Stay in Kids</button><button type="submit" form="exit-kids-form" className="mv-btn primary" disabled={parentalBusy || parentalPassword.length < 12}>{parentalBusy ? <><span className="mv-spinner" aria-hidden="true" />Checking…</> : "Exit Kids mode"}</button></div>
          </>
        }>
          <form id="exit-kids-form" className="mv-form" onSubmit={(e) => { e.preventDefault(); void exitKids(); }}>
            <p>Enter the account owner's password to leave Kids mode.</p>
            <label className="mv-field">Parent password<input autoFocus type="password" autoComplete="current-password" required minLength={12} value={parentalPassword} onChange={(e) => { setParentalPassword(e.currentTarget.value); setParentalError(""); }} /></label>
            {parentalError && <div className="mv-inline-error" role="alert">{parentalError}</div>}
          </form>
        </Modal>
      )}
      {nightsOpen && profileId && discoveryApi && (
        <NightsDialog api={discoveryApi} profile={profileId} language={preferredLanguage} locale={interfaceLanguage} saved={saved} initialMode={nightsMode}
          onClose={() => setNightsOpen(false)}
          onOpenMedia={(media) => { setNightsOpen(false); openDetails(media); }}
          onPlay={(media) => { setNightsOpen(false); playMedia(media); }}
          onToggleSaved={toggleSaved} />
      )}
      {trailerPlayback && <FloatingTrailer trailer={trailerPlayback.current} trailers={trailerPlayback.list} title={trailerPlayback.title} onSelect={(t) => setTrailerPlayback((current) => current ? { ...current, current: t } : current)} onClose={() => setTrailerPlayback(undefined)} />}
    </div>
  );
}
