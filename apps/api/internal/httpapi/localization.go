package httpapi

// localizeText keeps API-provided titles useful for clients that do not yet
// ship a translation table while titleKey remains the canonical client key.
type translation struct{ fr, ar string }

var uiTranslations = map[string]translation{
	"home.shelf.continueWatching":                {"Reprendre", "متابعة المشاهدة"},
	"home.shelf.recommended":                     {"Recommandé pour vous", "موصى به لك"},
	"home.shelf.becauseWatched":                  {"Parce que vous avez regardé", "لأنك شاهدت"},
	"home.shelf.nextEpisodes":                    {"Vos prochains épisodes", "حلقاتك القادمة"},
	"home.shelf.recentEpisodes":                  {"Épisodes récemment diffusés", "حلقات صدرت مؤخراً"},
	"home.shelf.fromWatchlist":                   {"De votre liste", "من قائمتك"},
	"home.shelf.favoriteGenres":                  {"Vos genres préférés", "أنواعك المفضلة"},
	"home.shelf.preferredLanguage":               {"Populaire dans votre langue", "شائع بلغتك المفضلة"},
	"home.shelf.animePicks":                      {"Sélection anime", "مختارات الأنمي"},
	"home.shelf.trendingToday":                   {"Tendances du jour", "الرائج اليوم"},
	"home.shelf.popularWeek":                     {"Populaire cette semaine", "الشائع هذا الأسبوع"},
	"home.shelf.newMovies":                       {"Nouveaux films", "أفلام صدرت حديثاً"},
	"home.shelf.comingSoon":                      {"Bientôt disponible", "قريباً"},
	"home.shelf.hiddenGems":                      {"Pépites cachées", "جواهر خفية"},
	"home.shelf.familyNight":                     {"Soirée en famille", "سهرة عائلية"},
	"home.shelf.rediscoverFavorites":             {"Redécouvrez vos favoris", "اكتشف مفضلاتك مجدداً"},
	"home.shelf.quickWatches":                    {"Moins de 90 minutes", "أقل من 90 دقيقة"},
	"home.shelf.weekendCinema":                   {"Cinéma du week-end", "سينما نهاية الأسبوع"},
	"discover.collection.best1990s":              {"Le meilleur des années 1990", "أفضل أفلام التسعينات"},
	"discover.collection.best2000s":              {"Le meilleur des années 2000", "أفضل أفلام الألفية"},
	"discover.collection.modernScifi":            {"Science-fiction moderne", "خيال علمي حديث"},
	"discover.collection.psychologicalThrillers": {"Thrillers psychologiques", "إثارة نفسية"},
	"discover.collection.animeEssentials":        {"Incontournables de l'anime", "أساسيات الأنمي"},
	"discover.collection.worldCinema":            {"Cinéma du monde", "سينما العالم"},
	"discover.collection.koreanCinema":           {"Cinéma coréen", "السينما الكورية"},
	"discover.collection.arabicCinema":           {"Cinéma arabe", "السينما العربية"},
	"discover.collection.frenchFilms":            {"Films francophones", "أفلام ناطقة بالفرنسية"},
	"discover.collection.underratedScifi":        {"Science-fiction méconnue", "خيال علمي مستحق للتقدير"},
	"discover.mood.feelGood":                     {"Bonne humeur", "مزاج رائع"},
	"discover.mood.mindBending":                  {"Qui retourne l'esprit", "يذهل العقل"},
	"discover.mood.darkMysterious":               {"Sombre et mystérieux", "مظلم وغامض"},
	"discover.mood.adrenalineRush":               {"Montée d'adrénaline", "دفعة من الأدرينالين"},
	"discover.mood.emotionalStories":             {"Histoires émouvantes", "قصص مؤثرة"},
	"discover.mood.romanticNight":                {"Nuit romantique", "ليلة رومانسية"},
	"discover.mood.familyNight":                  {"Soirée en famille", "سهرة عائلية"},
	"discover.mood.laughOutLoud":                 {"Rire aux éclats", "ضحك حتى الثمالة"},
	"discover.mood.lateNightHorror":              {"Horreur nocturne", "رعب منتصف الليل"},
	"discover.mood.epicAdventures":               {"Aventures épiques", "مغامرات ملحمية"},
	"discover.mood.sciFiWorlds":                  {"Mondes de science-fiction", "عوالم الخيال العلمي"},
	"discover.mood.relaxingEvening":              {"Soirée détente", "أمسية هادئة"},
	"discover.mood.crimeInvestigation":           {"Crime et enquête", "جريمة وتحقيق"},
	"discover.mood.shortAndSweet":                {"Court et doux", "قصير وممتع"},
}

func localizeText(locale, key, fallback string) string {
	if locale == "fr" || locale == "ar" {
		if entry, ok := uiTranslations[key]; ok {
			if locale == "fr" && entry.fr != "" {
				return entry.fr
			}
			if locale == "ar" && entry.ar != "" {
				return entry.ar
			}
		}
	}
	return fallback
}
