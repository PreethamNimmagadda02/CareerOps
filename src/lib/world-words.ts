/**
 * Words in many languages that the place and remote-work readers look for.
 * Every entry is stored already folded (see `foldText` in `geo/fold.ts`), so it can be
 * compared with folded text directly. Pure data: web client components import this file.
 */

/** Words that say a job can be done remotely. */
export const REMOTE_WORDS: readonly string[] = [
  "remote",
  "remoto",
  "remota",
  "a distance",
  "teletravail",
  "teletrabajo",
  "teletrabalho",
  "telelavoro",
  "home office",
  "homeoffice",
  "mobiles arbeiten",
  "telewerk",
  "zdalnie",
  "zdalna",
  "distans",
  "etatyo",
  "uzaktan",
  "удаленно",
  "リモート",
  "远程",
  "원격",
  "wfh",
  "work from home",
  "distributed",
  "anywhere",
];

/** Words that say a job is open to people in any country. */
export const WORLDWIDE_WORDS: readonly string[] = [
  "worldwide",
  "world wide",
  "anywhere",
  "everywhere",
  "global",
  "globally",
  "international",
  "weltweit",
  "mundial",
  "mondial",
  "partout",
  "wereldwijd",
  "全球",
  "世界中",
];

/**
 * Words that can sit around a place in a location line without naming one
 * ("Remote - only based in the US", "Remote (Full-time)").
 * What is left after removing these decides whether a remote part names a place.
 */
export const PLACE_FILLER_WORDS: readonly string[] = [
  // English
  "only",
  "but",
  "based",
  "within",
  "from",
  "in",
  "the",
  "of",
  "and",
  "or",
  "for",
  "to",
  "at",
  "with",
  "any",
  "all",
  "resident",
  "residents",
  "citizen",
  "citizens",
  "must",
  "be",
  "preferred",
  "required",
  "location",
  "locations",
  "country",
  "countries",
  "region",
  "regions",
  "time",
  "zone",
  "zones",
  "timezone",
  "timezones",
  "hours",
  "fully",
  "full",
  "part",
  "contract",
  "contractor",
  "permanent",
  "temporary",
  "freelance",
  "flexible",
  "friendly",
  "first",
  "ok",
  "okay",
  "possible",
  "available",
  "option",
  "optional",
  "eligible",
  "work",
  "working",
  "home",
  "office",
  "position",
  "role",
  "roles",
  "job",
  "jobs",
  "hybrid",
  "onsite",
  "on",
  "site",
  "team",
  "opportunity",
  "relocation",
  // Other languages
  "solo",
  "solamente",
  "unicamente",
  "uniquement",
  "seulement",
  "nur",
  "apenas",
  "somente",
  "en",
  "em",
  "de",
  "da",
  "do",
  "del",
  "la",
  "le",
  "el",
  "les",
  "los",
  "las",
  "das",
  "der",
  "die",
  "y",
  "e",
  "et",
  "und",
  "oder",
  "ou",
  "o",
  "desde",
  "depuis",
  "aus",
  "im",
  "no",
  "na",
];

/**
 * Street words that come after the name: a place name directly followed by one, with only
 * spaces, full stops or a compass word between ("Nanjing E. Rd.", 南京東路, "Victoria Street"),
 * is part of a street name, not a place. Entries in Han or kana match the start of the text
 * after a name; the others match a whole word.
 */
export const STREET_WORDS: readonly string[] = [
  // Chinese and Japanese
  "路",
  "街",
  "大道",
  "大街",
  "通り",
  // Chinese in pinyin ("Nanjing Dong Lu")
  "lu",
  "jie",
  // English
  "road",
  "rd",
  "street",
  "st",
  "avenue",
  "ave",
  "boulevard",
  "blvd",
  "lane",
  // German
  "strasse",
  "str",
];

/**
 * Street words that come before the name: a place name right after one, with at most two
 * filler words between ("Avenida Brasil", "Rue de Paris", "Avenue of the Americas"), is part of
 * a street name, not a place. English "Ave" and "St" aren't here: "5th Ave New York" names the city.
 */
export const STREET_PREFIX_WORDS: readonly string[] = [
  "calle",
  "carrera",
  "avenida",
  "av",
  "rua",
  "rue",
  "avenue",
  "boulevard",
  "via",
  "viale",
  "ulica",
  "ul",
  "jalan",
  "jl",
];

