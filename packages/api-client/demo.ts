import type { Title, Shelf } from "@movirune/types";
import type { MetadataProvider, SourceProvider } from "./index";

// Fictional development data. Rankings and dates are fixed for repeatable tests.
function title(
  id: number,
  name: string,
  genres: string,
  overview: string,
  year: number,
  minutes: number,
  rating: number,
  language: string,
  episodes: string[] = [],
): Title {
  const poster = "/demo/" + id + ".webp";
  return {
    id: "demo-" + id,
    title: name,
    genres: genres.split("/"),
    overview,
    year,
    minutes,
    rating,
    language,
    classification: id === 1 ? "16+" : "12+",
    poster,
    backdrop: id === 0 ? "/demo/orbit.webp" : poster,
    kind: episodes.length ? "series" : "movie",
    episodes: episodes.map((title, i) => ({
      id: "demo-" + id + "-" + i,
      title,
      season: 1 + Math.floor(i / 2),
      number: (i % 2) + 1,
    })),
  };
}
const items = [
  {
    ...title(
      0,
      "Last Orbit",
      "Sci-Fi/Adventure",
      "Stranded on a tidal moon, a cartographer has one sunset to trace a signal that vanished with her crew.",
      2026,
      128,
      8.6,
      "English",
    ),
    director: "Lena Vale",
    cast: ["Mira North", "Eli Sol"],
  },
  title(
    1,
    "Red Signal",
    "Crime/Mystery",
    "A night courier follows a trail of coded receipts across a city that never sees daylight.",
    2026,
    48,
    8.2,
    "French",
    ["Receipt", "Night Shift", "The Crossing", "Return Address"],
  ),
  title(
    2,
    "Sunward",
    "Adventure/Drama",
    "Two brothers lead the last caravan across an inland sea turned to sand.",
    2025,
    114,
    7.9,
    "Arabic",
  ),
  title(
    3,
    "Underleaf",
    "Fantasy/Mystery",
    "An archivist finds a living map beneath the roots of an abandoned city.",
    2026,
    51,
    8.4,
    "Spanish",
    ["Roots", "The Archive", "Seeds"],
  ),
  title(
    4,
    "Far Light",
    "Thriller/Drama",
    "Every winter the lighthouse sends a warning. This year someone answers.",
    2026,
    102,
    8.1,
    "Norwegian",
  ),
  title(
    5,
    "After Hours",
    "Music/Drama",
    "A jazz singer gets one last set at the club where her story began.",
    2027,
    96,
    7.8,
    "English",
  ),
  title(
    6,
    "June Express",
    "Animation/Romance",
    "A train on the edge of summer stops at stations from a passenger’s childhood.",
    2026,
    26,
    8.7,
    "Japanese",
    ["Last Train", "The Bridge", "Rain"],
  ),
  title(
    7,
    "White Line",
    "Adventure/Drama",
    "A mountain guide retraces a lost expedition across a moving ice field.",
    2027,
    110,
    7.6,
    "English",
  ),
];
const ids = (...indices: number[]) => indices.map((i) => items[i].id);
const rows: Record<Shelf, string[]> = {
  Popular: ids(1, 2, 3, 4, 0, 6),
  "Trending movies": ids(0, 2, 4),
  "Trending series": ids(1, 3, 6),
  "Recently released": ids(4, 6, 1, 0),
  Upcoming: ids(5, 7),
};
export const demo: MetadataProvider & SourceProvider = {
  async catalogue() {
    return { items, rows };
  },
  async search(query) {
    const term = query.trim().toLowerCase();
    return items.filter((item) =>
      [item.title, ...item.genres, item.language]
        .join(" ")
        .toLowerCase()
        .includes(term),
    );
  },
  async details(id) {
    return items.find((item) => item.id === id);
  },
  async sources() {
    return [];
  },
};
