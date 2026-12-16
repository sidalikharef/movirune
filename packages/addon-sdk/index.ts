/** Author-facing manifest contract. Hosts must independently validate JSON. */
export interface Manifest {
  id: string;
  version: string;
  resources: readonly ("catalog" | "metadata" | "subtitles" | "streams")[];
}
