import type { MediaSummary } from "@movirune/types";
/** Read-only boundary for a future authenticated library transport. */
export interface LibraryClient {
  list(cursor?: string): Promise<{ items: MediaSummary[]; next?: string }>;
}