/** Compass words that can sit between a place name and a street word (南京東路, "Nanjing E. Rd.", "Nanjing Dong Lu"). */
export const STREET_DIRECTION_WORDS: readonly string[] = [
  // Chinese and Japanese: east (traditional and simplified), west, south, north, middle
  "東",
  "东",
  "西",
  "南",
  "北",
  "中",
  // English, abbreviated and whole
  "e",
  "w",
  "n",
  "s",
  "east",
  "west",
  "north",
  "south",
  // Chinese in pinyin
  "dong",
  "xi",
  "nan",
  "bei",
  "zhong",
];

/** Small words that join the items of a list ("DE or NL", "US y Canadá", "DE und AT"). */
export const LIST_JOINING_WORDS: readonly string[] = [
  "or",
  "and",
  "y",
  "e",
  "o",
  "u",
  "et",
  "ou",
  "und",
  "oder",
  "en",
  "of",
  "i",
  "lub",
  "och",
  "og",
  "eller",
  "ve",
  "veya",
];

/** Articles that can sit in a list of places without ending it ("Germany and the US"). */
export const LIST_ARTICLE_WORDS: readonly string[] = ["the", "a", "an"];

/**
 * "New" in the languages job posts use. A country name right after one of these, capitalised
 * ("New Britain", "New Holland"), names another place, unless the whole phrase is a known name
 * ("New Zealand", "Nueva Zelanda").
 */
export const NEW_PREFIX_WORDS: readonly string[] = [
  "new",
  "nueva",
  "nuevo",
  "nova",
  "novo",
  "nouvelle",
  "nouveau",
  "neu",
  "nieuw",
];

/**
 * Time zone abbreviations, in capitals. "Remote (MT)" is Mountain Time, not Malta: on their
 * own these are never read as country codes, though after a city or an unknown place they still
 * are ("Bozeman, MT", "Lisbon, PT").
 */
export const TIME_ZONE_CODES: readonly string[] = [
  // North America
  "ET",
  "CT",
  "MT",
  "PT",
  "EST",
  "EDT",
  "CST",
  "CDT",
  "MST",
  "MDT",
  "PST",
  "PDT",
  "AKST",
  "HST",
  // Europe and the world clock
  "GMT",
  "UTC",
  "BST",
  "CET",
  "CEST",
  "EET",
  "EEST",
  "WET",
  // Asia and Oceania
  "IST",
  "SGT",
  "HKT",
  "JST",
  "KST",
  "AEST",
  "AEDT",
  "ACST",
  "AWST",
  "NZST",
  "NZDT",
  // South America
  "BRT",
  "ART",
];

/**
 * Time-zone phrases, each stored folded. Like `TIME_ZONE_CODES`, they are never a place:
 * "Remote - Eastern Time (ET)" is not Ethiopia, and "Alaska Time" is not Alaska. They don't name
 * a place a remote role is limited to either, so a remote part with nothing else recognisable
 * stays empty rather than open to anywhere.
 * "GMT" and "UTC" stand for their offsets ("GMT+1", "UTC-5", "UTC+05:30"): the tokenizer reads
 * the sign and the digits as separate tokens, and digits are never a place.
 */
export const TIME_ZONE_WORDS: readonly string[] = [
  "eastern time",
  "central time",
  "mountain time",
  "pacific time",
  "atlantic time",
  "alaska time",
  "hawaii time",
  "eastern standard time",
  "eastern daylight time",
  "central standard time",
  "central daylight time",
  "mountain standard time",
  "mountain daylight time",
  "pacific standard time",
  "pacific daylight time",
  "central european time",
  "british summer time",
  "india standard time",
  "australian eastern time",
  "greenwich mean time",
  "coordinated universal time",
  "time zone",
  "time zones",
  "timezone",
  "timezones",
  "gmt",
  "utc",
];

/**
 * Words that, right after a country or region in the same part of a location ("US hours",
 * "EU time zones", "UK preferred", "Germany working hours"), make it a note about working hours
 * or a preference, not a place a remote role is limited to. A time-zone phrase or code right
 * after the place does the same. Each entry is a word or a phrase, stored folded.
 */
