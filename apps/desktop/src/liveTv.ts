export type LiveChannel = {
  id: string;
  sourceId: string;
  name: string;
  url: string;
  number?: string;
  tvgId?: string;
  tvgName?: string;
  logo?: string;
  group?: string;
  language?: string;
  country?: string;
  quality?: "HD" | "4K";
  epgId?: string;
};

export type EpgProgramme = {
  channelId: string;
  start: number;
  end: number;
  title: string;
  description?: string;
  category?: string;
};

export type EpgData = {
  channels: Record<string, string>;
  programmes: EpgProgramme[];
};

export const MAX_PLAYLIST_BYTES = 25 * 1024 * 1024;
export const MAX_EPG_BYTES = 40 * 1024 * 1024;
export const MAX_CHANNELS = 50_000;
export const MAX_PROGRAMMES = 250_000;

export function stableId(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

function cleanText(value: string | undefined, max = 200): string {
  return (value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function parseAttributes(input: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  const pattern = /([a-zA-Z0-9_-]+)\s*=\s*"([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(input))) {
    attributes[match[1].toLowerCase()] = match[2];
  }
  return attributes;
}

function validStreamUrl(value: string): string | null {
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (value.length > 4096) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function verifiedQuality(value: string | undefined): "HD" | "4K" | undefined {
  const normalized = cleanText(value, 16).toLowerCase();
  if (normalized === "4k" || normalized === "uhd" || normalized === "2160p") return "4K";
  if (normalized === "hd" || normalized === "fhd" || normalized === "1080p" || normalized === "720p") return "HD";
  return undefined;
}

export function parseM3u(text: string, sourceId: string): { channels: LiveChannel[]; skipped: number } {
  if (text.length > MAX_PLAYLIST_BYTES) {
    throw new Error("Playlist is larger than the 25 MB safety limit.");
  }
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const channels: LiveChannel[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  let pending: { name: string; attrs: Record<string, string> } | null = null;
  let position = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("#EXTINF")) {
      const comma = line.indexOf(",");
      const header = comma >= 0 ? line.slice(0, comma) : line;
      const name = cleanText(comma >= 0 ? line.slice(comma + 1) : "");
      pending = { name: name || "Unnamed channel", attrs: parseAttributes(header) };
      continue;
    }
    if (line.startsWith("#")) continue;
    if (!pending) continue;
    position += 1;
    const url = validStreamUrl(line);
    if (!url) {
      skipped += 1;
      pending = null;
      continue;
    }
    const attrs = pending.attrs;
    const tvgId = cleanText(attrs["tvg-id"] || attrs["channel-id"], 160);
    const key = `${tvgId}|${url}`;
    if (seen.has(key)) {
      pending = null;
      continue;
    }
    seen.add(key);
    if (channels.length >= MAX_CHANNELS) {
      skipped += 1;
      pending = null;
      continue;
    }
    channels.push({
      id: `ch-${stableId(`${sourceId}|${key}|${position}`)}`,
      sourceId,
      name: pending.name,
      url,
      number: cleanText(attrs["tvg-chno"] || attrs["channel-number"], 24) || undefined,
      tvgId: tvgId || undefined,
      tvgName: cleanText(attrs["tvg-name"], 200) || undefined,
      logo: validImageUrl(attrs["tvg-logo"]),
      group: cleanText(attrs["group-title"], 120) || undefined,
      language: cleanText(attrs["tvg-language"], 80) || undefined,
      country: cleanText(attrs["tvg-country"], 80) || undefined,
      quality: verifiedQuality(attrs["tvg-quality"] || attrs["quality"]),
      epgId: tvgId || undefined,
    });
    pending = null;
  }
  return { channels, skipped };
}

function validImageUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
    return parsed.toString().slice(0, 2048);
  } catch {
    return undefined;
  }
}

