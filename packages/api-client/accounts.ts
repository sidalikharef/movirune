export type Preferences = {
  language: string;
  audio: string;
  subtitles: string;
  autoplay: boolean;
  hidden: string[];
  sourceSort?: "best" | "name" | "provider";
  interfaceLanguage?: string;
  preferredGenres?: string[];
  preferredLanguages?: string[];
  region?: string;
  rewatch?: boolean;
};
export type Progress = {
  position: number;
  duration: number;
  completed: boolean;
  series?: string;
};
export type CollectionPayload = { name: string; items: string[] };
export type RecordKind = "watchlist" | "favorite" | "collection" | "preferences" | "progress";
export type Entry = {
  item: string;
  kind: RecordKind;
  value: true | Preferences | Progress | CollectionPayload | null;
  revision: number;
  updated: string;
};
export type Change = {
  key: string;
  base: number;
  item: string;
  kind: RecordKind;
  delete?: boolean;
  preferences?: Preferences;
  collection?: CollectionPayload;
} & Partial<Progress>;
export type Profile = {
  id: string;
  name: string;
  avatar: string;
  locked: boolean;
  max_age: number;
  system_kind?: "" | "kids";
};
export type DeviceSession = { id: string; device: string; expires_at: string; last_active_at?: string };
export type ConnectTrack = { id: number; label: string; selected?: boolean };
export type ConnectCapabilities = {
  play: boolean; pause: boolean; resume: boolean; stop: boolean; seek: boolean;
  volume: boolean; mute: boolean; nextEpisode: boolean; previousEpisode: boolean;
  audioTracks: boolean; subtitleTracks: boolean; handoff: boolean;
};
export type ConnectPlayback = {
  item?: string; mediaType?: "movie" | "series" | "episode" | "live";
  title?: string; subtitle?: string; season?: number; episode?: number;
  episodeTitle?: string; poster?: string; backdrop?: string;
  state: "idle" | "loading" | "playing" | "paused" | "buffering" | "ended" | "error";
  position: number; duration: number; volume: number; muted: boolean;
  audioTracks?: ConnectTrack[]; subtitleTracks?: ConnectTrack[];
};
export type ConnectController = { id: string; device: string; attachedAt: string; expiresAt: string };
export type ConnectDevice = {
  id: string; device: string; isCurrent: boolean; remoteEnabled: boolean; online: boolean;
  profileId?: string; capabilities: ConnectCapabilities; playback?: ConnectPlayback;
  activeControllers: number; lastSeenAt?: string; presenceExpiresAt?: string; expiresAt: string;
};
export type ConnectCommandType = "play" | "pause" | "resume" | "stop" | "seek" | "volume" | "mute" | "next_episode" | "previous_episode" | "audio_track" | "subtitle_track";
export type HandoffPreferences = { audioLanguage?: string; subtitleLanguage?: string; audioTrack?: number; subtitleTrack?: number; playbackRate?: number };
export type HandoffIntent = {
  item: string; mediaType: "movie" | "series" | "episode"; season?: number; episode?: number;
  position: number; duration?: number; confirmed: true; preferences?: HandoffPreferences;
};
export type HandoffView = {
  id: string; status: "pending" | "accepted" | "rejected" | "failed" | "started" | "expired" | "cancelled";
  error?: string; initiatorSessionId: string; sourceSessionId: string; sourceDevice: string;
  targetSessionId: string; targetDevice: string; profileId: string; intent: HandoffIntent;
  checkpointRevision?: number; createdAt: string; updatedAt: string; respondedAt?: string; startedAt?: string; expiresAt: string;
};
export type ConnectCommandRequest = {
  id: string; sequence: number; type: ConnectCommandType;
  position?: number; volume?: number; muted?: boolean; track?: number;
};
export type ConnectCommand = ConnectCommandRequest & {
  status?: "pending" | "delivered" | "completed" | "failed" | "expired" | "cancelled";
  error?: string; controller?: { id: string; device: string };
  createdAt?: string; deliveredAt?: string; ackedAt?: string; expiresAt?: string;
  idempotent?: boolean;
};
export type HouseholdRole = "owner" | "admin" | "member";
export type HouseholdSummary = {
  id: string; name: string; role: HouseholdRole; memberCount: number;
  collectionCount: number; createdAt: string; updatedAt: string;
};
export type HouseholdMember = { accountId: string; displayName: string; role: HouseholdRole; joinedAt: string };
export type HouseholdInvite = { id: string; role: "admin" | "member"; status: string; direct: boolean; expiresAt: string; createdAt: string };
export type HouseholdDetail = {
  id: string; name: string; role: HouseholdRole; displayName: string; memberCount: number;
  members: HouseholdMember[]; invites: HouseholdInvite[]; createdAt: string; updatedAt: string;
};
export type HouseholdInvitation = { id: string; householdId: string; householdName: string; role: "admin" | "member"; expiresAt: string; createdAt: string };
export type HouseholdCollectionKind = "movie_night" | "family_favorites" | "weekend_watchlist" | "anime_club" | "custom";
export type HouseholdCollectionSummary = {
  id: string; name: string; kind: HouseholdCollectionKind; description: string;
  createdBy: { accountId: string; displayName: string }; itemCount: number;
  revision: number; updatedAt: string;
};
export type HouseholdCollectionItem = {
  item: string; position: number; note: string;
  addedBy: { accountId: string; displayName: string };
  noteBy?: { accountId: string; displayName: string };
  addedAt: string; updatedAt: string;
};
export type HouseholdCollectionDetail = {
  id: string; name: string; kind: HouseholdCollectionKind; description: string;
  revision: number; createdBy: { accountId: string; displayName: string };
  items: HouseholdCollectionItem[]; itemCount: number;
};
export type HouseholdNightSuggestion = {
  item: string; collectionId: string; collectionName: string; note: string;
  addedBy: string; reason: string;
};
export type Installation = { installed: boolean; enabled: boolean };
export type SeriesInfo = {
  id: number;
  name: string;
  language: string;
  premiered: string;
  genres: string[];
};
type Tokens = { access: string; refresh: string };
export class AccountError extends Error {
  constructor(public status: number, public code?: string) {
    super(code || "Account request failed");
  }
}

