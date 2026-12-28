/** Opaque identifiers, never executable locators. */
export interface MediaSummary {
  id: string;
  title: string;
  kind: "movie" | "series";
}

export interface Episode {
  id: string;
  season: number;
  number: number;
  title: string;
}
export interface Title extends MediaSummary {
  year: number;
  genres: string[];
  language: string;
  minutes: number;
  rating: number;
  classification: string;
  overview: string;
  poster: string;
  backdrop: string;
  logo?: string;
  episodes: Episode[];
  cast?: string[];
  director?: string;
  externalIds?: Record<string, string>;
}
export type Shelf =
  | "Trending movies"
  | "Trending series"
  | "Popular"
  | "Recently released"
  | "Upcoming";
export interface Source {
  id: string;
  provider: string;
  label: string;
  container?: string;
  video?: string;
  audio?: string;
  resolution?: string;
  audioLanguages?: string[];
  subtitles?: string[];
  hdr?: string;
  bytes?: number;
  compatibility?: "direct" | "processing" | "unsupported";
}