export const PLACE_QUALIFIER_WORDS: readonly string[] = [
  // English
  "hour",
  "hours",
  "working hours",
  "business hours",
  "time",
  "timezone",
  "timezones",
  "time zone",
  "time zones",
  "overlap",
  "preferred",
  "preference",
  // German, French, Spanish and Portuguese for "time zone"
  "zeitzone",
  "zeitzonen",
  "fuseau horaire",
  "fuseaux horaires",
  "zona horaria",
  "zonas horarias",
  "fuso horario",
  "fusos horarios",
];

/**
 * Words that, directly before a remote word ("no remote", "non-remote", "pas de télétravail"),
 * say the role is not remote. Each entry is a word or a phrase, stored folded.
 */
export const NEGATION_WORDS: readonly string[] = [
  "no",
  "not",
  "non",
  "kein",
  "keine",
  "sin",
  "sem",
  "pas de",
  "niet",
];

/**
 * Words for a side or stretch of a country ("US East Coast", "Continental US", "Eastern US"):
 * they sit beside a country code without naming a place of their own. Each is stored folded.
 */
export const PLACE_SIDE_WORDS: readonly string[] = [
  "east",
  "west",
  "north",
  "south",
  "northeast",
  "northwest",
  "southeast",
  "southwest",
  "midwest",
  "coast",
  "coastal",
  "eastern",
  "western",
  "northern",
  "southern",
  "central",
  "continental",
  "mainland",
  "contiguous",
];

/**
 * Words that, in a location, take the places after them out of it: "Worldwide except Russia",
 * "Remote (outside the EU)". What follows one, up to the end of its bracket group or part, is
 * excluded. Each entry is a word or a phrase, stored folded. "But" isn't here: it excludes only
 * right after one of `EXCLUSION_BUT_AFTER_WORDS` ("Anywhere but India"), not in "Remote, but US only".
 */
export const EXCLUSION_WORDS: readonly string[] = [
  // English
  "except",
  "excluding",
  "exclude",
  "excludes",
  "excl",
  "other than",
  "not in",
  "outside",
  "apart from",
  // German
  "ausser",
  "ausgenommen",
  // French
  "sauf",
  "excepte",
  "hors",
  // Spanish and Portuguese ("salvo" is left out: it is also a place, Salvo NC)
  "excepto",
  "exceto",
  "excluyendo",
  "excluindo",
  // Italian
  "tranne",
  "eccetto",
  "escluso",
  "escludendo",
  // Dutch
  "behalve",
  "exclusief",
  "uitgezonderd",
  // Polish ("poza" is left out: it is also a place, Poza Rica)
  "oprocz",
  "z wyjatkiem",
  // Indonesian
  "kecuali",
  "selain",
  "di luar",
];

/**
 * Words that may sit between an exclusion word and a remote word that still belongs to its clause
 * ("except for remote work from Russia", "excluding remote hires in Belarus"): such a remote word
 * names who is excluded, so it doesn't end the clause. Each is stored folded.
 */
export const EXCLUSION_LEAD_WORDS: readonly string[] = [
  "for",
  "of",
  "the",
  "a",
  "an",
  "work",
  "hire",
  "hires",
  "worker",
  "workers",
  "employee",
  "employees",
  "candidate",
  "candidates",
  "applicant",
  "applicants",
  "staff",
];

/** The words "but" must directly follow to exclude ("Anywhere but India"). Each is stored folded. */
export const EXCLUSION_BUT_AFTER_WORDS: readonly string[] = [
  "anywhere",
  "everywhere",
  "worldwide",
  "all",
];

// ——— Money words (Part 3) ———

/**
 * Words after an amount that say how often it is paid, per period. Each entry is a word or phrase
 * stored folded; an entry that starts with "/" ("/yr") is a unit written straight after a number.
 */
