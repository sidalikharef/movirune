import type { MediaSummary } from "@movirune/types";
/** Read-only boundary for a future authenticated library transport. */
export interface LibraryClient {
  list(cursor?: string): Promise<{ items: MediaSummary[]; next?: string }>;
}

import type { Title, Source, Shelf } from "@movirune/types";
/** Providers resolve opaque IDs. A title carries no playback authority. */
export interface MetadataProvider {
  catalogue(
    locale: string,
  ): Promise<{ items: Title[]; rows: Record<Shelf, string[]> }>;
  search(query: string, locale: string): Promise<Title[]>;
  details(id: string, locale: string): Promise<Title | undefined>;
}
export interface SourceProvider {
  sources(playableId: string): Promise<Source[]>;
}
export { demo } from "./demo";
export * from "./accounts";
