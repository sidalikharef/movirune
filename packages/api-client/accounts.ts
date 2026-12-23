export type Preferences = {
  language: string;
  audio: string;
  subtitles: string;
  autoplay: boolean;
  hidden: string[];
  sourceSort?: "best" | "name" | "provider";
  interfaceLanguage?: string;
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
export type DeviceSession = { id: string; device: string; expires_at: string };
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
  async signIn(action: "login" | "register", email: string, password: string) {
    if (this.native) {
      await this.native(
        action,
        { email, password, device: "Linux desktop" },
        "POST",
      );
      return;
    }
    this.tokens = await this.request<Tokens>(action, {
      email,
      password,
      device: "Browser",
    });
  }
  async logout() {
    try {
      await this.request("logout", {});
    } finally {
      this.tokens = undefined;
    }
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
  year?: number;
  language?: string;
  originalLanguage?: string;
  sort?: "popularity.desc" | "vote_average.desc" | "primary_release_date.desc" | "first_air_date.desc" | "release_date.desc";
  status?: number;
  voteMin?: number;
  from?: string;
  to?: string;
  extraGenre?: number;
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