/** One browser session. Credentials are never serialized to storage. */
export class Accounts {
  private tokens?: Tokens;
  private refreshing?: Promise<void>;
  constructor(
    readonly origin: string,
    private readonly native?: (
      path: string,
      body: unknown,
      method: string,
      signal?: AbortSignal,
    ) => Promise<unknown>,
  ) {
    const url = new URL(origin);
    if (
      origin !== url.origin ||
      !(
        url.protocol === "https:" ||
        (url.protocol === "http:" &&
          ["127.0.0.1", "localhost"].includes(url.hostname))
      )
    )
      throw Error("Invalid API origin");
  }
  private async request<T>(
    path: string,
    body?: unknown,
    method = body ? "POST" : "GET",
    retry = true,
    signal?: AbortSignal,
  ): Promise<T> {
    if (this.native)
      return (await this.native(path, body, method, signal)) as T;
    const before = this.tokens;
    const response = await fetch(this.origin + "/v1/" + path, {
      method,
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(10000)])
        : AbortSignal.timeout(10000),
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(before ? { Authorization: "Bearer " + before.access } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (
      response.status === 401 &&
      before &&
      retry &&
      path !== "refresh" &&
      path !== "password" &&
      !path.endsWith("/unlock")
    ) {
      if (this.tokens === before) {
        this.refreshing ??= this.request<Tokens>(
          "refresh",
          { refresh: before.refresh },
          "POST",
          false,
        )
          .then((pair) => {
            if (this.tokens === before) this.tokens = pair;
          })
          .finally(() => {
            this.refreshing = undefined;
          });
        await this.refreshing;
      }
      if (this.tokens) return this.request(path, body, method, false, signal);
    }
    if (!response.ok) {
      let code: string | undefined;
      try {
        const payload = await response.clone().json();
        if (typeof payload?.error === "string") code = payload.error;
      } catch { /* non-JSON error body */ }
      throw new AccountError(response.status, code);
    }
    return response.json();
  }
  async signIn(
    action: "login" | "register",
    email: string,
    password: string,
    options: { name?: string; acceptTerms?: boolean; device?: string } = {},
  ) {
    const body = {
      email,
      password,
      device: options.device ?? (this.native ? "Linux desktop" : "Browser"),
      ...(action === "register"
        ? { name: (options.name ?? "").trim(), acceptTerms: Boolean(options.acceptTerms) }
        : {}),
    };
    if (this.native) {
      await this.native(action, body, "POST");
      return;
    }
    this.tokens = await this.request<Tokens>(action, body);
  }
  async logout() {
    try {
      await this.request("logout", {});
    } finally {
      this.tokens = undefined;
    }
  }
  requestPasswordRecovery(email: string) {
    return this.request<{ ok: boolean; deliveryAvailable: boolean }>("recovery/start", { email });
  }
  completePasswordRecovery(token: string, password: string) {
    return this.request<{ ok: boolean }>("recovery/complete", { token, password });
  }
  me() {
    return this.request<{
      account: string;
      session: string;
      verified: boolean;
      email: string;
    }>("me");
  }
  sessions() {
    return this.request<DeviceSession[]>("sessions");
  }
  revoke(id: string) {
    return this.request(
      "sessions/" + encodeURIComponent(id),
      undefined,
      "DELETE",
    );
  }
  renameSession(id: string, device: string) {
    return this.request<{ ok: boolean; device: string }>(
      "sessions/" + encodeURIComponent(id),
      { device },
      "PUT",
    );
  }
  connectDevices() {
    return this.request<{ devices: ConnectDevice[]; serverTime: string }>("connect/devices");
  }
  connectSettings(remoteEnabled: boolean) {
    return this.request<{ remoteEnabled: boolean; updatedAt: string }>("connect/settings", { remoteEnabled }, "PUT");
  }
  connectPresence(body: { profileId?: string; capabilities: ConnectCapabilities; playback: ConnectPlayback }) {
    return this.request<{ remoteEnabled: boolean; heartbeatIntervalSeconds: number; presenceTimeoutSeconds: number; controllers: ConnectController[] }>("connect/presence", body, "PUT");
  }
  connectPoll() {
    return this.request<{ commands: ConnectCommand[]; controllers: ConnectController[] }>("connect/poll", {}, "POST");
  }
  connectAck(id: string, status: "completed" | "failed", error?: string) {
    return this.request<{ id: string; status: string; error?: string; ackedAt?: string }>("connect/commands/" + encodeURIComponent(id) + "/ack", { status, ...(error ? { error } : {}) }, "POST");
  }
  connectAttach(id: string) {
    return this.request<{ attached: boolean; device: ConnectDevice; nextSequence: number }>("connect/devices/" + encodeURIComponent(id) + "/attach", {}, "POST");
  }
  connectDetach(id: string) {
    return this.request<{ ok: boolean }>("connect/devices/" + encodeURIComponent(id) + "/attach", undefined, "DELETE");
  }
  connectCommand(id: string, command: ConnectCommandRequest) {
    return this.request<ConnectCommand>("connect/devices/" + encodeURIComponent(id) + "/commands", command, "POST");
  }
  connectCommandStatus(id: string, commandId: string) {
    return this.request<ConnectCommand>("connect/devices/" + encodeURIComponent(id) + "/commands/" + encodeURIComponent(commandId));
  }
  households() {
    return this.request<{ households: HouseholdSummary[] }>("households");
  }
  createHousehold(name: string, displayName?: string) {
    return this.request<{ id: string; name: string; role: HouseholdRole; createdAt: string }>("households", { name, ...(displayName ? { displayName } : {}) });
  }
  household(id: string) {
    return this.request<HouseholdDetail>("households/" + encodeURIComponent(id));
  }
  updateHousehold(id: string, name: string) {
    return this.request<{ id: string; name: string }>("households/" + encodeURIComponent(id), { name }, "PUT");
  }
  deleteHousehold(id: string) {
    return this.request("households/" + encodeURIComponent(id), undefined, "DELETE");
  }
  leaveHousehold(id: string) {
    return this.request("households/" + encodeURIComponent(id) + "/leave", {}, "POST");
  }
  createHouseholdInvite(id: string, options: { email?: string; role?: "admin" | "member"; expiresInHours?: number } = {}) {
    return this.request<{ id: string; code: string; role: string; expiresAt: string }>("households/" + encodeURIComponent(id) + "/invites", options, "POST");
  }
  revokeHouseholdInvite(id: string, invite: string) {
    return this.request("households/" + encodeURIComponent(id) + "/invites/" + encodeURIComponent(invite), undefined, "DELETE");
  }
  householdInvitations() {
    return this.request<{ invitations: HouseholdInvitation[] }>("invitations");
  }
  acceptHouseholdInvitation(invite: string, displayName?: string) {
    return this.request<{ ok: boolean; householdId: string; role: string }>("invitations/" + encodeURIComponent(invite) + "/accept", { ...(displayName ? { displayName } : {}) }, "POST");
  }
  declineHouseholdInvitation(invite: string) {
    return this.request("invitations/" + encodeURIComponent(invite) + "/decline", {}, "POST");
  }
  joinHousehold(code: string, displayName?: string) {
    return this.request<{ ok: boolean; householdId: string; householdName: string; role: string }>("households/join", { code, ...(displayName ? { displayName } : {}) }, "POST");
  }
  setHouseholdMemberRole(id: string, member: string, role: "admin" | "member") {
    return this.request("households/" + encodeURIComponent(id) + "/members/" + encodeURIComponent(member), { role }, "PUT");
  }
  removeHouseholdMember(id: string, member: string) {
    return this.request("households/" + encodeURIComponent(id) + "/members/" + encodeURIComponent(member), undefined, "DELETE");
  }
  householdCollections(id: string) {
    return this.request<{ collections: HouseholdCollectionSummary[] }>("households/" + encodeURIComponent(id) + "/collections");
  }
  createHouseholdCollection(id: string, body: { name: string; kind?: HouseholdCollectionKind; description?: string }) {
    return this.request<{ id: string; name: string; revision: number }>("households/" + encodeURIComponent(id) + "/collections", body);
  }
  householdCollection(id: string, collection: string) {
    return this.request<HouseholdCollectionDetail>("households/" + encodeURIComponent(id) + "/collections/" + encodeURIComponent(collection));
  }
  updateHouseholdCollection(id: string, collection: string, body: { name: string; kind?: HouseholdCollectionKind; description?: string }) {
    return this.request("households/" + encodeURIComponent(id) + "/collections/" + encodeURIComponent(collection), body, "PUT");
  }
  deleteHouseholdCollection(id: string, collection: string) {
    return this.request("households/" + encodeURIComponent(id) + "/collections/" + encodeURIComponent(collection), undefined, "DELETE");
  }
  addHouseholdCollectionItem(id: string, collection: string, item: string, note = "") {
    return this.request<{ revision: number; position: number }>("households/" + encodeURIComponent(id) + "/collections/" + encodeURIComponent(collection) + "/items", { item, note }, "POST");
  }
  updateHouseholdCollectionItem(id: string, collection: string, item: string, note: string) {
    return this.request<{ revision: number }>("households/" + encodeURIComponent(id) + "/collections/" + encodeURIComponent(collection) + "/items/" + encodeURIComponent(item), { note }, "PUT");
  }
  removeHouseholdCollectionItem(id: string, collection: string, item: string) {
    return this.request<{ revision: number }>("households/" + encodeURIComponent(id) + "/collections/" + encodeURIComponent(collection) + "/items/" + encodeURIComponent(item), undefined, "DELETE");
  }
  reorderHouseholdCollection(id: string, collection: string, items: string[], revision?: number) {
    return this.request<{ revision: number }>("households/" + encodeURIComponent(id) + "/collections/" + encodeURIComponent(collection) + "/order", { items, ...(revision === undefined ? {} : { revision }) }, "PUT");
  }
  copyHouseholdCollection(id: string, collection: string, profile: string) {
    return this.request<{ ok: boolean; profile: string; item: string; name: string; itemCount: number; revision: number }>("households/" + encodeURIComponent(id) + "/collections/" + encodeURIComponent(collection) + "/copy", { profile }, "POST");
  }
  householdMovieNight(id: string, collectionIds?: string[], limit = 4) {
    return this.request<{ suggestions: HouseholdNightSuggestion[]; source: string; generatedAt: string }>("households/" + encodeURIComponent(id) + "/movie-night", { ...(collectionIds ? { collectionIds } : {}), limit }, "POST");
  }
  connectCreateHandoff(body: { id: string; targetSessionId: string; sourceSessionId: string; profileId: string; intent: HandoffIntent }) {
    return this.request<HandoffView>("connect/handoffs", body);
  }
  connectHandoffPoll() {
    return this.request<{ incoming: HandoffView[]; outgoing: HandoffView[] }>("connect/handoffs/poll", {}, "POST");
  }
  connectHandoff(id: string) {
    return this.request<HandoffView>("connect/handoffs/" + encodeURIComponent(id));
  }
  connectAcceptHandoff(id: string) {
    return this.request<HandoffView>("connect/handoffs/" + encodeURIComponent(id) + "/accept", {}, "POST");
  }
  connectRejectHandoff(id: string, reason = "rejected") {
    return this.request<HandoffView>("connect/handoffs/" + encodeURIComponent(id) + "/reject", { reason }, "POST");
  }
  connectHandoffStarted(id: string, checkpointRevision?: number) {
    return this.request<HandoffView>("connect/handoffs/" + encodeURIComponent(id) + "/started", checkpointRevision === undefined ? {} : { checkpointRevision }, "POST");
  }
  connectHandoffFailed(id: string, reason: string) {
    return this.request<HandoffView>("connect/handoffs/" + encodeURIComponent(id) + "/failed", { reason }, "POST");
  }
  connectCancelHandoff(id: string) {
    return this.request<HandoffView>("connect/handoffs/" + encodeURIComponent(id) + "/cancel", {}, "POST");
  }
  community<T>(
    id: string,
    body: {
      action: string;
      url?: string;
      id?: string;
      type?: string;
      catalog?: string;
      manifest?: ManifestInfo;
    },
  ) {
    return this.request<T>(
      "profiles/" + encodeURIComponent(id) + "/community",
      body,
    );
  }
  private addon(id: string) {
    return "profiles/" + encodeURIComponent(id) + "/addons/tvmaze";
  }
  installation(id: string) {
    return this.request<Installation>(this.addon(id));
  }
  configure(id: string, enabled: boolean | null) {
    return enabled === null
      ? this.request<Installation>(this.addon(id), undefined, "DELETE")
      : this.request<Installation>(this.addon(id), { enabled }, "PUT");
  }
  findSeries(id: string, query: string) {
    return this.request<SeriesInfo[]>(this.addon(id) + "/search", { query });
  }
  providerRegistry(id: string) {
    return this.request<ProviderRegistry>("profiles/" + encodeURIComponent(id) + "/providers");
  }
  setProvider(id: string, provider: string, value: { enabled?: boolean; removed?: boolean }) {
    return this.request("profiles/" + encodeURIComponent(id) + "/providers", { provider, ...value });
  }
  async password(current: string, password: string) {
    await this.request("password", { current, password }, "PUT");
    this.tokens = undefined;
  }
  async deleteAccount(password: string, confirm = "DELETE") {
    await this.request("account", { password, confirm }, "DELETE");
    this.tokens = undefined;
  }
  edit(profile: Profile, name: string, pin?: string, avatar = profile.avatar, maxAge = profile.max_age) {
    return this.request(
      "profiles/" + encodeURIComponent(profile.id),
      { name, avatar, maxAge, ...(pin === undefined ? {} : { pin }) },
      "PUT",
    );
  }
  remove(id: string) {
    return this.request(
      "profiles/" + encodeURIComponent(id),
      undefined,
      "DELETE",
    );
  }
  discovery(id: string, request: Browse, signal: AbortSignal) {
    return this.request<Results>(
      "profiles/" + encodeURIComponent(id) + "/discovery",
      request,
      "POST",
      true,
      signal,
    );
  }
  publicDiscovery(request: Browse, signal?: AbortSignal) {
    return this.request<Results>("public/discovery", request, "POST", true, signal);
  }
  publicPerson(personId: string, signal?: AbortSignal) {
    return this.request<PersonDetails>("public/person/" + encodeURIComponent(personId), undefined, "GET", true, signal);
  }
  publicPersonSearch(query: string, language: string, page: number, signal?: AbortSignal) {
    return this.request<PersonSearchResult[]>("public/person-search", { query, language, page }, "POST", true, signal);
  }
  person(id: string, personId: string, signal?: AbortSignal) {
    return this.request<PersonDetails>(
      "profiles/" + encodeURIComponent(id) + "/person/" + encodeURIComponent(personId),
      undefined,
      "GET",
      true,
      signal,
    );
  }
  streams(id: string, type: "movie" | "series", item: string) {
    return this.request<ResolvedSource[]>(
      "profiles/" + encodeURIComponent(id) + "/community",
      { action: "streams", type, id: item },
    );
  }
  nights(id: string, body: NightRequestPayload, options: { language?: string; locale?: string } = {}, signal?: AbortSignal) {
    const query = new URLSearchParams();
    if (options.language) query.set("language", options.language);
    if (options.locale) query.set("locale", options.locale);
    const suffix = query.toString();
    return this.request<NightsPayload>("profiles/" + encodeURIComponent(id) + "/nights" + (suffix ? "?" + suffix : ""), body, "POST", true, signal);
  }
  franchise(id: string, collectionId: number | string, options: { language?: string } = {}, signal?: AbortSignal) {
    const query = new URLSearchParams();
    if (options.language) query.set("language", options.language);
    const suffix = query.toString();
    return this.request<FranchisePayload>("profiles/" + encodeURIComponent(id) + "/franchise/" + encodeURIComponent(String(collectionId)) + (suffix ? "?" + suffix : ""), undefined, "GET", true, signal);
  }
  publicFranchise(collectionId: number | string, options: { language?: string } = {}, signal?: AbortSignal) {
    const query = new URLSearchParams();
    if (options.language) query.set("language", options.language);
    const suffix = query.toString();
    return this.request<FranchisePayload>("public/franchise/" + encodeURIComponent(String(collectionId)) + (suffix ? "?" + suffix : ""), undefined, "GET", true, signal);
  }
  home(id: string, options: { language?: string; locale?: string; shelf?: string; page?: number } = {}, signal?: AbortSignal) {
    const query = new URLSearchParams();
    if (options.language) query.set("language", options.language);
    if (options.locale) query.set("locale", options.locale);
    if (options.shelf) query.set("shelf", options.shelf);
    if (options.page && options.page > 1) query.set("page", String(options.page));
    const suffix = query.toString();
    return this.request<HomePayload>("profiles/" + encodeURIComponent(id) + "/home" + (suffix ? "?" + suffix : ""), undefined, "GET", true, signal);
  }
  homeShelf(id: string, shelf: string, options: { language?: string; locale?: string; page?: number } = {}, signal?: AbortSignal) {
    const query = new URLSearchParams({ shelf });
    if (options.language) query.set("language", options.language);
    if (options.locale) query.set("locale", options.locale);
    if (options.page && options.page > 1) query.set("page", String(options.page));
    return this.request<ShelfPayloadResponse>("profiles/" + encodeURIComponent(id) + "/home?" + query.toString(), undefined, "GET", true, signal);
  }
  recommendations(id: string, options: { language?: string; locale?: string; cursor?: string; kind?: "movie" | "tv" | "anime" } = {}, signal?: AbortSignal) {
    const query = new URLSearchParams();
    if (options.language) query.set("language", options.language);
    if (options.locale) query.set("locale", options.locale);
    if (options.cursor) query.set("cursor", options.cursor);
    if (options.kind) query.set("kind", options.kind);
    const suffix = query.toString();
    return this.request<RecommendationsPayload>("profiles/" + encodeURIComponent(id) + "/recommendations" + (suffix ? "?" + suffix : ""), undefined, "GET", true, signal);
  }
  upcoming(id: string, options: { language?: string; locale?: string } = {}, signal?: AbortSignal) {
    const query = new URLSearchParams();
    if (options.language) query.set("language", options.language);
    if (options.locale) query.set("locale", options.locale);
    const suffix = query.toString();
    return this.request<HomeShelvesPayload>("profiles/" + encodeURIComponent(id) + "/upcoming" + (suffix ? "?" + suffix : ""), undefined, "GET", true, signal);
  }
  calendar(id: string, options: { from?: string; to?: string; language?: string; locale?: string } = {}, signal?: AbortSignal) {
    const query = new URLSearchParams();
    if (options.from) query.set("from", options.from);
    if (options.to) query.set("to", options.to);
    if (options.language) query.set("language", options.language);
    if (options.locale) query.set("locale", options.locale);
    const suffix = query.toString();
    return this.request<CalendarPayload>("profiles/" + encodeURIComponent(id) + "/calendar" + (suffix ? "?" + suffix : ""), undefined, "GET", true, signal);
  }
  notifications(id: string, options: { language?: string; locale?: string } = {}, signal?: AbortSignal) {
    const query = new URLSearchParams();
    if (options.language) query.set("language", options.language);
    if (options.locale) query.set("locale", options.locale);
    const suffix = query.toString();
    return this.request<NotificationsPayload>("profiles/" + encodeURIComponent(id) + "/notifications" + (suffix ? "?" + suffix : ""), undefined, "GET", true, signal);
  }
  notificationPreferences(id: string, signal?: AbortSignal) {
    return this.request<{ preferences: NotificationPreferences; revision: number }>("profiles/" + encodeURIComponent(id) + "/notifications/preferences", undefined, "GET", true, signal);
  }
  setNotificationPreferences(id: string, preferences: NotificationPreferences, signal?: AbortSignal) {
    return this.request<{ preferences: NotificationPreferences; revision: number }>("profiles/" + encodeURIComponent(id) + "/notifications/preferences", preferences, "PUT", true, signal);
  }
  notificationAction(id: string, notificationId: string, action: "read" | "unread" | "dismiss", signal?: AbortSignal) {
    return this.request<{ ok: boolean }>("profiles/" + encodeURIComponent(id) + "/notifications/" + encodeURIComponent(notificationId), { action }, "POST", true, signal);
  }
  notificationReadAll(id: string, signal?: AbortSignal) {
    return this.request<{ ok: boolean; read: number }>("profiles/" + encodeURIComponent(id) + "/notifications/read-all", {}, "POST", true, signal);
  }
  recordActivity(id: string, update: ActivityUpdate) {
    return this.request<{ recorded: boolean; watchedSeconds: number; completed: boolean }>("profiles/" + encodeURIComponent(id) + "/activity", update, "POST", true);
  }
  activitySummary(id: string, timezoneOffsetMinutes = -new Date().getTimezoneOffset(), signal?: AbortSignal) {
    return this.request<ActivitySummary>("profiles/" + encodeURIComponent(id) + "/activity/summary?timezoneOffsetMinutes=" + encodeURIComponent(String(timezoneOffsetMinutes)), undefined, "GET", true, signal);
  }
  activityPreferences(id: string, signal?: AbortSignal) {
    return this.request<{ enabled: boolean }>("profiles/" + encodeURIComponent(id) + "/activity/preferences", undefined, "GET", true, signal);
  }
  setActivityPreferences(id: string, enabled: boolean) {
    return this.request<{ enabled: boolean }>("profiles/" + encodeURIComponent(id) + "/activity/preferences", { enabled }, "PUT", true);
  }
  clearActivity(id: string) {
    return this.request<{ ok: boolean; deleted: number }>("profiles/" + encodeURIComponent(id) + "/activity", undefined, "DELETE", true);
  }
  discoverCollections(id: string, options: { locale?: string } = {}, signal?: AbortSignal) {
    const query = new URLSearchParams();
    if (options.locale) query.set("locale", options.locale);
    const suffix = query.toString();
    return this.request<CollectionsPayload>("profiles/" + encodeURIComponent(id) + "/discover/collections" + (suffix ? "?" + suffix : ""), undefined, "GET", true, signal);
  }
  recommendationFeedback(id: string, signal?: AbortSignal) {
    return this.request<{ feedback: Record<string, string>; revision: number }>("profiles/" + encodeURIComponent(id) + "/recommendations/feedback", undefined, "GET", true, signal);
  }
  sendRecommendationFeedback(id: string, body: { item: string; signal: "like" | "dislike" | "not_interested" | "hide" } | { reset: true }, signal?: AbortSignal) {
    return this.request<{ ok: boolean; revision: number }>("profiles/" + encodeURIComponent(id) + "/recommendations/feedback", body, "POST", true, signal);
  }
  people(id: string, body: { query?: string; page?: number; language?: string } = {}, signal?: AbortSignal) {
    return this.request<PersonSearchResult[]>("profiles/" + encodeURIComponent(id) + "/people", body, "POST", true, signal);
  }
  profiles() {
    return this.request<Profile[]>("profiles");
  }
  create(name: string, pin: string, avatar = "orbit") {
    return this.request<{ id: string }>("profiles", {
      name,
      pin,
      avatar,
      maxAge: 18,
    });
  }
  unlock(id: string, pin: string) {
    return this.request("profiles/" + encodeURIComponent(id) + "/unlock", {
      pin,
    });
  }
  parental(id: string, password: string) {
    return this.request<{ ok: boolean }>("profiles/" + encodeURIComponent(id) + "/parental", { password });
  }
  pull(id: string, after: number) {
    return this.request<{ entries: Entry[]; more: boolean; cursor: number }>(
      "profiles/" + encodeURIComponent(id) + "/sync?after=" + after,
    );
  }
  push(id: string, changes: Change[]) {
    return this.request<{ revisions: number[] }>(
      "profiles/" + encodeURIComponent(id) + "/sync",
      { changes },
    );
  }
}

export type Browse = {
  kind: "tv" | "movie";
  feed:
    | "popular"
    | "trending"
    | "trending_day"
    | "recent"
    | "upcoming"
    | "filter"
    | "search"
    | "details";
  page: number;
  id?: number;
  season?: number;
  query?: string;
  genre?: number;
  genres?: number[];
  year?: number;
  language?: string;
  originalLanguage?: string;
  sort?: "recommended" | "popularity.desc" | "popularity.asc" | "vote_average.desc" | "primary_release_date.desc" | "primary_release_date.asc" | "first_air_date.desc" | "first_air_date.asc" | "release_date.desc";
  status?: number;
  voteMin?: number;
  voteCountMax?: number;
  ratingMin?: number;
  ratingMax?: number;
  runtimeMin?: number;
  runtimeMax?: number;
  originCountry?: string;
  region?: string;
  from?: string;
  to?: string;
  extraGenre?: number;
};
export type RecommendationReasonPayload = { key: string; value?: string };
export type ShelfProgressPayload = {
  key: string;
  position: number;
  duration: number;
  completed: boolean;
  series?: string;
  season?: number;
  episode?: number;
  episodeName?: string;
  episodeStill?: string;
  episodeDate?: string;
  runtime?: number;
};
export type ShelfPayload = {
  id: string;
  titleKey: string;
  title: string;
  type: "continue_watching" | "recommendation" | "upcoming_episodes" | "recent_episodes" | "list";
  reason?: RecommendationReasonPayload;
  items: MediaRecord[];
  itemReasons?: Record<string, RecommendationReasonPayload>;
  progress?: Record<string, ShelfProgressPayload>;
  pagination: { page: number; more: boolean; cursor?: string };
  refreshedAt: string;
};
export type ShelfDescriptorPayload = {
  id: string;
  titleKey: string;
  title: string;
  type: ShelfPayload["type"];
  reason?: RecommendationReasonPayload;
};
export type HomePayload = {
  profileRevision: number;
  locale: string;
  generatedAt: string;
  hero?: MediaRecord;
  heroReason?: RecommendationReasonPayload;
  featured: MediaRecord[];
  shelves: ShelfDescriptorPayload[];
  coldStart: boolean;
};
export type ShelfPayloadResponse = { shelf: ShelfPayload; profileRevision: number; locale: string; generatedAt: string };
export type HomeShelvesPayload = { shelves: ShelfPayload[]; profileRevision: number; locale: string; generatedAt: string };
export type RecommendationsPayload = {
  items: MediaRecord[];
  itemReasons?: Record<string, RecommendationReasonPayload>;
  nextCursor?: string;
  profileRevision: number;
  locale: string;
  generatedAt: string;
};
export type CollectionsPayload = {
  collections: Array<{ id: string; titleKey: string; title: string; descriptionKey?: string; query: Browse; extraQueries?: Browse[] }>;
  moods: Array<{ id: string; titleKey: string; title: string; descriptionKey?: string; query: Browse; extraQueries?: Browse[] }>;
  profileRevision: number;
  locale: string;
  generatedAt: string;
};
export type Chapter = {
  Name: string;
  Overview: string;
  Season: number;
  Number: number;
  ID: number;
  Runtime: number;
  Still?: string;
  Poster?: string;
  Date?: string;
  EpisodeCount?: number;
  Rating?: number;
};
export type Credit = { ID?: number; Name: string; Role: string; Profile?: string };
export type PersonCredit = {
  id: string;
  name: string;
  date: string;
  poster: string;
  backdrop: string;
  mediaType: "movie" | "tv";
  character?: string;
  job?: string;
  department?: string;
  language?: string;
  overview?: string;
  popularity: number;
  rating: number | null;
  anime?: boolean;
};
export type PersonSearchResult = {
  id: string;
  name: string;
  profile?: string;
  department?: string;
  knownFor?: string[];
};
export type PersonDetails = {
  id: string;
  name: string;
  biography: string;
  birthday?: string;
  deathday?: string;
  placeOfBirth?: string;
  knownForDepartment?: string;
  profile?: string;
  credits: PersonCredit[];
};
export type Trailer = { Name: string; Key: string; Site: string; Language?: string; Official?: boolean };
export type MediaRecord = {
  id: string;
  Name: string;
  OriginalTitle?: string | null;
  Anime?: boolean;
  Date: string;
  Language: string;
  Overview: string;
  Rating: number | null;
  Runtime: number;
  Poster: string;
  Backdrop: string;
  Logo?: string;
  IMDB?: string | null;
  Popularity?: number;
  Votes?: number;
  Status?: string;
  NextEpisode?: Chapter | null;
  LastEpisode?: Chapter | null;
  Collection?: { id: number; name: string; poster?: string; backdrop?: string } | null;
  Genres: string[] | null;
  Cast: Credit[] | null;
  Crew: string[] | null;
  CrewCredits?: Credit[] | null;
  Trailers?: Trailer[] | null;
  Seasons: Chapter[] | null;
  Episodes: Chapter[] | null;
  Related: MediaRecord[] | null;
};
export type Results = { Items: MediaRecord[]; More: boolean };
export interface ProviderConfigField {
  key: string;
  label: string;
  type: "text" | "url" | "number" | "boolean" | "select" | "multiselect" | "secret";
  description?: string;
  required?: boolean;
  secret?: boolean;
  options?: string[];
}
export type ManifestCatalogExtra = { name: string; isRequired?: boolean; options?: string[] };
export type ManifestCatalog = { id: string; type: string; name: string; extra?: ManifestCatalogExtra[] };
export type ManifestResourceSpec = { name: string; types?: string[]; idPrefixes?: string[] };
export interface ManifestInfo {
  id: string;
  name: string;
  description: string;
  version: string;
  manifestVersion?: number;
  author?: string;
  homepage?: string;
  logo?: string;
  background?: string;
  types: string[];
  resources: string[];
  unsupportedResources?: string[];
  resourceSpecs?: ManifestResourceSpec[];
  idPrefixes?: string[];
  catalogs: ManifestCatalog[] | null;
  addonCatalogs?: ManifestCatalog[] | null;
  permissions?: string[];
  platforms?: string[];
  configSchema?: ProviderConfigField[];
  needsConfig: boolean;
}
export interface CommunityEntry {
  manifest: ManifestInfo;
  origin: string;
  checked: string;
  enabled: boolean;
}
export type SourceAudioFlags = "sub" | "dub" | "dual" | "multi" | "original" | "subtitles";
export type ResolvedSource = {
  provider: string;
  name: string;
  url?: string;
  kind: "https" | "p2p" | "info" | "unsupported";
  detail?: string;
  providerId?: string;
  infoHash?: string;
  trackers?: string[];
  fileHint?: string;
  fileIdx?: number;
  resolution?: string;
  hdr?: string[];
  videoCodec?: string;
  audioCodec?: string;
  audioChannels?: string;
  size?: string;
  sizeBytes?: number;
  audioLanguages?: string[];
  subtitleLanguages?: string[];
  flags?: SourceAudioFlags[];
  metadataSource?: "provider" | "player";
  transport?: "progressive" | "hls" | "dash" | "p2p";
};

export type ProviderState = {
  id: string;
  name: string;
  kind: string;
  category: string;
  description: string;
  version: number;
  builtin: boolean;
  categories?: string[];
  enabled: boolean;
  installed: boolean;
  removed: boolean;
  source: string;
};

export type ProviderCategory = { id: string; label: string };
export type ProviderRegistry = { providers: ProviderState[]; categories: ProviderCategory[] };


export type NightRequestPayload = {
  mood?: string;
  genre?: number;
  originalLanguage?: string;
  maxRuntime?: number;
  context?: "alone" | "together" | "family";
  exclude?: string[];
  limit?: number;
  allowRelaxTime?: boolean;
};
export type NightCriteriaPayload = {
  mood?: string;
  moodTitle?: string;
  genre?: number;
  genreLabel?: string;
  originalLanguage?: string;
  maxRuntime?: number;
  context: "alone" | "together" | "family";
  limit: number;
};
export type NightsPayload = {
  suggestions: MediaRecord[];
  reasons?: Record<string, RecommendationReasonPayload>;
  criteria: NightCriteriaPayload;
  relaxed: boolean;
  relaxedReason?: string;
  profileRevision: number;
  locale: string;
  generatedAt: string;
};
export type FranchisePayload = {
  id: string;
  name: string;
  poster?: string;
  backdrop?: string;
  order: "release";
  parts: MediaRecord[];
  generatedAt: string;
};

export type CalendarEpisode = {
  Season: number;
  Number: number;
  Name?: string;
  Date?: string;
  Still?: string;
  Runtime?: number;
};
export type CalendarEvent = {
  id: string;
  kind: "new_episode" | "season_premiere" | "movie" | string;
  source: "series" | "watchlist" | string;
  date?: string;
  released: boolean;
  daysRemaining?: number;
  media: MediaRecord;
  episode?: CalendarEpisode;
};
export type CalendarPayload = {
  from: string;
  to: string;
  events: CalendarEvent[];
  profileRevision: number;
  generatedAt: string;
};
export type ActivityUpdate = {
  sessionKey: string;
  item: string;
  mediaKind: string;
  watchedSeconds: number;
  duration: number;
  completed: boolean;
};

export type ActivitySummaryItem = {
  item: string;
  mediaKind: string;
  seconds: number;
  weekSeconds: number;
  monthSeconds: number;
  yearSeconds: number;
  yearCompletedSessions: number;
  completedSessions: number;
  latestStartedAt: string;
};

export type ActivitySummary = {
  totalSeconds: number;
  weekSeconds: number;
  monthSeconds: number;
  yearSeconds: number;
  sessions: number;
  completedSessions: number;
  yearSessions: number;
  yearCompletedSessions: number;
  months: Array<{ month: string; seconds: number }>;
  streakDays: number;
  currentStreakDays: number;
  items: ActivitySummaryItem[];
  collectionEnabled: boolean;
  legacyIncluded: false;
  timezoneOffsetMinutes: number;
  generatedAt: string;
};

export type NotificationPreferences = {
  enabled: boolean;
  newEpisodes: boolean;
  upcomingMovies: boolean;
  quietStart: number | null;
  quietEnd: number | null;
  utcOffsetMinutes: number;
};
export type NotificationPayload = {
  mediaId?: string;
  name?: string;
  mediaType?: string;
  poster?: string;
  backdrop?: string;
  season?: number;
  episode?: number;
  episodeName?: string;
  date?: string;
  device?: string;
  session?: string;
  title?: string;
};
export type NotificationItem = {
  id: string;
  kind: "new_episode" | "season_premiere" | "upcoming_movie" | "watchlist_release" | "security" | "app_update" | string;
  item: string;
  mediaId: string | null;
  releaseDate: string;
  payload: NotificationPayload;
  createdAt: string;
  read: boolean;
};
export type NotificationsPayload = {
  notifications: NotificationItem[];
  unread: number;
  preferences: NotificationPreferences;
  quiet: boolean;
  profileRevision: number;
  locale: string;
  generatedAt: string;
};
