import { useCallback, useEffect, useMemo, useState } from "react";
import { t } from "@movirune/i18n";
import type { Accounts, CalendarEvent, CalendarPayload, NotificationItem, NotificationPreferences, NotificationsPayload } from "@movirune/api-client";

function text(locale: string, key: string, fallback: string, vars?: Record<string, string | number>): string {
  const value = t(locale, key, vars);
  return value === key ? fallback : value;
}

function pad(value: number): string { return String(value).padStart(2, "0"); }
function dateKey(date: Date): string { return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`; }
function parseDateKey(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year || 1970, (month || 1) - 1, day || 1);
}
function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}
function startOfDay(date: Date): Date { return new Date(date.getFullYear(), date.getMonth(), date.getDate()); }
function startOfWeek(date: Date): Date {
  const start = startOfDay(date);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  return start;
}
function formatLongDate(locale: string, value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  try {
    return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(parseDateKey(value));
  } catch { return value; }
}
function formatDateTime(locale: string, value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  try { return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(date); } catch { return value; }
}

function CalendarIcon() {
  return <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M8 3v4M16 3v4M3 10h18" /></svg>;
}
function BellIcon() {
  return <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>;
}

export function CalendarPage({ api, profile, language, locale, onOpenMedia }: {
  api: Accounts; profile: string; language: string; locale: string; onOpenMedia: (media: CalendarEvent["media"]) => void;
}) {
  const today = useMemo(() => startOfDay(new Date()), []);
  const [view, setView] = useState<"month" | "week" | "upcoming">("month");
  const [focus, setFocus] = useState<"all" | "today" | "this-week" | "next-week">("all");
  const [anchor, setAnchor] = useState<Date>(() => startOfDay(new Date()));
  const [selectedDay, setSelectedDay] = useState<string>("");
  const [data, setData] = useState<CalendarPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const range = useMemo(() => {
    if (view === "month") {
      return {
        from: dateKey(new Date(anchor.getFullYear(), anchor.getMonth(), 1)),
        to: dateKey(new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0)),
      };
    }
    if (view === "week" || focus === "today" || focus === "this-week" || focus === "next-week") {
      const week = startOfWeek(anchor);
      return { from: dateKey(week), to: dateKey(addDays(week, 6)) };
    }
    return { from: dateKey(addDays(today, -14)), to: dateKey(addDays(today, 60)) };
  }, [view, focus, anchor, today]);
  useEffect(() => {
    const control = new AbortController();
    setLoading(true); setError("");
    api.calendar(profile, { from: range.from, to: range.to, language, locale }, control.signal).then((response) => {
      if (control.signal.aborted) return;
      if (!response || !Array.isArray(response.events)) throw new Error("Invalid calendar response");
      setData(response); setLoading(false);
    }).catch((failure) => {
      if (control.signal.aborted) return;
      setError(failure instanceof Error && failure.message ? "Calendar is unavailable right now." : "Calendar is unavailable right now.");
      setLoading(false);
    });
    return () => control.abort();
  }, [api, profile, language, locale, range.from, range.to, retry]);
  useEffect(() => { setSelectedDay(""); }, [range.from, range.to, view]);
  const events = data?.events ?? [];
  const focusedEvents = useMemo(() => {
    if (focus === "today") return events.filter((event) => event.date === dateKey(today));
    if (focus === "this-week" || focus === "next-week") {
      const week = startOfWeek(anchor);
      const from = dateKey(week);
      const to = dateKey(addDays(week, 6));
      return events.filter((event) => Boolean(event.date && event.date >= from && event.date <= to));
    }
    return events;
  }, [events, focus, anchor, today]);
  const sortedEvents = useMemo(() => [...focusedEvents].sort((left, right) => (left.date || "9999").localeCompare(right.date || "9999") || left.media.Name.localeCompare(right.media.Name)), [focusedEvents]);
  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const event of focusedEvents) {
      const key = event.date || "";
      const list = map.get(key) ?? [];
      list.push(event);
      map.set(key, list);
    }
    return map;
  }, [focusedEvents]);
  const selectView = (next: "month" | "week" | "upcoming") => { setView(next); setFocus("all"); if (next === "week") setAnchor(today); };
  const chooseFocus = (next: "today" | "this-week" | "next-week") => {
    setView("week"); setFocus(next);
    setAnchor(next === "next-week" ? addDays(today, 7) : today);
  };
  const shift = (direction: number) => {
    setFocus("all");
    setAnchor((current) => view === "month" ? new Date(current.getFullYear(), current.getMonth() + direction, 1) : addDays(current, direction * 7));
  };
  const monthCells = useMemo(() => {
    const monthStart = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    const offset = (monthStart.getDay() + 6) % 7;
    const start = addDays(monthStart, -offset);
    return Array.from({ length: 42 }, (_, index) => addDays(start, index));
  }, [anchor]);
  const weekDays = useMemo(() => {
    const start = startOfWeek(anchor);
    return Array.from({ length: 7 }, (_, index) => addDays(start, index));
  }, [anchor]);
  const weekdayLabels = useMemo(() => {
    const base = startOfWeek(today);
    try {
      return Array.from({ length: 7 }, (_, index) => new Intl.DateTimeFormat(locale, { weekday: "short" }).format(addDays(base, index)));
    } catch { return ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]; }
  }, [locale, today]);
  const listEvents = selectedDay ? sortedEvents.filter((event) => event.date === selectedDay) : sortedEvents;
  const headingMonth = useMemo(() => {
    try { return new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(anchor); } catch { return `${anchor.getFullYear()}-${pad(anchor.getMonth() + 1)}`; }
  }, [anchor, locale]);
  return (
    <div className="mv-page mv-calendar-page">
      <div className="mv-page-head"><div><span className="mv-eyebrow">Calendar</span><h1>{text(locale, "calendar.title", "Calendar")}</h1><p>{text(locale, "calendar.subtitle", "Real release dates for your watchlist, followed series and favorites.")}</p></div></div>
      <div className="mv-calendar-toolbar">
        <div className="mv-result-tabs mv-calendar-views" role="group" aria-label={text(locale, "calendar.title", "Calendar")}>
          {(["month", "week", "upcoming"] as const).map((item) => <button type="button" key={item} className={view === item ? "active" : ""} aria-pressed={view === item} onClick={() => selectView(item)}>{text(locale, "calendar.view." + item, item === "month" ? "Month" : item === "week" ? "Week" : "Upcoming")}</button>)}
        </div>
        <div className="mv-actions mv-calendar-quick">
          {(["today", "this-week", "next-week"] as const).map((item) => <button type="button" key={item} className={"mv-chip" + (focus === item ? " active" : "")} aria-pressed={focus === item} onClick={() => chooseFocus(item)}>{text(locale, item === "today" ? "calendar.today" : item === "this-week" ? "calendar.thisWeek" : "calendar.nextWeek", item === "today" ? "Today" : item === "this-week" ? "This Week" : "Next Week")}</button>)}
        </div>
        {view !== "upcoming" && <div className="mv-actions mv-calendar-nav"><button type="button" className="mv-btn compact" aria-label={text(locale, "calendar.previous", "Previous")} onClick={() => shift(-1)}>‹</button><span className="mv-calendar-period">{headingMonth}</span><button type="button" className="mv-btn compact" aria-label={text(locale, "calendar.next", "Next")} onClick={() => shift(1)}>›</button></div>}
      </div>
      {loading && !data ? <div className="mv-inline-loading" role="status"><span className="mv-spinner" aria-hidden="true" /> {text(locale, "calendar.loading", "Loading your calendar…")}</div> : null}
      {error && !loading ? <div className="mv-inline-error" role="alert">{text(locale, "calendar.error", "Calendar is unavailable right now.")} <button type="button" className="mv-btn compact" onClick={() => setRetry((value) => value + 1)}>{text(locale, "calendar.retry", "Retry")}</button></div> : null}
      {!loading && !error && view === "month" && (
        <section className="mv-calendar-month" aria-label={headingMonth}>
          <div className="mv-calendar-weekdays">{weekdayLabels.map((label) => <span key={label}>{label}</span>)}</div>
          <div className="mv-calendar-grid">
            {monthCells.map((day) => {
              const key = dateKey(day);
              const dayEvents = eventsByDate.get(key) ?? [];
              const inMonth = day.getMonth() === anchor.getMonth();
              const isToday = key === dateKey(today);
              return (
                <button type="button" key={key} className={"mv-calendar-cell" + (inMonth ? "" : " outside") + (isToday ? " today" : "") + (selectedDay === key ? " selected" : "")} aria-label={formatLongDate(locale, key)} aria-pressed={selectedDay === key} onClick={() => setSelectedDay(selectedDay === key ? "" : key)}>
                  <span className="mv-calendar-day">{day.getDate()}</span>
                  <span className="mv-calendar-cell-events">
                    {dayEvents.slice(0, 2).map((event) => <span key={event.id} className="mv-calendar-event-dot">{event.episode ? text(locale, "calendar.episode", "S{season} E{episode}", { season: event.episode.Season, episode: event.episode.Number }) : event.media.Name}</span>)}
                    {dayEvents.length > 2 && <span className="mv-calendar-more">+{dayEvents.length - 2}</span>}
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}
      {!loading && !error && view === "week" && (
        <section className="mv-week-grid" aria-label={text(locale, "calendar.view.week", "Week")}>
          {weekDays.map((day, index) => {
            const key = dateKey(day);
            const dayEvents = eventsByDate.get(key) ?? [];
            return (
              <div key={key} className={"mv-week-day" + (key === dateKey(today) ? " today" : "")}>
                <div className="mv-week-day-head"><span>{weekdayLabels[index]}</span><b>{day.getDate()}</b></div>
                {dayEvents.length ? dayEvents.map((event) => <CalendarCard key={event.id} event={event} locale={locale} onOpen={() => onOpenMedia(event.media)} />) : <span className="mv-week-empty">{text(locale, "calendar.dayEmpty", "No releases")}</span>}
              </div>
            );
          })}
        </section>
      )}
      {!loading && !error && (
        <section className="mv-calendar-agenda">
          <div className="mv-section-head"><div><h2>{selectedDay ? formatLongDate(locale, selectedDay) : text(locale, "calendar.listHeading", "Release schedule")}</h2><p className="mv-muted">{selectedDay ? `${listEvents.length} ${text(locale, "calendar.title", "Calendar")}` : `${sortedEvents.length}`}</p></div>{selectedDay && <button type="button" className="mv-btn compact ghost" onClick={() => setSelectedDay("")}>{text(locale, "calendar.view.upcoming", "Upcoming")}</button>}</div>
          {listEvents.length ? <div className="mv-calendar-list">{listEvents.map((event) => <CalendarCard key={event.id} event={event} locale={locale} onOpen={() => onOpenMedia(event.media)} wide />)}</div> : <div className="mv-empty-compact"><div><h3>{text(locale, "calendar.empty", "No releases in this range.")}</h3><p>{text(locale, "calendar.emptyHint", "Follow or save titles to populate your calendar.")}</p></div></div>}
        </section>
      )}
    </div>
  );
}

function CalendarCard({ event, locale, onOpen, wide = false }: { event: CalendarEvent; locale: string; onOpen: () => void; wide?: boolean }) {
  const episode = event.episode;
  const kind = event.source === "watchlist" ? text(locale, "calendar.kind.watchlistRelease", "Watchlist release") : episode ? (event.kind === "season_premiere" || episode.Number === 1 ? text(locale, "calendar.kind.seasonPremiere", "Season premiere") : event.released ? text(locale, "calendar.kind.recentlyAired", "Recently aired") : text(locale, "calendar.kind.newEpisode", "New episode")) : text(locale, "calendar.kind.upcomingMovie", "Upcoming movie");
  const status = event.date ? event.released ? text(locale, "upcoming.released", "Released {date}", { date: formatLongDate(locale, event.date) }) : event.daysRemaining != null && event.daysRemaining > 0 ? text(locale, "upcoming.daysRemaining", "Releases in {count} day(s)", { count: event.daysRemaining }) : text(locale, "upcoming.released", "Released {date}", { date: formatLongDate(locale, event.date) }) : text(locale, "calendar.unknownDate", "Release date unavailable");
  const art = event.media.Poster || event.media.Backdrop;
  return (
    <button type="button" className={"mv-calendar-card" + (wide ? " wide" : "")} onClick={onOpen} aria-label={event.media.Name + " " + kind}>
      <span className="mv-calendar-card-art">{art ? <img src={art} alt="" loading="lazy" /> : <span className="mv-art-fallback" />}</span>
      <span className="mv-calendar-card-copy">
        <span className="mv-calendar-card-kind">{kind}</span>
        <b>{event.media.Name}</b>
        {episode && <small>{text(locale, "calendar.episode", "S{season} E{episode}", { season: episode.Season, episode: episode.Number })}{episode.Name ? " · " + episode.Name : ""}</small>}
        {!episode && event.media.Date && <small>{event.media.Date.slice(0, 4)}</small>}
        <small className="mv-calendar-card-status">{status}</small>
      </span>
    </button>
  );
}

export function NotificationsPage({ api, profile, language, locale, onOpenMediaId, onOpenDevices, onUnreadChange }: {
  api: Accounts; profile: string; language: string; locale: string;
  onOpenMediaId: (id: string) => void; onOpenDevices: () => void;
  onUnreadChange?: (count: number) => void;
}) {
  const [payload, setPayload] = useState<NotificationsPayload | null>(null);
  const [draft, setDraft] = useState<NotificationPreferences>({ enabled: true, newEpisodes: true, upcomingMovies: true, quietStart: null, quietEnd: null, utcOffsetMinutes: -new Date().getTimezoneOffset() });
  const [quietEnabled, setQuietEnabled] = useState(false);
  const [tab, setTab] = useState<"inbox" | "preferences">("inbox");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  useEffect(() => {
    const control = new AbortController();
    setLoading(true); setError("");
    api.notifications(profile, { language, locale }, control.signal).then((response) => {
      if (control.signal.aborted) return;
      if (!response || !Array.isArray(response.notifications)) throw new Error("Invalid notifications response");
      setPayload(response);
      setDraft({ ...response.preferences, utcOffsetMinutes: response.preferences.utcOffsetMinutes ?? -new Date().getTimezoneOffset() });
      setQuietEnabled(response.preferences.quietStart !== null && response.preferences.quietEnd !== null);
      setLoading(false);
    }).catch(() => {
      if (control.signal.aborted) return;
      setError(text(locale, "notifications.error", "Notifications are unavailable right now."));
      setLoading(false);
    });
    return () => control.abort();
  }, [api, profile, language, locale, retry]);
  useEffect(() => { onUnreadChange?.(payload?.unread ?? 0); }, [payload?.unread, onUnreadChange]);
  const reload = useCallback(() => setRetry((value) => value + 1), []);
  async function action(notification: NotificationItem, next: "read" | "unread" | "dismiss") {
    if (busy) return;
    setBusy(notification.id); setError("");
    try {
      await api.notificationAction(profile, notification.id, next);
      setPayload((current) => {
        if (!current) return current;
        if (next === "dismiss") {
          return { ...current, notifications: current.notifications.filter((item) => item.id !== notification.id), unread: Math.max(0, current.unread - (notification.read ? 0 : 1)) };
        }
        const wasUnread = !notification.read;
        const nowRead = next === "read";
        if (wasUnread === nowRead) return current;
        return { ...current, notifications: current.notifications.map((item) => item.id === notification.id ? { ...item, read: nowRead } : item), unread: Math.max(0, current.unread + (nowRead ? -1 : 1)) };
      });
    } catch { setError(text(locale, "notifications.error", "Notifications are unavailable right now.")); }
    finally { setBusy(""); }
  }
  async function markAll() {
    if (busy) return;
    setBusy("all"); setError("");
    try {
      await api.notificationReadAll(profile);
      setPayload((current) => current ? { ...current, unread: 0, notifications: current.notifications.map((item) => ({ ...item, read: true })) } : current);
    } catch { setError(text(locale, "notifications.error", "Notifications are unavailable right now.")); }
    finally { setBusy(""); }
  }
  async function savePreferences(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy("prefs"); setNotice(""); setError("");
    const start = Math.max(0, Math.min(23, Math.round(Number(draft.quietStart ?? 22))));
    const end = Math.max(0, Math.min(23, Math.round(Number(draft.quietEnd ?? 7))));
    const next: NotificationPreferences = {
      enabled: draft.enabled, newEpisodes: draft.newEpisodes, upcomingMovies: draft.upcomingMovies,
      quietStart: quietEnabled ? start : null, quietEnd: quietEnabled ? end : null,
      utcOffsetMinutes: Math.max(-840, Math.min(840, Math.round(Number(draft.utcOffsetMinutes) || 0))),
    };
    try {
      const saved = await api.setNotificationPreferences(profile, next);
      setDraft(saved.preferences);
      setQuietEnabled(saved.preferences.quietStart !== null && saved.preferences.quietEnd !== null);
      setPayload((current) => current ? { ...current, preferences: saved.preferences } : current);
      setNotice(text(locale, "notifications.prefSaved", "Preferences saved."));
    } catch { setError(text(locale, "notifications.error", "Notifications are unavailable right now.")); }
    finally { setBusy(""); }
  }
  const notifications = payload?.notifications ?? [];
  return (
    <div className="mv-page mv-notifications-page">
      <div className="mv-page-head"><div><span className="mv-eyebrow">Inbox</span><h1>{text(locale, "notifications.title", "Notifications")}</h1><p>{text(locale, "notifications.subtitle", "New episodes, releases and account activity for this profile.")}</p></div><div className="mv-page-head-actions"><span className={"mv-notif-unread" + ((payload?.unread ?? 0) === 0 ? " is-clear" : "")}>{payload?.unread ? text(locale, "notifications.unread", "{count} unread", { count: payload.unread }) : text(locale, "notifications.allRead", "All caught up")}</span>{payload?.quiet && <span className="mv-chip active">{text(locale, "notifications.quietActive", "Quiet hours active")}</span>}<button type="button" className="mv-btn compact" onClick={reload} disabled={loading || Boolean(busy)}>{text(locale, "notifications.refresh", "Refresh")}</button></div></div>
      <div className="mv-result-tabs mv-notif-tabs" role="tablist" aria-label={text(locale, "notifications.title", "Notifications")}>
        <button type="button" role="tab" aria-selected={tab === "inbox"} className={tab === "inbox" ? "active" : ""} onClick={() => setTab("inbox")}><BellIcon /> {text(locale, "notifications.inbox", "Inbox")}{payload?.unread ? " · " + payload.unread : ""}</button>
        <button type="button" role="tab" aria-selected={tab === "preferences"} className={tab === "preferences" ? "active" : ""} onClick={() => setTab("preferences")}>{text(locale, "notifications.preferences", "Preferences")}</button>
      </div>
      {error && <div className="mv-inline-error" role="alert">{error} <button type="button" className="mv-btn compact" onClick={reload}>{text(locale, "notifications.retry", "Retry")}</button></div>}
      {loading && !payload ? <div className="mv-inline-loading" role="status"><span className="mv-spinner" aria-hidden="true" /> {text(locale, "notifications.loading", "Loading notifications…")}</div> : null}
      {tab === "inbox" && payload && (
        <>
          <div className="mv-notif-actions"><button type="button" className="mv-btn compact" disabled={!payload.unread || Boolean(busy)} onClick={() => void markAll()}>{text(locale, "notifications.markAllRead", "Mark all read")}</button></div>
          {notifications.length === 0 ? <div className="mv-empty-compact"><div><h3>{text(locale, "notifications.empty", "No notifications yet.")}</h3><p>{text(locale, "notifications.emptyHint", "Saved titles, followed series and new device sign-ins will appear here.")}</p></div></div> : (
            <div className="mv-notif-list">{notifications.map((item) => {
              const kindKey = "notifications.kind." + item.kind;
              const kindFallback = item.kind === "security" ? "New device sign-in" : item.kind === "new_episode" ? "New episode" : item.kind === "season_premiere" ? "Season premiere" : item.kind === "watchlist_release" ? "Watchlist release" : item.kind === "upcoming_movie" ? "Upcoming movie" : item.kind === "app_update" ? "Application update" : item.kind.replace(/_/g, " ");
              const payloadData = item.payload || {};
              const title = payloadData.name || payloadData.title || text(locale, kindKey, kindFallback);
              const detail = item.kind === "security" ? text(locale, "notifications.securityDevice", "Device: {device}", { device: payloadData.device ?? "Unknown" }) : payloadData.season && payloadData.episode ? `S${payloadData.season} E${payloadData.episode}${payloadData.episodeName ? " · " + payloadData.episodeName : ""}` : payloadData.date || item.releaseDate;
              const canOpenMedia = Boolean(item.mediaId || payloadData.mediaId) && item.kind !== "security" && item.kind !== "app_update";
              return (
                <article key={item.id} className={"mv-notif-item" + (item.read ? "" : " unread")}>
                  <span className="mv-notif-kind">{text(locale, kindKey, kindFallback)}</span>
                  <div className="mv-notif-copy"><b>{title}</b>{detail && <small>{detail}</small>}<small className="mv-notif-date">{formatDateTime(locale, item.createdAt)}</small></div>
                  <div className="mv-notif-item-actions">
                    {canOpenMedia && <button type="button" className="mv-btn compact primary" onClick={() => onOpenMediaId(String(item.mediaId || payloadData.mediaId))}>{text(locale, "notifications.openTitle", "View details")}</button>}
                    {item.kind === "security" && <button type="button" className="mv-btn compact" onClick={onOpenDevices}>{text(locale, "notifications.manageDevices", "Manage devices")}</button>}
                    <button type="button" className="mv-btn compact ghost" disabled={busy === item.id} onClick={() => void action(item, item.read ? "unread" : "read")}>{item.read ? text(locale, "notifications.markUnread", "Mark unread") : text(locale, "notifications.markRead", "Mark read")}</button>
                    <button type="button" className="mv-btn compact ghost" disabled={busy === item.id} onClick={() => void action(item, "dismiss")}>{text(locale, "notifications.dismiss", "Dismiss")}</button>
                  </div>
                </article>
              );
            })}</div>
          )}
        </>
      )}
      {tab === "preferences" && (
        <form className="mv-notif-preferences mv-section" onSubmit={(event) => void savePreferences(event)}>
          <div className="mv-section-head"><div><h2>{text(locale, "notifications.prefTitle", "Notification preferences")}</h2><p className="mv-muted">{draft.enabled ? text(locale, "notifications.subtitle", "New episodes, releases and account activity for this profile.") : text(locale, "notifications.prefDisabledHint", "Notifications are disabled; existing items remain in the inbox.")}</p></div></div>
          <label className="mv-switch-row"><span>{text(locale, "notifications.prefEnabled", "Enable in-app notifications")}</span><input type="checkbox" checked={draft.enabled} onChange={(event) => setDraft((current) => ({ ...current, enabled: event.currentTarget.checked }))} /></label>
          <label className="mv-switch-row"><span>{text(locale, "notifications.prefNewEpisodes", "New episodes")}</span><input type="checkbox" checked={draft.newEpisodes} onChange={(event) => setDraft((current) => ({ ...current, newEpisodes: event.currentTarget.checked }))} /></label>
          <label className="mv-switch-row"><span>{text(locale, "notifications.prefUpcomingMovies", "Upcoming movies and watchlist releases")}</span><input type="checkbox" checked={draft.upcomingMovies} onChange={(event) => setDraft((current) => ({ ...current, upcomingMovies: event.currentTarget.checked }))} /></label>
          <div className="mv-notif-quiet">
            <label className="mv-switch-row"><span>{text(locale, "notifications.prefQuiet", "Quiet hours")}</span><input type="checkbox" checked={quietEnabled} onChange={(event) => { const checked = event.currentTarget.checked; setQuietEnabled(checked); if (checked) setDraft((current) => ({ ...current, quietStart: current.quietStart ?? 22, quietEnd: current.quietEnd ?? 7 })); }} /></label>
            {quietEnabled && <div className="mv-notif-quiet-times">
              <label className="mv-field">{text(locale, "notifications.prefQuietStart", "Quiet start hour")}<input type="number" min={0} max={23} value={draft.quietStart ?? 22} onChange={(event) => setDraft((current) => ({ ...current, quietStart: Math.max(0, Math.min(23, Number(event.currentTarget.value) || 0)) }))} /></label>
              <label className="mv-field">{text(locale, "notifications.prefQuietEnd", "Quiet end hour")}<input type="number" min={0} max={23} value={draft.quietEnd ?? 7} onChange={(event) => setDraft((current) => ({ ...current, quietEnd: Math.max(0, Math.min(23, Number(event.currentTarget.value) || 0)) }))} /></label>
            </div>}
            <p className="mv-muted">{text(locale, "notifications.prefQuietHint", "Quiet hours pause new in-app notifications. Use hours 0–23.")}</p>
            <div className="mv-notif-quiet-offset">
              <label className="mv-field">{text(locale, "notifications.prefTimezone", "UTC offset (minutes)")}<input type="number" min={-840} max={840} value={draft.utcOffsetMinutes} onChange={(event) => setDraft((current) => ({ ...current, utcOffsetMinutes: Math.max(-840, Math.min(840, Number(event.currentTarget.value) || 0)) }))} /></label>
              <button type="button" className="mv-btn compact" onClick={() => setDraft((current) => ({ ...current, utcOffsetMinutes: -new Date().getTimezoneOffset() }))}>{text(locale, "notifications.prefTimezoneHint", "Device offset: {minutes} minutes", { minutes: -new Date().getTimezoneOffset() })}</button>
            </div>
          </div>
          {notice && <p className="mv-auth-info" role="status">{notice}</p>}
          <div className="mv-actions"><button type="submit" className="mv-btn primary" disabled={Boolean(busy)}>{text(locale, "notifications.prefSave", "Save preferences")}</button></div>
        </form>
      )}
    </div>
  );
}
