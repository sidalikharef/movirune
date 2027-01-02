export type DeviceSession={id:string;device:string;expires_at:string;last_active_at?:string};
export type Profile={id:string;name:string;avatar:string;locked:boolean;max_age:number;system_kind?:""|"kids"};
export type Chapter={Name:string;Overview:string;Season:number;Number:number;ID:number;Runtime:number;Still?:string;Poster?:string;Date?:string;EpisodeCount?:number;Rating?:number};
export type Media={id:string;Name:string;OriginalTitle?:string|null;Logo?:string;Crew?:string[]|null;CrewCredits?:{Name:string;Role:string;Profile?:string}[]|null;Related?:Media[]|null;Anime?:boolean;IMDB?:string;Date:string;Language:string;Overview:string;Rating:number|null;Runtime:number;Poster:string;Backdrop:string;Genres:string[]|null;Popularity?:number;Votes?:number;Status?:string;NextEpisode?:Chapter|null;LastEpisode?:Chapter|null;Cast?:{Name:string;Role:string;Profile?:string}[]|null;Trailers?:{Name:string;Key:string;Site:string;Language:string;Official:boolean}[]|null;Seasons:Chapter[]|null;Episodes:Chapter[]|null};
export type Results={Items:Media[];More:boolean};
export type Browse={kind:"movie"|"tv";feed:"popular"|"trending"|"trending_day"|"recent"|"upcoming"|"search"|"details"|"filter";page:number;query?:string;id?:number;season?:number;language?:string;genre?:number;genres?:number[];originalLanguage?:string;year?:number;from?:string;to?:string;runtimeMin?:number;runtimeMax?:number;ratingMin?:number;ratingMax?:number;voteMin?:number;voteCountMax?:number;status?:number;originCountry?:string;region?:string;sort?:"popularity.desc"|"popularity.asc"|"vote_average.desc"|"primary_release_date.desc"|"first_air_date.desc"|"release_date.desc"};
export type RecommendationReason={key:string;value?:string};
export type ShelfProgress={key:string;position:number;duration:number;completed:boolean;series?:string;season?:number;episode?:number;episodeName?:string;episodeDate?:string;runtime?:number};
export type Shelf={id:string;titleKey:string;title:string;type:"continue_watching"|"recommendation"|"upcoming_episodes"|"recent_episodes"|"list";reason?:RecommendationReason;items:Media[];itemReasons?:Record<string,RecommendationReason>;progress?:Record<string,ShelfProgress>;pagination:{page:number;more:boolean;cursor?:string};refreshedAt:string};
export type ShelfDescriptor={id:string;titleKey:string;title:string;type:Shelf["type"];reason?:RecommendationReason};
export type HomeResponse={profileRevision:number;locale:string;generatedAt:string;hero?:Media;heroReason?:RecommendationReason;featured:Media[];shelves:ShelfDescriptor[];coldStart:boolean};
export type ShelfResponse={shelf:Shelf;profileRevision:number;locale:string;generatedAt:string};
export type DiscoveryQuery={kind:"movie"|"tv";feed:Browse["feed"];page?:number;language?:string;genre?:number;genres?:number[];originalLanguage?:string;year?:number;from?:string;to?:string;runtimeMin?:number;runtimeMax?:number;ratingMin?:number;ratingMax?:number;voteMin?:number;voteCountMax?:number;sort?:Browse["sort"];status?:number;originCountry?:string;region?:string};
export type DiscoveryDefinition={id:string;titleKey:string;title:string;descriptionKey?:string;query:DiscoveryQuery;extraQueries?:DiscoveryQuery[]};
export type CollectionsResponse={collections:DiscoveryDefinition[];moods:DiscoveryDefinition[];profileRevision:number;locale:string;generatedAt:string};
export type PersonSearchResult={id:string;name:string;profile?:string;department?:string;knownFor?:string[]};
export type Progress={position:number;duration:number;completed:boolean;series?:string};
export type Entry={item:string;kind:string;value:Progress|null|boolean|object;revision:number;updated:string};
export type Page={cursor:number;more:boolean;entries:Entry[]};
export type PlaybackTarget={item:string;series?:string;title:string;imdb?:string;progress?:Progress;base?:number};
export function mediaIdentity(id:string){const m=/^tmdb:(movie|tv):([1-9]\d{0,9})(?::s(\d{1,3}):e([1-9]\d{0,3}))?$/.exec(id);if(!m||Number(m[2])>2147483647||(m[1]==="movie"&&m[3]!==undefined))return null;return{kind:m[1] as "movie"|"tv",id:Number(m[2]),season:m[3]===undefined?undefined:Number(m[3]),episode:m[4]===undefined?undefined:Number(m[4]),parent:"tmdb:"+m[1]+":"+m[2]};}
export function art(path:string|undefined,size:"w342"|"w780"="w342"){return path&&/^\/[A-Za-z0-9_-]{1,100}\.(jpg|png)$/.test(path)?"https://image.tmdb.org/t/p/"+size+path:undefined;}
export function isProgress(value:unknown):value is Progress{if(!value||typeof value!=="object")return false;const v=value as Progress;return Number.isSafeInteger(v.position)&&Number.isSafeInteger(v.duration)&&v.position>=0&&v.duration>0&&v.position<=v.duration&&typeof v.completed==="boolean";}
export function safeOrigin(value:string,allowDevHttp=false){const url=new URL(value);if(value!==url.origin||url.username||url.password||!(url.protocol==="https:"||(allowDevHttp&&url.protocol==="http:"&&["127.0.0.1","10.0.2.2","localhost"].includes(url.hostname))))throw new Error("Set a trusted bare HTTPS API origin.");return url.origin;}
export function authorizedMedia(value:string,origin:string,confirmed:boolean,kids:boolean){if(!confirmed||kids||!origin)throw new Error("Playback requires an adult profile and an explicitly authorized media origin.");const allowed=safeOrigin(origin);const url=new URL(value.trim());if(url.protocol!=="https:"||url.origin!==allowed||url.username||url.password||url.hash||!/^\/[^?#]*\.mp4$/i.test(url.pathname))throw new Error("Only direct HTTPS MP4 files on the configured media origin are supported.");return url.href;}

// An HTTPS candidate still requires the native DNS, TLS and redirect checks.
// Never feed it directly to a video view.
export function providerURL(raw: unknown): URL {
  if (
    typeof raw !== "string" ||
    raw.length > 16384 ||
    !/^https:\/\//i.test(raw) ||
    /[\s\\#]/.test(raw) ||
    raw.split("/")[2]?.includes("@")
  ) throw Error("HTTPS required");
  const url = new URL(raw);
  if (url.username || url.password) {
    throw Error("Embedded credentials are not supported.");
  }
  if (
    url.protocol !== "https:" ||
    url.port ||
    !/^([a-z0-9][a-z0-9-]{0,62}\.)+[a-z]{2,24}$/i.test(url.hostname) ||
    /\.(local|internal|localhost)$/i.test(url.hostname)
  ) throw Error("Invalid media host");
  return url;
}

export type CalendarEvent={id:string;kind:"new_episode"|"season_premiere"|"movie"|string;source:"series"|"watchlist"|string;date?:string;released:boolean;daysRemaining?:number;media:Media;episode?:{Season:number;Number:number;Name?:string;Date?:string;Still?:string;Runtime?:number}};
export type CalendarPayload={from:string;to:string;events:CalendarEvent[];profileRevision:number;generatedAt:string};
export type NotificationPreferences={enabled:boolean;newEpisodes:boolean;upcomingMovies:boolean;quietStart:number|null;quietEnd:number|null;utcOffsetMinutes:number};
export type NotificationPayload={mediaId?:string;name?:string;mediaType?:string;poster?:string;backdrop?:string;season?:number;episode?:number;episodeName?:string;date?:string;device?:string;session?:string;title?:string};
export type NotificationItem={id:string;kind:"new_episode"|"season_premiere"|"upcoming_movie"|"watchlist_release"|"security"|"app_update"|string;item:string;mediaId:string|null;releaseDate:string;payload:NotificationPayload;createdAt:string;read:boolean};
export type NotificationsPayload={notifications:NotificationItem[];unread:number;preferences:NotificationPreferences;quiet:boolean;profileRevision:number;locale:string;generatedAt:string};