function decodeEntities(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, code: string) => {
      const parsed = Number.parseInt(code, 16);
      return Number.isFinite(parsed) && parsed > 0 && parsed < 0x110000 ? String.fromCodePoint(parsed) : "";
    })
    .replace(/&#(\d+);/g, (_, code: string) => {
      const parsed = Number.parseInt(code, 10);
      return Number.isFinite(parsed) && parsed > 0 && parsed < 0x110000 ? String.fromCodePoint(parsed) : "";
    });
}

function stripTags(value: string): string {
  return cleanText(decodeEntities(value.replace(/<[^>]*>/g, " ")), 500);
}

function tagText(block: string, tag: string): string | undefined {
  const pattern = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i");
  const match = pattern.exec(block);
  if (!match) return undefined;
  const text = stripTags(match[1]);
  return text || undefined;
}

export function parseXmltvTime(value: string): number | null {
  const match = /^\s*(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4})?\s*$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? "0");
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null;
  const base = Date.UTC(year, month - 1, day, hour, minute, second);
  const offset = match[7];
  if (!offset) return new Date(year, month - 1, day, hour, minute, second).getTime();
  const sign = offset.startsWith("-") ? -1 : 1;
  const offsetHours = Number(offset.slice(1, 3));
  const offsetMinutes = Number(offset.slice(3, 5));
  if (offsetHours > 14 || offsetMinutes > 59) return null;
  return base - sign * (offsetHours * 60 + offsetMinutes) * 60_000;
}

export function parseXmltv(text: string): EpgData {
  if (text.length > MAX_EPG_BYTES) {
    throw new Error("EPG data is larger than the 40 MB safety limit.");
  }
  const source = text.replace(/^\uFEFF/, "").replace(/<!--[\s\S]*?-->/g, "");
  const channels: Record<string, string> = {};
  const channelPattern = /<channel\b([^>]*)>([\s\S]*?)<\/channel>/gi;
  let channelMatch: RegExpExecArray | null;
  while ((channelMatch = channelPattern.exec(source))) {
    const attrs = parseAttributes(channelMatch[1]);
    const id = cleanText(attrs.id, 200);
    if (!id || channels[id]) continue;
    const names: string[] = [];
    const displayPattern = /<display-name\b[^>]*>([\s\S]*?)<\/display-name>/gi;
    let displayMatch: RegExpExecArray | null;
    while ((displayMatch = displayPattern.exec(channelMatch[2]))) {
      const name = stripTags(displayMatch[1]);
      if (name) names.push(name);
    }
    channels[id] = names[0] || id;
  }

  const programmes: EpgProgramme[] = [];
  const programmePattern = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi;
  let match: RegExpExecArray | null;
  while ((match = programmePattern.exec(source))) {
    if (programmes.length >= MAX_PROGRAMMES) break;
    const attrs = parseAttributes(match[1]);
    const channelId = cleanText(attrs.channel, 200);
    const start = parseXmltvTime(attrs.start || "");
    const end = parseXmltvTime(attrs.stop || "");
    const title = tagText(match[2], "title");
    if (!channelId || start === null || end === null || end <= start || !title) continue;
    programmes.push({
      channelId,
      start,
      end,
      title,
      description: tagText(match[2], "desc"),
      category: tagText(match[2], "category"),
    });
  }
  programmes.sort((left, right) => left.start - right.start || left.channelId.localeCompare(right.channelId));
  return { channels, programmes };
}

