import { useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "@movirune/i18n";
import {
  countryOptions,
  countActiveFilters,
  defaultDiscoverFilters,
  genreOptions,
  languageOptions,
  sortOptions,
  statusOptions,
  type DiscoverFilters,
  type DiscoverSort,
  type DiscoverType,
} from "@movirune/discovery";

type FormatOption = { value: DiscoverType; labelKey: string; label: string };
type SortOption = { value: DiscoverSort; labelKey: string; label: string };

function localized(locale: string, key: string, fallback: string): string {
  const value = t(locale, key);
  return value === key ? fallback : value;
}

function Chevron() {
  return (
    <svg className="mv-filter-chevron" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

function Close() {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

function Sliders() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />
    </svg>
  );
}

export function FilterSegmented<T extends string>({ label, options, value, onChange, className = "" }: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div className={"mv-filter-segmented " + className} role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={value === option.value} className={value === option.value ? "active" : ""} onClick={() => onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function FilterMenu({ label, summary, active, children, className = "" }: {
  label: string;
  summary: string;
  active: boolean;
  className?: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <div className={"mv-filter-menu " + className + (open ? " is-open" : "")} ref={root}>
      <button ref={trigger} type="button" className={"mv-filter-trigger" + (active ? " active" : "")} aria-expanded={open} aria-haspopup="true" aria-label={label} onClick={() => setOpen((value) => !value)}>
        <span className="mv-filter-trigger-label">{label}</span>
        <span className="mv-filter-trigger-value">{summary}</span>
        <Chevron />
      </button>
      {open && <div className="mv-filter-popover" role="group" aria-label={label}>{children(() => setOpen(false))}</div>}
    </div>
  );
}

function ChipButton({ active, children, onClick }: { active: boolean; children: ReactNode; onClick: () => void }) {
  return <button type="button" className={"mv-filter-chip" + (active ? " active" : "")} aria-pressed={active} onClick={onClick}>{children}</button>;
}

function GenreChoices({ filters, locale, onChange }: { filters: DiscoverFilters; locale: string; onChange: (filters: DiscoverFilters) => void }) {
  const toggle = (id: number) => {
    const genres = filters.genres.includes(id)
      ? filters.genres.filter((value) => value !== id)
      : [...filters.genres, id].slice(0, 6);
    onChange({ ...filters, genres });
  };
  return (
    <div className="mv-filter-option-grid" role="group" aria-label={localized(locale, "discover.filters.genres", "Genres")}>
      <ChipButton active={filters.genres.length === 0} onClick={() => onChange({ ...filters, genres: [] })}>{localized(locale, "discover.filters.allGenres", "All genres")}</ChipButton>
      {genreOptions.map((genre) => (
        <ChipButton key={genre.id} active={filters.genres.includes(genre.id)} onClick={() => toggle(genre.id)}>
          {localized(locale, genre.labelKey, genre.label)}
        </ChipButton>
      ))}
    </div>
  );
}

function LanguageChoices({ filters, locale, onChange, close }: { filters: DiscoverFilters; locale: string; onChange: (filters: DiscoverFilters) => void; close: () => void }) {
  const select = (code: string) => { onChange({ ...filters, originalLanguage: code }); close(); };
  return (
    <div className="mv-filter-option-grid" role="group" aria-label={localized(locale, "discover.filters.originalLanguage", "Original language")}>
      <ChipButton active={!filters.originalLanguage} onClick={() => select("")}>{localized(locale, "discover.filters.anyLanguage", "Any language")}</ChipButton>
      {languageOptions.map((option) => (
        <ChipButton key={option.code} active={filters.originalLanguage === option.code} onClick={() => select(option.code)}>
          {localized(locale, option.labelKey, option.label)}
        </ChipButton>
      ))}
    </div>
  );
}

function YearChoices({ filters, locale, onChange, close }: { filters: DiscoverFilters; locale: string; onChange: (filters: DiscoverFilters) => void; close: () => void }) {
  const thisYear = new Date().getFullYear();
  const years = Array.from({ length: 12 }, (_, index) => thisYear - index);
  const decades = Array.from({ length: 9 }, (_, index) => (Math.floor(thisYear / 10) * 10) - index * 10);
  const select = (patch: Partial<DiscoverFilters>) => {
    onChange({ ...filters, year: 0, decade: 0, yearFrom: 0, yearTo: 0, ...patch });
    close();
  };
  return (
    <div className="mv-filter-year-options">
      <div role="group" aria-label={localized(locale, "discover.filters.year", "Year")}>
        <span className="mv-filter-popover-label">{localized(locale, "discover.filters.year", "Year")}</span>
        <div className="mv-filter-option-grid">
          <ChipButton active={!filters.year && !filters.decade && !filters.yearFrom && !filters.yearTo} onClick={() => select({})}>{localized(locale, "discover.filters.anyYear", "Any year")}</ChipButton>
          {years.map((year) => <ChipButton key={year} active={filters.year === year} onClick={() => select({ year })}>{year}</ChipButton>)}
        </div>
      </div>
      <div role="group" aria-label={localized(locale, "discover.filters.decade", "Decade")}>
        <span className="mv-filter-popover-label">{localized(locale, "discover.filters.decade", "Decade")}</span>
        <div className="mv-filter-option-grid">
          {decades.map((decade) => <ChipButton key={decade} active={filters.decade === decade} onClick={() => select({ decade })}>{decade}s</ChipButton>)}
        </div>
      </div>
    </div>
  );
}

function SortChoices({ filters, locale, onChange, close, options }: {
  filters: DiscoverFilters;
  locale: string;
  onChange: (filters: DiscoverFilters) => void;
  close: () => void;
  options: readonly { value: DiscoverSort; labelKey: string; label: string }[];
}) {
  return (
    <div className="mv-filter-option-list" role="group" aria-label={localized(locale, "discover.filters.sort", "Sort by")}>
      {options.map((option) => (
        <button key={option.value} type="button" className={"mv-filter-option" + (filters.sort === option.value ? " active" : "")} aria-pressed={filters.sort === option.value} onClick={() => { onChange({ ...filters, sort: option.value }); close(); }}>
          {localized(locale, option.labelKey, option.label)}
        </button>
      ))}
    </div>
  );
}

export type SmartFilterBarProps = {
  filters: DiscoverFilters;
  onChange: (filters: DiscoverFilters) => void;
  locale: string;
  formats?: readonly FormatOption[];
  sorts?: readonly SortOption[];
  baseline?: DiscoverFilters;
  onReset?: () => void;
  sticky?: boolean;
  className?: string;
  compact?: boolean;
  extraActions?: ReactNode;
};

export function SmartFilterBar({ filters, onChange, locale, formats, sorts = sortOptions, baseline = defaultDiscoverFilters, onReset, sticky = true, className = "", compact = false, extraActions }: SmartFilterBarProps) {
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const activeCount = countActiveFilters(filters, baseline);
  const reset = onReset ?? (() => onChange(baseline));
  const genreLabels = filters.genres.map((id) => {
    const option = genreOptions.find((genre) => genre.id === id);
    return option ? localized(locale, option.labelKey, option.label) : String(id);
  });
  const languageOption = languageOptions.find((option) => option.code === filters.originalLanguage);
  const languageLabel = languageOption ? localized(locale, languageOption.labelKey, languageOption.label) : localized(locale, "discover.filters.anyLanguage", "Any language");
  const sortOption = sorts.find((option) => option.value === filters.sort) ?? sortOptions.find((option) => option.value === filters.sort);
  const sortLabel = sortOption ? localized(locale, sortOption.labelKey, sortOption.label) : localized(locale, "discover.filters.recommended", "Recommended");
  const yearLabel = filters.year > 0
    ? String(filters.year)
    : filters.decade > 0
      ? filters.decade + "s"
      : filters.yearFrom > 0 || filters.yearTo > 0
        ? `${filters.yearFrom || "…"}–${filters.yearTo || "…"}`
        : localized(locale, "discover.filters.anyYear", "Any year");
  const genreSummary = genreLabels.length === 0 ? localized(locale, "discover.filters.allGenres", "All genres") : genreLabels.length === 1 ? genreLabels[0]! : `${genreLabels[0]} +${genreLabels.length - 1}`;
  const countryOption = countryOptions.find((option) => option.code === filters.originCountry);
  const countryLabel = countryOption ? localized(locale, countryOption.labelKey, countryOption.label) : localized(locale, "discover.filters.anyRegion", "Any region");
  const statusOption = filters.status === null ? null : statusOptions.find((option) => option.code === filters.status);
  const statusLabel = statusOption ? localized(locale, statusOption.labelKey, statusOption.label) : localized(locale, "discover.filters.anyStatus", "Any status");
  const watchedLabel = localized(locale, filters.watched === "watched" ? "discover.filters.watchedOnly" : filters.watched === "unwatched" ? "discover.filters.unwatched" : "discover.filters.any", filters.watched === "watched" ? "Watched" : filters.watched === "unwatched" ? "Unwatched" : "Any");

  const chips: Array<{ key: string; label: string; clear: () => void }> = [];
  if (formats && filters.type !== baseline.type) {
    const format = formats.find((option) => option.value === filters.type);
    if (format) chips.push({ key: "type", label: localized(locale, format.labelKey, format.label), clear: () => onChange({ ...filters, type: baseline.type }) });
  }
  genreLabels.forEach((label, index) => {
    const id = filters.genres[index]!;
    chips.push({ key: "genre-" + id, label, clear: () => onChange({ ...filters, genres: filters.genres.filter((value) => value !== id) }) });
  });
  if (filters.originalLanguage !== baseline.originalLanguage) chips.push({ key: "language", label: languageLabel, clear: () => onChange({ ...filters, originalLanguage: baseline.originalLanguage }) });
  if (filters.year !== baseline.year || filters.decade !== baseline.decade || filters.yearFrom !== baseline.yearFrom || filters.yearTo !== baseline.yearTo) {
    chips.push({ key: "year", label: yearLabel, clear: () => onChange({ ...filters, year: baseline.year, decade: baseline.decade, yearFrom: baseline.yearFrom, yearTo: baseline.yearTo }) });
  }
  if (filters.sort !== baseline.sort) chips.push({ key: "sort", label: sortLabel, clear: () => onChange({ ...filters, sort: baseline.sort }) });
  if (filters.ratingMin || filters.ratingMax) chips.push({ key: "rating", label: `${filters.ratingMin || "0"}–${filters.ratingMax || "10"} ★`, clear: () => onChange({ ...filters, ratingMin: baseline.ratingMin, ratingMax: baseline.ratingMax }) });
  if (filters.runtimeMin || filters.runtimeMax) chips.push({ key: "runtime", label: `${filters.runtimeMin || "0"}–${filters.runtimeMax || "∞"} min`, clear: () => onChange({ ...filters, runtimeMin: baseline.runtimeMin, runtimeMax: baseline.runtimeMax }) });
  if (filters.voteMin) chips.push({ key: "votes", label: `${localized(locale, "discover.filters.popularity", "Popularity (min votes)")}: ${filters.voteMin}+`, clear: () => onChange({ ...filters, voteMin: baseline.voteMin }) });
  if (filters.originCountry !== baseline.originCountry) chips.push({ key: "country", label: countryLabel, clear: () => onChange({ ...filters, originCountry: baseline.originCountry }) });
  if (filters.status !== baseline.status) chips.push({ key: "status", label: statusLabel, clear: () => onChange({ ...filters, status: baseline.status }) });
  if (filters.watched !== baseline.watched) chips.push({ key: "watched", label: watchedLabel, clear: () => onChange({ ...filters, watched: baseline.watched }) });
  if (filters.watchlistOnly !== baseline.watchlistOnly && filters.watchlistOnly) chips.push({ key: "watchlist", label: localized(locale, "discover.filters.watchlistOnly", "Watchlist only"), clear: () => onChange({ ...filters, watchlistOnly: false }) });
  if (filters.excludeWatched !== baseline.excludeWatched && filters.excludeWatched) chips.push({ key: "exclude", label: localized(locale, "discover.filters.excludeWatched", "Exclude watched titles"), clear: () => onChange({ ...filters, excludeWatched: false }) });
  if (filters.animation !== baseline.animation && filters.animation) chips.push({ key: "animation", label: localized(locale, "discover.filters.animation", "Animation"), clear: () => onChange({ ...filters, animation: false }) });
  if (filters.documentary !== baseline.documentary && filters.documentary) chips.push({ key: "documentary", label: localized(locale, "discover.filters.documentary", "Documentary"), clear: () => onChange({ ...filters, documentary: false }) });
  if (filters.family !== baseline.family && filters.family) chips.push({ key: "family", label: localized(locale, "discover.filters.family", "Family-friendly"), clear: () => onChange({ ...filters, family: false }) });

  const setPatch = (patch: Partial<DiscoverFilters>) => onChange({ ...filters, ...patch });

  return (
    <div className={"mv-smart-filter " + className + (sticky ? " is-sticky " : " ") + (advancedOpen ? "is-advanced-open " : "") + (compact ? "is-compact" : "")}>
      <div className="mv-smart-filter-top">
        <div className="mv-smart-filter-bar" role="toolbar" aria-label={localized(locale, "discover.filters.title", "Smart filters")}>
          {formats && formats.length > 0 && (
            <FilterSegmented
              className="mv-filter-formats"
              label={localized(locale, "discover.filters.format", "Format")}
              value={filters.type}
              options={formats.map((option) => ({ value: option.value as DiscoverType, label: localized(locale, option.labelKey, option.label) }))}
              onChange={(type) => onChange({ ...filters, type })}
            />
          )}
          <div className="mv-filter-controls">
            <FilterMenu label={localized(locale, "discover.filters.genre", "Genre")} summary={genreSummary} active={filters.genres.length > 0} className="mv-filter-menu-genre">
              {() => <GenreChoices filters={filters} locale={locale} onChange={onChange} />}
            </FilterMenu>
            <FilterMenu label={localized(locale, "discover.filters.language", "Language")} summary={languageLabel} active={Boolean(filters.originalLanguage)}>
              {(close) => <LanguageChoices filters={filters} locale={locale} onChange={onChange} close={close} />}
            </FilterMenu>
            <FilterMenu label={localized(locale, "discover.filters.year", "Year")} summary={yearLabel} active={filters.year > 0 || filters.decade > 0 || filters.yearFrom > 0 || filters.yearTo > 0}>
              {(close) => <YearChoices filters={filters} locale={locale} onChange={onChange} close={close} />}
            </FilterMenu>
            <FilterMenu label={localized(locale, "discover.filters.sort", "Sort by")} summary={sortLabel} active={filters.sort !== baseline.sort}>
              {(close) => <SortChoices filters={filters} locale={locale} onChange={onChange} close={close} options={sorts} />}
            </FilterMenu>
          </div>
          <div className="mv-filter-bar-actions">
            {extraActions}
            {activeCount > 0 && <span className="mv-filter-count">{localized(locale, "discover.filters.active", "{count} active").replace("{count}", String(activeCount))}</span>}
            <button type="button" className="mv-filter-advanced-toggle" aria-expanded={advancedOpen} onClick={() => setAdvancedOpen((value) => !value)}>
              <Sliders />
              <span>{advancedOpen ? localized(locale, "discover.filters.less", "Fewer filters") : localized(locale, "discover.filters.more", "More filters")}</span>
              <Chevron />
            </button>
            {activeCount > 0 && <button type="button" className="mv-filter-reset" onClick={reset}>{localized(locale, "discover.filters.reset", "Reset filters")}</button>}
          </div>
        </div>
        {chips.length > 0 && (
          <div className="mv-active-filters" aria-label={localized(locale, "discover.filters.active", "Active filters")}>
            {chips.map((chip) => (
              <button key={chip.key} type="button" className="mv-active-filter" aria-label={localized(locale, "discover.filters.removeFilter", "Remove filter {label}").replace("{label}", chip.label)} onClick={chip.clear}>
                <span>{chip.label}</span><Close />
              </button>
            ))}
          </div>
        )}
      </div>
      {advancedOpen && (
        <div className="mv-filter-advanced-panel">
          <div className="mv-filter-advanced-grid">
            <div className="mv-filter-group" role="group" aria-label={localized(locale, "discover.filters.genres", "Genres")}>
              <span className="mv-filter-group-label">{localized(locale, "discover.filters.genres", "Genres")}</span>
              <GenreChoices filters={filters} locale={locale} onChange={onChange} />
            </div>
            <div className="mv-filter-group" role="group" aria-label={localized(locale, "discover.filters.originalLanguage", "Original language")}>
              <span className="mv-filter-group-label">{localized(locale, "discover.filters.originalLanguage", "Original language")}</span>
              <div className="mv-filter-chip-row">
                <ChipButton active={!filters.originalLanguage} onClick={() => setPatch({ originalLanguage: "" })}>{localized(locale, "discover.filters.anyLanguage", "Any language")}</ChipButton>
                {languageOptions.map((option) => <ChipButton key={option.code} active={filters.originalLanguage === option.code} onClick={() => setPatch({ originalLanguage: option.code })}>{localized(locale, option.labelKey, option.label)}</ChipButton>)}
              </div>
            </div>
            <div className="mv-filter-group" role="group" aria-label={localized(locale, "discover.filters.yearRange", "Release year range")}>
              <span className="mv-filter-group-label">{localized(locale, "discover.filters.yearRange", "Release year range")}</span>
              <div className="mv-filter-range">
                <input type="number" inputMode="numeric" min={1900} max={2100} value={filters.yearFrom || ""} placeholder={localized(locale, "discover.filters.yearFrom", "Year from")} aria-label={localized(locale, "discover.filters.yearFrom", "Year from")} onChange={(event) => setPatch({ yearFrom: Math.max(0, Math.min(2100, Number(event.currentTarget.value) || 0)), year: 0, decade: 0 })} />
                <span>–</span>
                <input type="number" inputMode="numeric" min={1900} max={2100} value={filters.yearTo || ""} placeholder={localized(locale, "discover.filters.yearTo", "Year to")} aria-label={localized(locale, "discover.filters.yearTo", "Year to")} onChange={(event) => setPatch({ yearTo: Math.max(0, Math.min(2100, Number(event.currentTarget.value) || 0)), year: 0, decade: 0 })} />
              </div>
            </div>
            <div className="mv-filter-group" role="group" aria-label={localized(locale, "discover.filters.rating", "Rating")}>
              <span className="mv-filter-group-label">{localized(locale, "discover.filters.rating", "Rating")}</span>
              <div className="mv-filter-range">
                <input type="number" inputMode="decimal" min={0} max={10} step={0.1} value={filters.ratingMin || ""} placeholder={localized(locale, "discover.filters.ratingMin", "Min rating")} aria-label={localized(locale, "discover.filters.ratingMin", "Min rating")} onChange={(event) => setPatch({ ratingMin: Math.max(0, Math.min(10, Number(event.currentTarget.value) || 0)) })} />
                <span>–</span>
                <input type="number" inputMode="decimal" min={0} max={10} step={0.1} value={filters.ratingMax || ""} placeholder={localized(locale, "discover.filters.ratingMax", "Max rating")} aria-label={localized(locale, "discover.filters.ratingMax", "Max rating")} onChange={(event) => setPatch({ ratingMax: Math.max(0, Math.min(10, Number(event.currentTarget.value) || 0)) })} />
              </div>
            </div>
            <div className="mv-filter-group" role="group" aria-label={localized(locale, "discover.filters.runtime", "Runtime (minutes)")}>
              <span className="mv-filter-group-label">{localized(locale, "discover.filters.runtime", "Runtime (minutes)")}</span>
              <div className="mv-filter-range">
                <input type="number" inputMode="numeric" min={0} max={2000} value={filters.runtimeMin || ""} placeholder={localized(locale, "discover.filters.runtimeMin", "Min")} aria-label={localized(locale, "discover.filters.runtimeMin", "Min")} onChange={(event) => setPatch({ runtimeMin: Math.max(0, Math.min(2000, Number(event.currentTarget.value) || 0)) })} />
                <span>–</span>
                <input type="number" inputMode="numeric" min={0} max={2000} value={filters.runtimeMax || ""} placeholder={localized(locale, "discover.filters.runtimeMax", "Max")} aria-label={localized(locale, "discover.filters.runtimeMax", "Max")} onChange={(event) => setPatch({ runtimeMax: Math.max(0, Math.min(2000, Number(event.currentTarget.value) || 0)) })} />
              </div>
            </div>
            <div className="mv-filter-group" role="group" aria-label={localized(locale, "discover.filters.popularity", "Popularity (min votes)")}>
              <span className="mv-filter-group-label">{localized(locale, "discover.filters.popularity", "Popularity (min votes)")}</span>
              <div className="mv-filter-range"><input type="number" inputMode="numeric" min={0} max={1000000} value={filters.voteMin || ""} placeholder={localized(locale, "discover.filters.minVotes", "Minimum votes")} aria-label={localized(locale, "discover.filters.minVotes", "Minimum votes")} onChange={(event) => setPatch({ voteMin: Math.max(0, Math.min(1000000, Number(event.currentTarget.value) || 0)) })} /></div>
            </div>
          </div>
          <div className="mv-filter-group" role="group" aria-label={localized(locale, "discover.filters.region", "Region / origin")}>
            <span className="mv-filter-group-label">{localized(locale, "discover.filters.region", "Region / origin")}</span>
            <div className="mv-filter-chip-row">
              {countryOptions.map((option) => <ChipButton key={option.code || "any"} active={filters.originCountry === option.code} onClick={() => setPatch({ originCountry: option.code })}>{localized(locale, option.labelKey, option.label)}</ChipButton>)}
            </div>
          </div>
          <div className="mv-filter-group" role="group" aria-label={localized(locale, "discover.filters.status", "Release status")}>
            <span className="mv-filter-group-label">{localized(locale, "discover.filters.status", "Release status")}</span>
            <div className="mv-filter-chip-row">
              <ChipButton active={filters.status === null} onClick={() => setPatch({ status: null })}>{localized(locale, "discover.filters.anyStatus", "Any status")}</ChipButton>
              {statusOptions.map((option) => <ChipButton key={option.code} active={filters.status === option.code} onClick={() => setPatch({ status: option.code })}>{localized(locale, option.labelKey, option.label)}</ChipButton>)}
            </div>
          </div>
          <div className="mv-filter-advanced-split">
            <div className="mv-filter-group" role="group" aria-label={localized(locale, "discover.filters.watched", "Watched status")}>
              <span className="mv-filter-group-label">{localized(locale, "discover.filters.watched", "Watched status")}</span>
              <div className="mv-filter-chip-row">
                {(["any", "watched", "unwatched"] as const).map((value) => <ChipButton key={value} active={filters.watched === value} onClick={() => setPatch({ watched: value })}>{localized(locale, value === "any" ? "discover.filters.any" : value === "watched" ? "discover.filters.watchedOnly" : "discover.filters.unwatched", value === "any" ? "Any" : value === "watched" ? "Watched" : "Unwatched")}</ChipButton>)}
              </div>
            </div>
            <div className="mv-filter-toggles" role="group" aria-label={localized(locale, "discover.filters.extra", "More filters")}>
              {([["animation", "discover.filters.animation", "Animation"], ["documentary", "discover.filters.documentary", "Documentary"], ["family", "discover.filters.family", "Family-friendly"], ["watchlistOnly", "discover.filters.watchlistOnly", "Watchlist only"], ["excludeWatched", "discover.filters.excludeWatched", "Exclude watched titles"]] as const).map(([key, labelKey, fallback]) => (
                <ChipButton key={key} active={filters[key]} onClick={() => setPatch({ [key]: !filters[key] })}>{localized(locale, labelKey, fallback)}</ChipButton>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
