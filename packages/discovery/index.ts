export type Verification = never;

export type Chapter = {
  Name: string;
  Overview?: string;
  Season: number;
  Number: number;
  ID?: number;
  Runtime?: number;
  Still?: string;
  Poster?: string;
  Date?: string;
  EpisodeCount?: number;
  Rating?: number;
};

export type DiscoveryMedia = {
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
  Popularity?: number;
  Votes?: number;
  Status?: string;
  NextEpisode?: Chapter | null;
  LastEpisode?: Chapter | null;
  Collection?: CollectionRef | null;
  [key: string]: unknown;
};

export type CollectionRef = {
  id: number;
  name: string;
  poster?: string;
  backdrop?: string;
};

export type FranchisePart = DiscoveryMedia;
export type FranchiseResponse = {
  id: string;
  name: string;
  poster?: string;
  backdrop?: string;
  order: "release";
  parts: FranchisePart[];
  generatedAt: string;
};

export type RecommendationReason = { key: string; value?: string };

export type ShelfType = "continue_watching" | "recommendation" | "upcoming_episodes" | "recent_episodes" | "list";

export type ShelfProgress = {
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

export type ShelfPagination = { page: number; more: boolean; cursor?: string };

export type Shelf = {
  id: string;
  titleKey: string;
  title: string;
  type: ShelfType;
  reason?: RecommendationReason;
  items: DiscoveryMedia[];
  itemReasons?: Record<string, RecommendationReason>;
  progress?: Record<string, ShelfProgress>;
  pagination: ShelfPagination;
  refreshedAt: string;
};

export type ShelfDescriptor = {
  id: string;
  titleKey: string;
  title: string;
  type: ShelfType;
  reason?: RecommendationReason;
};

export type HomeResponse = {
  profileRevision: number;
  locale: string;
  generatedAt: string;
  hero?: DiscoveryMedia;
  heroReason?: RecommendationReason;
  featured: DiscoveryMedia[];
  shelves: ShelfDescriptor[];
  coldStart: boolean;
};

export type ShelfResponse = {
  shelf: Shelf;
  profileRevision: number;
  locale: string;
  generatedAt: string;
};

export type HomeShelvesResponse = {
  shelves: Shelf[];
  profileRevision: number;
  locale: string;
  generatedAt: string;
};

export type RecommendationsResponse = {
  items: DiscoveryMedia[];
  itemReasons?: Record<string, RecommendationReason>;
  nextCursor?: string;
  profileRevision: number;
  locale: string;
  generatedAt: string;
};

export type FeedbackSignal = "like" | "dislike" | "not_interested" | "hide";

export type FeedbackState = {
  feedback: Record<string, FeedbackSignal>;
  revision: number;
};

export type DiscoveryQuery = {
  kind: "movie" | "tv";
  feed: "popular" | "trending" | "trending_day" | "recent" | "upcoming" | "filter" | "search" | "details";
  page?: number;
  genre?: number;
  genres?: number[];
  year?: number;
  from?: string;
  to?: string;
  language?: string;
  originalLanguage?: string;
  runtimeMin?: number;
  runtimeMax?: number;
  ratingMin?: number;
  ratingMax?: number;
  voteMin?: number;
  voteCountMax?: number;
  sort?: "recommended" | "popularity.desc" | "popularity.asc" | "vote_average.desc" | "primary_release_date.desc" | "primary_release_date.asc" | "first_air_date.desc" | "first_air_date.asc" | "release_date.desc";
  status?: number;
  originCountry?: string;
  region?: string;
  query?: string;
  id?: number;
  season?: number;
};

export type DiscoveryDefinition = {
  id: string;
  titleKey: string;
  title: string;
  descriptionKey?: string;
  query: DiscoveryQuery;
  extraQueries?: DiscoveryQuery[];
};

export type CollectionsResponse = {
  collections: DiscoveryDefinition[];
  moods: DiscoveryDefinition[];
  profileRevision: number;
  locale: string;
  generatedAt: string;
};

export type PersonSummary = {
  id: string;
  name: string;
  profile?: string;
  department?: string;
  knownFor?: string[];
};

export * from "./filters";
export * from "./definitions";
export * from "./search";

export type NightContext = "alone" | "together" | "family";
export type NightRequest = {
  mood?: string;
  genre?: number;
  originalLanguage?: string;
  maxRuntime?: number;
  context?: NightContext;
  exclude?: string[];
  limit?: number;
  allowRelaxTime?: boolean;
};
export type NightCriteria = {
  mood?: string;
  moodTitle?: string;
  genre?: number;
  genreLabel?: string;
  originalLanguage?: string;
  maxRuntime?: number;
  context: NightContext;
  limit: number;
};
export type NightResponse = {
  suggestions: DiscoveryMedia[];
  reasons?: Record<string, RecommendationReason>;
  criteria: NightCriteria;
  relaxed: boolean;
  relaxedReason?: string;
  profileRevision: number;
  locale: string;
  generatedAt: string;
};