function normalizeName(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function matchEpgChannel(
  channel: LiveChannel,
  epg: EpgData,
  explicitMap: Record<string, string> = {},
): string | null {
  const explicit = explicitMap[channel.id];
  if (explicit && (explicit in epg.channels || epg.programmes.some((programme) => programme.channelId === explicit))) {
    return explicit;
  }
  const ids = new Set<string>([
    ...Object.keys(epg.channels),
    ...epg.programmes.map((programme) => programme.channelId),
  ]);
  if (channel.epgId && ids.has(channel.epgId)) return channel.epgId;
  if (channel.tvgId && ids.has(channel.tvgId)) return channel.tvgId;
  const names = [channel.tvgName, channel.name].map((value) => normalizeName(value || "")).filter(Boolean);
  for (const candidate of ids) {
    const candidateName = normalizeName(epg.channels[candidate] || "");
    if (candidateName && names.includes(candidateName)) return candidate;
    if (normalizeName(candidate) && names.includes(normalizeName(candidate))) return candidate;
  }
  return null;
}

export function programmesForChannel(
  programmes: EpgProgramme[],
  channelId: string | null,
  dayStart: number,
  dayEnd: number,
): EpgProgramme[] {
  if (!channelId) return [];
  return programmes.filter(
    (programme) => programme.channelId === channelId && programme.end > dayStart && programme.start < dayEnd,
  );
}

export function nowNext(
  programmes: EpgProgramme[],
  channelId: string | null,
  at: number,
): { now: EpgProgramme | null; next: EpgProgramme | null } {
  if (!channelId) return { now: null, next: null };
  let now: EpgProgramme | null = null;
  let next: EpgProgramme | null = null;
  for (const programme of programmes) {
    if (programme.channelId !== channelId) continue;
    if (programme.start <= at && programme.end > at) {
      if (!now || programme.start > now.start) now = programme;
    } else if (programme.start > at && (!next || programme.start < next.start)) {
      next = programme;
    }
  }
  return { now, next };
}

export function localDayBounds(at: number): { start: number; end: number } {
  const date = new Date(at);
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const end = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
  return { start, end };
}

export function formatClock(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function formatRemaining(end: number, now: number): string {
  const minutes = Math.max(0, Math.ceil((end - now) / 60_000));
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m left`;
  return `${minutes}m left`;
}


const regionCodes = "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW".split(" ");
let regionNames: Record<string, string> | null = null;
function regionLookup(): Record<string, string> {
  if (regionNames) return regionNames;
  const map: Record<string, string> = {};
  try {
    const DisplayNames = (Intl as unknown as { DisplayNames?: new (locales: string[], options: { type: string }) => { of: (code: string) => string | undefined } }).DisplayNames;
    const names = DisplayNames ? new DisplayNames(["en"], { type: "region" }) : null;
    for (const code of regionCodes) {
      const name = names?.of(code);
      if (name && name !== code) map[name.toLowerCase()] = code;
    }
  } catch { /* Intl region names unavailable */ }
  regionNames = map;
  return map;
}

export function countryCode(value?: string): string | undefined {
  const raw = cleanText(value, 80);
  if (!raw) return undefined;
  const first = raw.split(/[,;/|]/)[0]?.trim() || "";
  if (/^[A-Za-z]{2}$/.test(first)) return first.toUpperCase();
  const mapped = regionLookup()[first.toLowerCase()];
  return mapped;
}

export function countryFlag(value?: string): string {
  const code = countryCode(value);
  if (!code) return "";
  return String.fromCodePoint(...[...code].map((letter) => 0x1f1e6 + letter.charCodeAt(0) - 65));
}

export function countryLabel(value?: string): string {
  const raw = cleanText(value, 80);
  if (!raw) return "Unknown country";
  return raw;
}

export function languageLabel(value?: string): string {
  const raw = cleanText(value, 80);
  if (!raw) return "Unknown language";
  if (!/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})?$/.test(raw)) return raw;
  try {
    const DisplayNames = (Intl as unknown as { DisplayNames?: new (locales: string[], options: { type: string }) => { of: (code: string) => string | undefined } }).DisplayNames;
    const name = DisplayNames ? new DisplayNames([], { type: "language" }).of(raw) : undefined;
    return name && name.toLowerCase() !== raw.toLowerCase() ? name : raw;
  } catch {
    return raw;
  }
}

export function channelNumberSort(left: LiveChannel, right: LiveChannel): number {
  const leftNumber = Number.parseInt(left.number ?? "", 10);
  const rightNumber = Number.parseInt(right.number ?? "", 10);
  if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber) && leftNumber !== rightNumber) {
    return leftNumber - rightNumber;
  }
  if (Number.isFinite(leftNumber) !== Number.isFinite(rightNumber)) return Number.isFinite(leftNumber) ? -1 : 1;
  return left.name.localeCompare(right.name);
}
