/** Opaque identifiers, never executable locators. */
export interface MediaSummary {
  id: string;
  title: string;
  kind: "movie" | "series";
}