export const PAY_PERIOD_WORDS: Readonly<Record<"year" | "month" | "hour", readonly string[]>> = {
  year: [
    "a year",
    "per year",
    "per annum",
    "p.a.",
    "pa",
    "annual",
    "annually",
    "yearly",
    "/yr",
    "/year",
    "/y",
    "/annum",
    "pro jahr",
    "/jahr",
    "jahrlich",
    "im jahr",
    "par an",
    "/an",
    "annuel",
    "al ano",
    "por ano",
    "/ano",
    "anual",
    "anuales",
    "anuais",
    "per jaar",
    "all'anno",
    "rocznie",
    "na rok",
    "per tahun",
    "setahun",
  ],
  month: [
    "a month",
    "per month",
    "monthly",
    "/mo",
    "/month",
    "pm",
    "p.m.",
    "pro monat",
    "/monat",
    "monatlich",
    "im monat",
    "par mois",
    "/mois",
    "mensuel",
    "al mes",
    "por mes",
    "/mes",
    "mensual",
    "mensuales",
    "mensal",
    "mensais",
    "per maand",
    "miesiecznie",
    "al mese",
    "per bulan",
    "sebulan",
  ],
  hour: [
    "an hour",
    "per hour",
    "hourly",
    "/h",
    "/hr",
    "/hour",
    "p.h.",
    "pro stunde",
    "/stunde",
    "par heure",
    "/heure",
    "por hora",
    "/hora",
    "per uur",
    "all'ora",
    "per jam",
  ],
};

/**
 * Scale words right after a number, stored folded, each with what it multiplies the number by
 * ("30 lakh", "1.2 crore", "180k", "2,5 Mio."). "lpa" (lakhs per annum) also says the pay is yearly.
 */
export const MONEY_SCALE_WORDS: Readonly<Record<string, number>> = {
  k: 1e3,
  thousand: 1e3,
  mil: 1e3,
  tsd: 1e3,
  l: 1e5,
  lakh: 1e5,
  lakhs: 1e5,
  lac: 1e5,
  lacs: 1e5,
  lpa: 1e5,
  m: 1e6,
  mm: 1e6,
  mn: 1e6,
  million: 1e6,
  millions: 1e6,
  millionen: 1e6,
  mio: 1e6,
  millon: 1e6,
  millones: 1e6,
  milhao: 1e6,
  milhoes: 1e6,
  cr: 1e7,
  crore: 1e7,
  crores: 1e7,
  b: 1e9,
  bn: 1e9,
  billion: 1e9,
  mrd: 1e9,
  milliard: 1e9,
  milliarden: 1e9,
};

/** Words between two amounts that make them a range ("30 to 40 lakh", "60-70k"). Stored folded. */
export const PAY_RANGE_WORDS: readonly string[] = [
  "-",
  "~",
  "to",
  "till",
  "bis",
  "a",
  "au",
  "hasta",
  "ate",
  "tot",
  "do",
];

/** Words before a lone amount that make it a maximum ("up to $200k"). Stored folded. */
export const PAY_UP_TO_WORDS: readonly string[] = [
  "up to",
  "upto",
  "max",
  "maximum",
  "bis zu",
  "jusqu'a",
  "hasta",
  "ate",
];

/** Stems spelled -ize in US English and -ise in UK English ("optim" → optimize / optimise). */
export const IZE_ISE_STEMS: readonly string[] = [
  "optim",
  "organ",
  "util",
  "priorit",
  "standard",
  "custom",
  "modern",
  "recogn",
  "special",
  "real",
  "minim",
  "maxim",
  "central",
  "visual",
  "summar",
  "author",
  "categor",
  "emphas",
  "final",
  "initial",
  "normal",
  "synchron",
  "container",
  "virtual",
  "monet",
  "personal",
  "local",
];

/** Other [US, UK] spelling pairs, whole words. */
export const US_UK_SPELLINGS: readonly (readonly [string, string])[] = [
  ["color", "colour"],
  ["colors", "colours"],
  ["colored", "coloured"],
  ["colorful", "colourful"],
  ["behavior", "behaviour"],
  ["behaviors", "behaviours"],
  ["behavioral", "behavioural"],
  ["favor", "favour"],
  ["favorite", "favourite"],
  ["favorable", "favourable"],
  ["labor", "labour"],
  ["honor", "honour"],
  ["center", "centre"],
  ["centers", "centres"],
  ["centered", "centred"],
  ["defense", "defence"],
  ["modeling", "modelling"],
  ["modeled", "modelled"],
  ["traveling", "travelling"],
  ["traveled", "travelled"],
  ["canceled", "cancelled"],
  ["canceling", "cancelling"],
  ["labeled", "labelled"],
  ["labeling", "labelling"],
  ["catalog", "catalogue"],
  ["analyze", "analyse"],
  ["analyzed", "analysed"],
  ["analyzing", "analysing"],
  ["enroll", "enrol"],
  ["enrollment", "enrolment"],
  ["fulfill", "fulfil"],
  ["fulfillment", "fulfilment"],
];
