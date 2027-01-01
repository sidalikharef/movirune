import type { DiscoveryDefinition, DiscoveryQuery } from "./index.ts";

const q = (query: Omit<DiscoveryQuery, "feed">): DiscoveryQuery => ({ feed: "filter", ...query });

export const fallbackMoods: DiscoveryDefinition[] = [
  { id: "feel-good", titleKey: "discover.mood.feelGood", title: "Feel Good", query: q({ kind: "movie", genre: 35, ratingMin: 6.5, voteMin: 100, sort: "popularity.desc" }) },
  { id: "mind-bending", titleKey: "discover.mood.mindBending", title: "Mind Bending", query: q({ kind: "movie", genres: [878, 9648], ratingMin: 6.8, voteMin: 100, sort: "vote_average.desc" }) },
  { id: "dark-mysterious", titleKey: "discover.mood.darkMysterious", title: "Dark & Mysterious", query: q({ kind: "movie", genre: 53, ratingMin: 6.8, voteMin: 200, sort: "vote_average.desc" }) },
  { id: "adrenaline-rush", titleKey: "discover.mood.adrenalineRush", title: "Adrenaline Rush", query: q({ kind: "movie", genre: 28, ratingMin: 6, voteMin: 200, sort: "popularity.desc" }) },
  { id: "emotional-stories", titleKey: "discover.mood.emotionalStories", title: "Emotional Stories", query: q({ kind: "movie", genre: 18, ratingMin: 7.2, voteMin: 300, sort: "vote_average.desc" }) },
  { id: "romantic-night", titleKey: "discover.mood.romanticNight", title: "Romantic Night", query: q({ kind: "movie", genre: 10749, ratingMin: 6.3, voteMin: 100, sort: "popularity.desc" }) },
  { id: "family-night", titleKey: "discover.mood.familyNight", title: "Family Night", query: q({ kind: "movie", genre: 10751, ratingMin: 6, voteMin: 50, sort: "popularity.desc" }) },
  { id: "laugh-out-loud", titleKey: "discover.mood.laughOutLoud", title: "Laugh Out Loud", query: q({ kind: "movie", genre: 35, voteMin: 100, sort: "popularity.desc" }) },
  { id: "late-night-horror", titleKey: "discover.mood.lateNightHorror", title: "Late Night Horror", query: q({ kind: "movie", genre: 27, ratingMin: 5.5, voteMin: 80, sort: "popularity.desc" }) },
  { id: "epic-adventures", titleKey: "discover.mood.epicAdventures", title: "Epic Adventures", query: q({ kind: "movie", genre: 12, runtimeMin: 110, ratingMin: 6.8, voteMin: 200, sort: "popularity.desc" }) },
  { id: "sci-fi-worlds", titleKey: "discover.mood.sciFiWorlds", title: "Sci-Fi Worlds", query: q({ kind: "movie", genre: 878, ratingMin: 6.5, voteMin: 150, sort: "popularity.desc" }) },
  { id: "relaxing-evening", titleKey: "discover.mood.relaxingEvening", title: "Relaxing Evening", query: q({ kind: "movie", genre: 99, ratingMin: 6.5, voteMin: 30, sort: "popularity.desc" }) },
  { id: "crime-investigation", titleKey: "discover.mood.crimeInvestigation", title: "Crime & Investigation", query: q({ kind: "tv", genre: 80, ratingMin: 7, voteMin: 100, sort: "popularity.desc" }) },
  { id: "short-and-sweet", titleKey: "discover.mood.shortAndSweet", title: "Short and Sweet", query: q({ kind: "movie", runtimeMax: 95, ratingMin: 6.3, voteMin: 100, sort: "popularity.desc" }) },
];

export const fallbackCollections: DiscoveryDefinition[] = [
  { id: "best-1990s", titleKey: "discover.collection.best1990s", title: "Best of the 1990s", descriptionKey: "discover.collection.best1990s.description", query: q({ kind: "movie", from: "1990-01-01", to: "1999-12-31", voteMin: 500, sort: "vote_average.desc" }) },
  { id: "best-2000s", titleKey: "discover.collection.best2000s", title: "Best of the 2000s", descriptionKey: "discover.collection.best2000s.description", query: q({ kind: "movie", from: "2000-01-01", to: "2009-12-31", voteMin: 500, sort: "vote_average.desc" }) },
  { id: "modern-scifi", titleKey: "discover.collection.modernScifi", title: "Modern science fiction", descriptionKey: "discover.collection.modernScifi.description", query: q({ kind: "movie", genre: 878, from: "2010-01-01", voteMin: 300, sort: "popularity.desc" }) },
  { id: "psychological-thrillers", titleKey: "discover.collection.psychologicalThrillers", title: "Psychological thrillers", descriptionKey: "discover.collection.psychologicalThrillers.description", query: q({ kind: "movie", genres: [53, 9648], voteMin: 300, sort: "vote_average.desc" }) },
  { id: "anime-essentials", titleKey: "discover.collection.animeEssentials", title: "Anime essentials", descriptionKey: "discover.collection.animeEssentials.description", query: q({ kind: "tv", genre: 16, originalLanguage: "ja", voteMin: 200, sort: "vote_average.desc" }) },
  {
    id: "world-cinema",
    titleKey: "discover.collection.worldCinema",
    title: "World cinema",
    descriptionKey: "discover.collection.worldCinema.description",
    query: q({ kind: "movie", originalLanguage: "fr", from: "2000-01-01", voteMin: 500, sort: "vote_average.desc" }),
    extraQueries: [
      q({ kind: "movie", originalLanguage: "ko", from: "2000-01-01", voteMin: 300, sort: "vote_average.desc" }),
      q({ kind: "movie", originalLanguage: "ja", from: "2000-01-01", voteMin: 300, sort: "vote_average.desc" }),
      q({ kind: "movie", originalLanguage: "ar", from: "2000-01-01", voteMin: 100, sort: "vote_average.desc" }),
    ],
  },
  { id: "korean-cinema", titleKey: "discover.collection.koreanCinema", title: "Korean cinema", descriptionKey: "discover.collection.koreanCinema.description", query: q({ kind: "movie", originalLanguage: "ko", voteMin: 100, sort: "popularity.desc" }) },
  { id: "arabic-cinema", titleKey: "discover.collection.arabicCinema", title: "Arabic cinema", descriptionKey: "discover.collection.arabicCinema.description", query: q({ kind: "movie", originalLanguage: "ar", voteMin: 30, sort: "popularity.desc" }) },
  { id: "french-language-films", titleKey: "discover.collection.frenchFilms", title: "French-language films", descriptionKey: "discover.collection.frenchFilms.description", query: q({ kind: "movie", originalLanguage: "fr", voteMin: 100, sort: "popularity.desc" }) },
  { id: "underrated-scifi", titleKey: "discover.collection.underratedScifi", title: "Underrated science fiction", descriptionKey: "discover.collection.underratedScifi.description", query: q({ kind: "movie", genre: 878, voteMin: 100, voteCountMax: 3000, ratingMin: 6.5, sort: "vote_average.desc" }) },
];
