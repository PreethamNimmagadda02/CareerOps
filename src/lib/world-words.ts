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
  // English
  "work-from-home",
  // Spanish
  "remotos",
  "remotas",
  "remotamente",
  "trabajo remoto",
  "trabajo a distancia",
  "trabajar a distancia",
  "empleo a distancia",
  "trabajo desde casa",
  "trabajar desde casa",
  "trabaja desde casa",
  "trabajo en casa",
  // Portuguese
  "tele-trabalho",
  "trabalho remoto",
  "trabalho a distancia",
  "trabalho em casa",
  "trabalhar de casa",
  "trabalhe de casa",
  // French
  "tele-travail",
  "travail a domicile",
  "travail a la maison",
  "travail en distanciel",
  // Italian
  "smart working",
  "smart-working",
  "smartworking",
  "lavoro agile",
  "lavoro da remoto",
  "lavoro a distanza",
  "lavoro da casa",
  "lavorare da casa",
  // German
  "home-office",
  "mobile arbeit",
  "mobilarbeit",
  "telearbeit",
  "heimarbeit",
  "remotearbeit",
  "arbeit von zu hause",
  "arbeiten von zu hause",
  "von zu hause",
  "ortsunabhangig",
  "ortsunabhangiges arbeiten",
  // Dutch
  "thuiswerk",
  "thuiswerken",
  "telewerken",
  "werk op afstand",
  "werken op afstand",
  "op afstand werken",
  "werk vanuit huis",
  "werken vanuit huis",
  // Polish
  "zdalny",
  "zdalne",
  "zdalnej",
  "praca zdalna",
  "pracy zdalnej",
  "praca z domu",
  "telepraca",
  // Swedish
  "distansarbete",
  "distansjobb",
  "pa distans",
  "hemarbete",
  "hemifran",
  // Danish and Norwegian
  "fjernarbejde",
  "fjernarbeid",
  "hjemmearbejde",
  "hjemmearbeid",
  "hjemmekontor",
  "hjemmefra",
  // Finnish
  "etatyona",
  "etatyossa",
  "etatyomahdollisuus",
  "etatoissa",
  // Czech
  "prace na dalku",
  "prace z domova",
  "vzdalene",
  "vzdalena prace",
  // Turkish
  "evden calisma",
  "home ofis",
  // Russian
  "удаленная",
  "удаленныи",
  "удаленнои",
  "удаленном",
  "удаленное",
  "удаленка",
  "удаленке",
  "на удаленке",
  "удаленная работа",
  "удаленнои работы",
  "дистанционно",
  "дистанционная работа",
  "дистанционныи формат",
  "работа из дома",
  "работа на дому",
  // Ukrainian
  "віддалено",
  "віддалена",
  "віддалении",
  "віддаленоі",
  "віддалена робота",
  "віддаленоі роботи",
  "дистанціино",
  "дистанціина робота",
  "робота з дому",
  "робота вдома",
  // Arabic
  "العمل عن بعد",
  "عمل عن بعد",
  "وظيفة عن بعد",
  "وظايف عن بعد",
  "دوام عن بعد",
  "العمل من المنزل",
  "عمل من المنزل",
  "العمل من البيت",
  // Hebrew
  "עבודה מרחוק",
  "משרה מרחוק",
  "עבודה מהבית",
  // Hindi
  "रिमोट",
  "घर से काम",
  "घर से कार्य",
  "वर्क फ्रॉम होम",
  "दूरस्थ कार्य",
  // Japanese
  "テレワーク",
  "在宅勤務",
  "在宅ワーク",
  "自宅勤務",
  "完全在宅",
  // Korean
  "원격근무",
  "원격가능",
  "원격근무가능",
  "재택근무",
  "재택근무가능",
  "재택가능",
  "리모트",
  "리모트근무",
  // Chinese, simplified then traditional
  "在家办公",
  "在家工作",
  "居家办公",
  "居家工作",
  "遠端工作",
  "遠端辦公",
  "遠距工作",
  "遠距辦公",
  "遠程工作",
  "遠程辦公",
  "在家辦公",
  "居家辦公",
  "在家上班",
  "居家上班",
  // Indonesian
  "kerja jarak jauh",
  "bekerja jarak jauh",
  "kerja dari rumah",
  "bekerja dari rumah",
  // Vietnamese
  "lam viec tu xa",
  "lam viec tai nha",
  // Thai
  "ทํางานจากที่บ้าน",
  "ทํางานที่บ้าน",
  "ทํางานจากบ้าน",
  "ทํางานทางไกล",
  "ทํางานระยะไกล",
  "เวิร์คฟรอมโฮม",
];

/**
 * Words of the phrases above that are also a place's name: "Mobile, AL". By themselves they are no
 * filler; the whole phrase ("mobile Arbeit") still is.
 */
export const REMOTE_WORDS_THAT_ARE_PLACES: readonly string[] = ["mobile"];

/**
 * Words for "from home" and "at a distance" that are also in the names of other things ("Educación
 * a Distancia", 在宅医療 is home care). They say a job is remote only when nothing but
 * `WORK_WORDS` and filler stands before them, or around them in a run with no spaces: "Modalidad a
 * distancia", 在宅可.
 */
export const WEAK_REMOTE_WORDS: readonly string[] = [
  // Spanish and Portuguese
  "a distancia",
  "desde casa",
  // French
  "en distanciel",
  // Italian
  "a distanza",
  "da casa",
  // Dutch
  "op afstand",
  "vanuit huis",
  // Polish and Czech
  "z domu",
  "na dalku",
  "z domova",
  // Finnish
  "etana",
  // Turkish
  "evden",
  // Russian
  "из дома",
  // Arabic
  "عن بعد",
  "من المنزل",
  "من البيت",
  // Hebrew
  "מרחוק",
  "מהבית",
  // Japanese
  "在宅",
  // Korean
  "재택",
  // Chinese
  "遠端",
  "遠距",
  "遠程",
  // Indonesian
  "jarak jauh",
  "dari rumah",
  // Vietnamese
  "tu xa",
  "tai nha",
  // Thai
  "รีโมท",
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
 * Words for work, how much of it and how it is done, that stand beside a remote word without naming
 * a place ("Trabajo remoto", "Praca zdalna", リモート勤務可). Each entry is a word or a phrase.
 * Nationwide words that could be any country's (全国) and negations (不可) don't belong here: what
 * the reader doesn't know keeps a remote role from reading as open to anyone.
 */
export const WORK_WORDS: readonly string[] = [
  // Spanish and Portuguese
  "trabajo",
  "trabajar",
  "empleo",
  "puesto",
  "vacante",
  "modalidad",
  "modelo",
  "formato",
  "oferta",
  "jornada",
  "tiempo",
  "completo",
  "completa",
  "totalmente",
  "completamente",
  "parcial",
  "parcialmente",
  "hibrido",
  "hibrida",
  "posible",
  "posibilidad",
  "opcion",
  "opcional",
  "trabalho",
  "trabalhar",
  "vaga",
  "vagas",
  "emprego",
  "regime",
  "modalidade",
  "tempo",
  "integral",
  "inteiramente",
  "possivel",
  "opcao",
  // French
  "travail",
  "poste",
  "emploi",
  "offre",
  "complet",
  "complete",
  "totalement",
  "completement",
  "entierement",
  "partiel",
  "partielle",
  "partiellement",
  "temps",
  "plein",
  "hybride",
  "possibilite",
  // Italian
  "lavoro",
  "lavorare",
  "posizione",
  "offerta",
  "modalita",
  "pieno",
  "interamente",
  "parziale",
  "parzialmente",
  "ibrido",
  "ibrida",
  "possibile",
  "possibilita",
  // German
  "arbeit",
  "arbeiten",
  "arbeitsplatz",
  "arbeitsort",
  "stelle",
  "moglich",
  "moeglich",
  "vollstandig",
  "vollstaendig",
  "komplett",
  "teilweise",
  "vollzeit",
  "teilzeit",
  "hybrides",
  "festanstellung",
  "unbefristet",
  "bis zu",
  // Dutch
  "werk",
  "werken",
  "baan",
  "functie",
  "volledig",
  "gedeeltelijk",
  "deels",
  "mogelijk",
  "voltijd",
  "deeltijd",
  // Polish
  "praca",
  "pracy",
  "stanowisko",
  "mozliwosc",
  "mozliwa",
  "mozliwe",
  "calkowicie",
  "w pelni",
  "czesciowo",
  "hybrydowa",
  "hybrydowo",
  "hybrydowy",
  "tryb",
  "pelny etat",
  // Swedish, Danish and Norwegian
  "arbete",
  "arbeta",
  "jobb",
  "jobba",
  "tjanst",
  "helt",
  "delvis",
  "mojligt",
  "mojlighet",
  "heltid",
  "deltid",
  "arbejde",
  "arbeid",
  "stilling",
  "fuldt",
  "fullt",
  "delvist",
  "muligt",
  "mulig",
  "mulighed",
  "mulighet",
  "fuldtid",
  // Finnish
  "tyo",
  "tyopaikka",
  "kokonaan",
  "taysin",
  "osittain",
  "mahdollinen",
  "mahdollista",
  "mahdollisuus",
  "hybridi",
  // Czech
  "prace",
  "pozice",
  "plne",
  "zcela",
  "castecne",
  "mozna",
  "mozne",
  "mozny",
  "moznost",
  "hybridni",
  "plny uvazek",
  // Turkish
  "calisma",
  "tamamen",
  "kismen",
  "tam zamanli",
  "yari zamanli",
  "hibrit",
  "pozisyon",
  "mumkun",
  "imkani",
  // Russian
  "работа",
  "работы",
  "работе",
  "вакансия",
  "вакансии",
  "полностью",
  "частично",
  "полная занятость",
  "гибрид",
  "гибридныи",
  "гибридная",
  "гибридно",
  "формат",
  "возможна",
  "возможно",
  "возможность",
  // Ukrainian
  "робота",
  "роботи",
  "вакансія",
  "повністю",
  "частково",
  "повна заинятість",
  "гібрид",
  "гібридна",
  "гібриднии",
  "гібридно",
  "можлива",
  "можливо",
  // Arabic
  "عمل",
  "العمل",
  "وظيفة",
  "وظايف",
  "دوام",
  "كامل",
  "بالكامل",
  "جزيي",
  "هجين",
  "متاح",
  "ممكن",
  // Hebrew
  "עבודה",
  "משרה",
  "משרות",
  "מלאה",
  "חלקית",
  "היברידי",
  "היברידית",
  "אפשרות",
  "אפשרי",
  "לגמרי",
  // Hindi
  "काम",
  "कार्य",
  "नौकरी",
  "पूर्णकालिक",
  "अंशकालिक",
  "पूरी तरह",
  "पूर्णतः",
  "हाइब्रिड",
  // Japanese
  "勤務",
  "可",
  "可能",
  "フル",
  "完全",
  "ワーク",
  "仕事",
  "求人",
  "募集",
  "正社員",
  "契約社員",
  "業務委託",
  "のみ",
  "あり",
  "相談",
  "応相談",
  "併用",
  "一部",
  "中心",
  "メイン",
  "ハイブリッド",
  // Korean
  "근무",
  "가능",
  "업무",
  "전면",
  "완전",
  "풀",
  "정규직",
  "계약직",
  "포지션",
  "하이브리드",
  "부분",
  "일부",
  "병행",
  // Chinese, simplified then traditional
  "工作",
  "办公",
  "上班",
  "职位",
  "岗位",
  "全职",
  "兼职",
  "支持",
  "纯",
  "部分",
  "混合",
  "灵活",
  "为主",
  "辦公",
  "職位",
  "職缺",
  "崗位",
  "全職",
  "兼職",
  "支援",
  "純",
  "彈性",
  "為主",
  // Indonesian
  "kerja",
  "pekerjaan",
  "lowongan",
  "posisi",
  "penuh waktu",
  "paruh waktu",
  "sepenuhnya",
  "sebagian",
  // Vietnamese
  "lam viec",
  "cong viec",
  "toan thoi gian",
  "ban thoi gian",
  "hoan toan",
  // Thai
  "ทํางาน",
  "งาน",
  "แบบ",
  "เต็มเวลา",
  "พาร์ทไทม์",
  "ไฮบริด",
  "ได้",
];

/**
 * Words for where the work is done that start with what is also a place code in capitals:
 * "ON-SITE" isn't in Ontario, nor "IN-OFFICE" in Indiana. Each is stored folded.
 */
export const HYPHENATED_WORK_WORDS: readonly string[] = [
  "on-site",
  "on-premise",
  "on-premises",
  "on-call",
  "in-office",
  "in-person",
  "in-house",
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
  // German, Dutch, French and Italian
  "ohne",
  "keinen",
  "geen",
  "sans",
  "aucun",
  "senza",
  // Polish and Czech
  "bez",
  "nie",
  "neni",
  // Swedish, Danish, Norwegian and Finnish
  "ingen",
  "inget",
  "inte",
  "ikke",
  "ei",
  // Russian and Ukrainian
  "без",
  "не",
  "немає",
  // Arabic and Hebrew
  "لا",
  "بدون",
  "لا يوجد",
  "ללא",
  "אין",
  "לא",
  // Indonesian, Vietnamese
  "tanpa",
  "tidak",
  "khong",
];

/** Words that, directly after a remote word, say the role is not remote (リモート不可). */
export const NEGATION_AFTER_WORDS: readonly string[] = [
  "不可",
  "なし",
  "無し",
  "不支持",
  "불가",
  "불가능",
  "없음",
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

/**
 * The words that tell the eligibility judge a job location, remote limit or work authorization
 * takes a place out ("Remote, besides the US", "India excluded"). Text holding one with a place on
 * its side pins no country, so no reading of the exclusion can ever block. `before` words take out
 * the place after them, as `EXCLUSION_WORDS` (which count too) do; `after` words the place before
 * them. Japanese, Chinese and Korean words are in both, since they usually follow the place
 * ("日本を除く", "中国以外"). For Chinese 除…外 ("除中国外"), 除 before the place is enough; 外
 * alone is left out, as it is part of many place names (上海外滩, 外神田). Matched as whole words
 * in folded text where every dash is "-", so "non" also reads "non-US" and "Non–US". Each entry
 * is stored folded.
 */
export const EXCLUSION_CUE_WORDS: Readonly<Record<"before" | "after", readonly string[]>> = {
  before: [
    // English
    "except",
    "excepting",
    "excluding",
    "excl",
    "but",
    "other than",
    "outside of",
    "outside",
    "besides",
    "barring",
    "aside from",
    "apart from",
    "without",
    "w/o",
    "w/out",
    "not",
    "no",
    "non",
    "ex-",
    "ex.",
    "ex",
    "save",
    "minus",
    // German
    "ausser",
    "ausgenommen",
    "nicht",
    // French
    "sauf",
    "hors",
    // Spanish, Portuguese and Italian ("salvo" is also a place, Salvo NC, but only a place
    // after it counts)
    "excepto",
    "exceto",
    "salvo",
    "menos",
    "fora do",
    "fora da",
    "tranne",
    "eccetto",
    // Dutch
    "behalve",
    "uitgezonderd",
    // Polish
    "oprocz",
    // Russian
    "кроме",
    // Japanese, Chinese, Korean
    "除く",
    "除外",
    "以外",
    "除了",
    "除",
    "제외",
  ],
  after: [
    "excluded",
    "not available",
    "not eligible",
    "not open",
    "n/a",
    "ineligible",
    "not allowed",
    "not permitted",
    "not supported",
    "exempted",
    // "excl" too, for a value whose closing dot was trimmed as it parsed ("Canada excl.")
    "excl.",
    "excl",
    "除く",
    "除外",
    "以外",
    "제외",
  ],
};

/**
 * Words a list of required languages puts beside a language to say which variant of it, not which
 * language: "Spanish, Latin American", "Chinese, Traditional". The eligibility judge skips such a
 * part, as it skips a region ("Latin America", which `geo/regions.ts` knows), a country or its
 * people ("Brazil", "Brazilian") and level words alone ("C1"), so none of them reads as a language
 * the user lacks: "Latin American" is never Latin. Each entry is stored as its `nameKey`.
 */
export const LANGUAGE_VARIANT_WORDS: readonly string[] = [
  "latin american",
  "latinoamericano",
  "north american",
  "south american",
  "central american",
  "european",
  "simplified",
  "traditional",
  "cyrillic",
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
 * Period words that are also everyday text ("Pittsburgh, PA", "9 am to 5 pm", "5 p.m."): they
 * count only right after the amount, its scale or its currency. Each is in PAY_PERIOD_WORDS.
 */
export const PAY_PERIOD_RIGHT_AFTER_WORDS: readonly string[] = ["pa", "p.a.", "pm", "p.m."];

/**
 * Words that name a day or a week, on their own or inside a longer phrase ("a day", "day rate").
 * The app keeps no pay per day or week, so an amount beside one isn't read into the salary fields.
 * Stored folded.
 */
export const PAY_DAY_WEEK_WORDS: readonly string[] = [
  "day",
  "days",
  "daily",
  "diem",
  "pd",
  "p.d.",
  "week",
  "weeks",
  "weekly",
  "wk",
  "pw",
  "p.w.",
  "tag",
  "tage",
  "taglich",
  "tagessatz",
  "woche",
  "wochen",
  "wochentlich",
  "jour",
  "jours",
  "journalier",
  "tjm",
  "semaine",
  "semaines",
  "hebdomadaire",
  "dia",
  "dias",
  "diario",
  "diaria",
  "semana",
  "semanas",
  "semanal",
  "giorno",
  "giorni",
  "giornaliero",
  "settimana",
  "settimane",
  "settimanale",
  "dag",
  "dagen",
  "dagtarief",
  "weken",
  "dzien",
  "dni",
  "dziennie",
  "tydzien",
  "tygodniowo",
  "hari",
  "harian",
  "minggu",
  "mingguan",
  "日給",
  "週給",
  "日薪",
  "周薪",
  "週薪",
  "/日",
  "/天",
  "/周",
  "/週",
  "每天",
  "每日",
  "每周",
  "每週",
  "일급",
  "주급",
];

/**
 * US retirement plans named after a number: no amount, unless a currency stands before it
 * ("$401k"). Stored folded.
 */
export const RETIREMENT_PLAN_NAMES: readonly string[] = ["401k", "401(k)", "403b", "403(b)"];

/**
 * Scale words right after a number, stored folded, each with what it multiplies the number by
 * ("30 lakh", "1.2 crore", "180k", "2,5 Mio."). "lpa" (lakhs per annum) also says the pay is yearly.
 * The Japanese, Chinese and Korean scales are one character, written straight after the number
 * and before the currency ("500万円", "2万元", "5000만원").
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
  万: 1e4,
  萬: 1e4,
  億: 1e8,
  亿: 1e8,
  만: 1e4,
  억: 1e8,
};

/**
 * Han and Hangul letters for ten, a hundred and a thousand. A digit before one is part of a number
 * written in words ("1억 2천만원"), which isn't read.
 */
export const CJK_NUMBER_LETTERS: readonly string[] = ["十", "百", "千", "십", "백", "천"];

/**
 * Words between two amounts that make them a range ("30 to 40 lakh", "60-70k", "400〜600万円").
 * Stored folded.
 */
export const PAY_RANGE_WORDS: readonly string[] = [
  "-",
  "~",
  "〜",
  "to",
  "till",
  "bis",
  "a",
  "au",
  "hasta",
  "ate",
  "tot",
  "do",
  "到",
  "から",
];

/** Words that may close a range after its second amount ("400万から600万円まで"). Stored folded. */
export const PAY_RANGE_END_WORDS: readonly string[] = ["まで"];

/**
 * Words before the first of two amounts that make an "and" word between them a range word:
 * "between 100k and 120k", "entre 30 y 40 mil", "zwischen 50.000 und 60.000 €". Stored folded.
 */
export const PAY_BETWEEN_WORDS: readonly string[] = ["between", "entre", "zwischen"];

/** The "and" words that join a range after a PAY_BETWEEN_WORDS word, and only then. Stored folded. */
export const PAY_BETWEEN_AND_WORDS: readonly string[] = ["and", "y", "e", "et", "und"];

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

/** The US endings of IZE_ISE_STEMS, longest first; ISE_ENDINGS has the UK one at the same index. */
export const IZE_ENDINGS: readonly string[] = [
  "izations",
  "ization",
  "izers",
  "izer",
  "izing",
  "ized",
  "izes",
  "ize",
];

/** The UK endings of IZE_ISE_STEMS, in IZE_ENDINGS' order. */
export const ISE_ENDINGS: readonly string[] = [
  "isations",
  "isation",
  "isers",
  "iser",
  "ising",
  "ised",
  "ises",
  "ise",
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

// ——— Job page words (Part 4) ———

/**
 * Job-title nouns in other languages, as whole words: entwickler, developpeur, ingeniero, desenvolvedor,
 * sviluppatore, ontwikkelaar, programista, разработчик, エンジニア, 工程师, 개발자, ky su, insinyur, …
 * Gender markers (m/w/d and the like) are in `JOB_GENDER_MARKERS`.
 * Words that are also everyday English (chef, commercial, stage, contact, charge) are left out, and so
 * are the English titles the page reader already knows. So are words that are also everyday in their
 * own language: adjectives (tecnico, responsable), plurals that read like the singular (medarbetare,
 * mitarbeiter), and words that mostly head non-job links (nhan vien, quan ly).
 */
export const JOB_TITLE_WORDS: readonly string[] = [
  // German
  "entwickler",
  "entwicklerin",
  "ingenieur",
  "ingenieurin",
  "werkstudent",
  "werkstudentin",
  "praktikant",
  "praktikantin",
  "azubi",
  "auszubildende",
  "auszubildender",
  "berater",
  "beraterin",
  "leiter",
  "leiterin",
  "teamleiter",
  "teamleiterin",
  "projektleiter",
  "projektleiterin",
  "abteilungsleiter",
  "abteilungsleiterin",
  "bereichsleiter",
  "bereichsleiterin",
  "gruppenleiter",
  "gruppenleiterin",
  "filialleiter",
  "filialleiterin",
  "standortleiter",
  "standortleiterin",
  "vertriebsleiter",
  "vertriebsleiterin",
  "betriebsleiter",
  "betriebsleiterin",
  "produktionsleiter",
  "produktionsleiterin",
  "bauleiter",
  "bauleiterin",
  "schichtleiter",
  "schichtleiterin",
  "lagerleiter",
  "lagerleiterin",
  "marktleiter",
  "marktleiterin",
  "niederlassungsleiter",
  "niederlassungsleiterin",
  "werkstattleiter",
  "werkstattleiterin",
  "kitaleiter",
  "kitaleiterin",
  "einrichtungsleiter",
  "einrichtungsleiterin",
  "objektleiter",
  "objektleiterin",
  "sachbearbeiter",
  "sachbearbeiterin",
  "mitarbeiterin",
  "techniker",
  "technikerin",
  "referent",
  "referentin",
  "spezialist",
  "spezialistin",
  "fachkraft",
  "programmierer",
  "programmiererin",
  "wissenschaftler",
  "wissenschaftlerin",
  "architekt",
  "architektin",
  "buchhalter",
  "buchhalterin",
  "verkaufer",
  "verkauferin",
  "fahrer",
  "fahrerin",
  // French
  "developpeur",
  "developpeuse",
  "stagiaire",
  "alternant",
  "alternante",
  "apprenti",
  "apprentie",
  "conseiller",
  "conseillere",
  "directeur",
  "directrice",
  "technicien",
  "technicienne",
  "infirmier",
  "infirmiere",
  "vendeur",
  "vendeuse",
  "redacteur",
  "redactrice",
  "analyste",
  "architecte",
  "gestionnaire",
  "chercheur",
  "chercheuse",
  // Spanish
  "ingeniero",
  "ingeniera",
  "desarrollador",
  "desarrolladora",
  "becario",
  "becaria",
  "pasante",
  "practicante",
  "analista",
  "gerente",
  "directora",
  "coordinador",
  "coordinadora",
  "especialista",
  "vendedor",
  "vendedora",
  "asistente",
  "programador",
  "programadora",
  "consultor",
  "consultora",
  "arquitecto",
  "arquitecta",
  "abogado",
  "abogada",
  "contador",
  "contadora",
  "enfermero",
  "enfermera",
  "jefe",
  "jefa",
  // Portuguese
  "desenvolvedor",
  "desenvolvedora",
  "estagiario",
  "estagiaria",
  "engenheiro",
  "engenheira",
  "coordenador",
  "coordenadora",
  "arquiteto",
  "arquiteta",
  "aprendiz",
  "assistente",
  "diretor",
  "diretora",
  // Italian
  "sviluppatore",
  "sviluppatrice",
  "ingegnere",
  "programmatore",
  "programmatrice",
  "tirocinante",
  "stagista",
  "consulente",
  "addetto",
  "addetta",
  "impiegato",
  "impiegata",
  "commesso",
  "commessa",
  "coordinatore",
  "coordinatrice",
  "direttore",
  "direttrice",
  "venditore",
  "venditrice",
  "progettista",
  "apprendista",
  "specialista",
  "architetto",
  "architetta",
  // Dutch
  "ontwikkelaar",
  "medewerker",
  "medewerkster",
  "stagiair",
  "adviseur",
  "beheerder",
  "teamleider",
  "projectleider",
  "verkoper",
  "technicus",
  "analist",
  "programmeur",
  // Polish
  "programista",
  "programistka",
  "inzynier",
  "specjalista",
  "specjalistka",
  "kierownik",
  "kierowniczka",
  "stazysta",
  "stazystka",
  "praktykant",
  "praktykantka",
  "asystent",
  "asystentka",
  "analityk",
  "konsultant",
  "doradca",
  "ksiegowy",
  "ksiegowa",
  "sprzedawca",
  "kierowca",
  "projektant",
  "projektantka",
  "pracownik",
  // Swedish, Danish and Norwegian
  "utvecklare",
  "udvikler",
  "utvikler",
  "ingenjor",
  "ingenior",
  "konsulent",
  "konsult",
  "medarbejder",
  "medarbeider",
  "radgivare",
  "radgiver",
  "saljare",
  "selger",
  "saelger",
  "projektledare",
  "prosjektleder",
  "tekniker",
  "koordinator",
  // Finnish
  "kehittaja",
  "ohjelmistokehittaja",
  "insinoori",
  "asiantuntija",
  "harjoittelija",
  "suunnittelija",
  "johtaja",
  "myyja",
  "esimies",
  "ohjelmoija",
  "koordinaattori",
  // Turkish
  "gelistirici",
  "gelistiricisi",
  "muhendis",
  "muhendisi",
  "uzmani",
  "yonetici",
  "yoneticisi",
  "stajyer",
  "danisman",
  "danismani",
  "mudur",
  "muduru",
  "programci",
  "teknisyen",
  "asistan",
  // Czech, Hungarian and Romanian
  "vyvojar",
  "inzenyr",
  "programator",
  "fejleszto",
  "mernok",
  "programozo",
  "dezvoltator",
  "inginer",
  // Greek
  "μηχανικος",
  "προγραμματιστης",
  "αναλυτης",
  "διευθυντης",
  // Russian and Ukrainian
  "разработчик",
  "программист",
  "инженер",
  "стажер",
  "менеджер",
  "аналитик",
  "специалист",
  "руководитель",
  "директор",
  "дизаинер",
  "тестировщик",
  "администратор",
  "консультант",
  "бухгалтер",
  "архитектор",
  "розробник",
  "інженер",
  "програміст",
  // Arabic and Hebrew
  "مهندس",
  "مطور",
  "مبرمج",
  "مدير",
  "محلل",
  "مصمم",
  "מהנדס",
  "מתכנת",
  "מפתח/ת",
  "מנהל/ת",
  "מתכנת/ת",
  // Japanese
  "エンジニア",
  "プログラマー",
  "デザイナー",
  "マネージャー",
  "アナリスト",
  "コンサルタント",
  "アーキテクト",
  "ディレクター",
  "スペシャリスト",
  "アシスタント",
  "インターン",
  "開発者",
  "技術者",
  "研究員",
  // Chinese
  "工程师",
  "工程師",
  "程序员",
  "程式設計師",
  "开发者",
  "设计师",
  "設計師",
  "经理",
  "經理",
  "分析师",
  "分析師",
  "顾问",
  "顧問",
  "专员",
  "專員",
  "实习生",
  "實習生",
  "主管",
  "总监",
  "總監",
  "架构师",
  "架構師",
  "研究员",
  "助理",
  // Korean
  "개발자",
  "엔지니어",
  "인턴",
  "디자이너",
  "매니저",
  "연구원",
  "컨설턴트",
  "담당자",
  "프로그래머",
  "분석가",
  "기획자",
  // Thai
  "วิศวกร",
  "นักพัฒนา",
  "โปรแกรมเมอร์",
  "ผู้จัดการ",
  "นักวิเคราะห์",
  // Vietnamese
  "ky su",
  "lap trinh vien",
  "chuyen vien",
  "thuc tap sinh",
  "giam doc",
  "truong phong",
  // Indonesian
  "insinyur",
  "pengembang",
  "magang",
  "analis",
  "manajer",
  "konsultan",
  "spesialis",
  "teknisi",
  "asisten",
  "perancang",
];

/**
 * Gender markers that close a job title in other languages: m/w/d, w/m/d, m/f/d, f/m/d, m/w/x, h/f, f/h,
 * m/v, m/k, m/w/div, d/m/w, (gn), (all genders). A marker counts as a role word only after some text
 * and only inside brackets, as the title's last token, or before a separator (a dash, "|" or a comma),
 * so "Chargé de recrutement (F/H)", "Développeur Backend H/F" and "Chargé d'affaires H/F - Nantes" are
 * titles, and "M/V Ever Given fleet" (a ship) is not. An entry that starts with a bracket, such as
 * "(gn)", brings its own brackets and counts wherever it stands after some text.
 */
export const JOB_GENDER_MARKERS: readonly string[] = [
  "m/w/d",
  "w/m/d",
  "m/f/d",
  "f/m/d",
  "m/w/x",
  "h/f",
  "f/h",
  "m/v",
  "m/k",
  "m/w/div",
  "d/m/w",
  "(gn)",
  "(all genders)",
];

/**
 * Endings of compound job titles (German, Dutch, Nordic, Finnish): entwickler, entwicklerin, ingenieur,
 * teamleiter, projektleiter, abteilungsleiter, berater, architekt, techniker, spezialist, referent,
 * mitarbeiter, ontwikkelaar, medewerker, utvecklare, udvikler, utvikler, kehittaja, asiantuntija,
 * insinoori, 개발자, 엔지니어, … Matched at the end of a longer word, with at least one letter before it, so
 * "Softwareentwickler", "Systemutvecklare" and "백엔드개발자" count, but "Unsere Mitarbeiter" and
 * "Halbleiter" don't. Whole words belong in `JOB_TITLE_WORDS`. The bare "leiter" is not an ending
 * ("Halbleiter" is a semiconductor), so only compounds that name a post are listed.
 */
export const JOB_TITLE_ENDINGS: readonly string[] = [
  // German
  "entwickler",
  "entwicklerin",
  "ingenieur",
  "ingenieurin",
  "teamleiter",
  "teamleiterin",
  "projektleiter",
  "projektleiterin",
  "abteilungsleiter",
  "abteilungsleiterin",
  "bereichsleiter",
  "bereichsleiterin",
  "gruppenleiter",
  "gruppenleiterin",
  "filialleiter",
  "filialleiterin",
  "standortleiter",
  "standortleiterin",
  "vertriebsleiter",
  "vertriebsleiterin",
  "betriebsleiter",
  "betriebsleiterin",
  "produktionsleiter",
  "produktionsleiterin",
  "bauleiter",
  "bauleiterin",
  "schichtleiter",
  "schichtleiterin",
  "lagerleiter",
  "lagerleiterin",
  "marktleiter",
  "marktleiterin",
  "niederlassungsleiter",
  "niederlassungsleiterin",
  "werkstattleiter",
  "werkstattleiterin",
  "kitaleiter",
  "kitaleiterin",
  "einrichtungsleiter",
  "einrichtungsleiterin",
  "objektleiter",
  "objektleiterin",
  "berater",
  "beraterin",
  "architekt",
  "architektin",
  "techniker",
  "technikerin",
  "spezialist",
  "spezialistin",
  "referent",
  "referentin",
  "mitarbeiter",
  "mitarbeiterin",
  "sachbearbeiter",
  "sachbearbeiterin",
  "programmierer",
  "programmiererin",
  "wissenschaftler",
  "wissenschaftlerin",
  // Dutch
  "ontwikkelaar",
  "medewerker",
  "adviseur",
  "beheerder",
  "analist",
  "programmeur",
  // Swedish, Danish and Norwegian
  "utvecklare",
  "udvikler",
  "utvikler",
  "ingenjor",
  "ingenior",
  "konsulent",
  "medarbetare",
  "medarbejder",
  "medarbeider",
  "radgivare",
  "radgiver",
  "tekniker",
  // Finnish
  "kehittaja",
  "asiantuntija",
  "insinoori",
  "suunnittelija",
  "johtaja",
  "ohjelmoija",
  "harjoittelija",
  // Korean
  "개발자",
  "엔지니어",
  "디자이너",
  "매니저",
  "컨설턴트",
  "프로그래머",
  "분석가",
];

/**
 * URL path words for job pages in other languages: karriere, stellenangebote, jobboerse,
 * vacatures, vacature, werken-bij, offres-emploi, recrutement, empleo, empleos, vacantes,
 * trabaja-con-nosotros, vagas, vaga, carreiras, trabalhe-conosco, lavora-con-noi, offerte-di-lavoro,
 * kariera, oferty-pracy, rekrutacja, jobb, lediga-jobb, ledige-stillinger, tyopaikat, kariyer,
 * is-ilanlari, vakansii. Matched as whole words in the folded path. The bare "stellen" and "emploi"
 * are left out: "antrag-stellen" (to file a request) and "mode-d-emploi" (instructions) aren't job pages.
 */
export const JOB_PATH_WORDS: readonly string[] = [
  // German
  "karriere",
  "stellenangebote",
  "stellenangebot",
  "stellenanzeigen",
  "offene-stellen",
  "jobboerse",
  // Dutch
  "vacatures",
  "vacature",
  "werken-bij",
  "solliciteren",
  // French
  "emplois",
  "offres-emploi",
  "offres-d-emploi",
  "offre-emploi",
  "recrutement",
  "carrieres",
  "rejoignez-nous",
  "nous-rejoindre",
  // Spanish
  "empleo",
  "empleos",
  "vacantes",
  "trabaja-con-nosotros",
  "ofertas-de-empleo",
  "ofertas-de-trabajo",
  "bolsa-de-trabajo",
  // Portuguese
  "vagas",
  "vaga",
  "carreiras",
  "empregos",
  "trabalhe-conosco",
  // Italian
  "lavora-con-noi",
  "offerte-di-lavoro",
  "posizioni-aperte",
  "carriere",
  // Polish
  "kariera",
  "oferty-pracy",
  "rekrutacja",
  // Swedish, Danish, Norwegian and Finnish
  "jobb",
  "lediga-jobb",
  "ledige-stillinger",
  "stillinger",
  "karriar",
  "rekrytering",
  "rekruttering",
  "tyopaikat",
  // Turkish
  "kariyer",
  "is-ilanlari",
  "acik-pozisyonlar",
  // Russian
  "vakansii",
  "вакансии",
  "карьера",
  // Asia
  "招聘",
  "採用",
  "求人",
  "채용",
  "zhaopin",
  "saiyo",
  "tuyen-dung",
  "lowongan",
  "karir",
];

/**
 * Legal and sign-in links in other languages, as whole words: datenschutz, datenschutzerklarung,
 * impressum, anmelden, politique de confidentialite, mentions legales, privacidad,
 * politica de privacidad, aviso legal, iniciar sesion, privacidade, politica de privacidade,
 * fazer login, informativa sulla privacy, accedi, privacybeleid, inloggen, polityka prywatnosci,
 * zaloguj sie. A title or a path with one of these is not a job, even on a job path in another language,
 * unless the title names a role ("Referent Datenschutz (m/w/d)" is a job). Matched against the title,
 * folded, and against the path with its hyphens read as spaces ("/mentions-legales"). A path that
 * already holds an English job word (job, career, apply, …) is not checked: it was a job link before.
 */
export const NOT_A_JOB_WORDS: readonly string[] = [
  // German
  "datenschutz",
  "datenschutzerklarung",
  "impressum",
  "anmelden",
  "abmelden",
  "registrieren",
  "nutzungsbedingungen",
  // French
  "politique de confidentialite",
  "mentions legales",
  "se connecter",
  "se deconnecter",
  "conditions generales",
  // Spanish
  "privacidad",
  "politica de privacidad",
  "aviso legal",
  "iniciar sesion",
  "cerrar sesion",
  "condiciones de uso",
  "terminos y condiciones",
  // Portuguese
  "privacidade",
  "politica de privacidade",
  "fazer login",
  "termos de uso",
  "termos e condicoes",
  // Italian
  "informativa sulla privacy",
  "accedi",
  "termini e condizioni",
  "condizioni generali",
  // Dutch
  "privacybeleid",
  "inloggen",
  "uitloggen",
  "algemene voorwaarden",
  // Polish
  "polityka prywatnosci",
  "zaloguj sie",
  "wyloguj sie",
  "regulamin",
];

/**
 * Words that only count in a URL path: agb, cgu, cgv, connexion. In a title they are too often something
 * else: CGV is a cinema chain and CGU a university, and "connexion" is an English word too ("Connexion
 * Point Cashier" is a job), so none of them is matched against a title.
 */
export const NOT_A_JOB_PATH_WORDS: readonly string[] = [
  // German
  "agb",
  // French
  "cgu",
  "cgv",
  "connexion",
];

/**
 * Whole link labels that are buttons, not titles: bewerben, jetzt bewerben, mehr erfahren, postuler,
 * en savoir plus, voir l'offre, aplicar, postular, postulate, ver mas, candidatar-se, saiba mais,
 * ver vaga, candidati, scopri di piu, solliciteer, lees meer, aplikuj, zobacz wiecej, ansok, las mer,
 * basvur, … A link with only one of these says nothing about the job, so the text around it is read
 * instead.
 */
export const CTA_LABELS: readonly string[] = [
  // German
  "bewerben",
  "jetzt bewerben",
  "online bewerben",
  "mehr erfahren",
  "mehr lesen",
  "weiterlesen",
  // French
  "postuler",
  "postuler maintenant",
  "postulez",
  "en savoir plus",
  "voir l'offre",
  "voir les offres",
  "voir plus",
  "lire la suite",
  // Spanish
  "aplicar",
  "aplicar ahora",
  "postular",
  "postularse",
  "postularme",
  "postulate",
  "ver mas",
  "leer mas",
  "mas informacion",
  "inscribirse",
  // Portuguese
  "candidatar-se",
  "candidate-se",
  "saiba mais",
  "ver vaga",
  "ver mais",
  "leia mais",
  // Italian
  "candidati",
  "candidati ora",
  "scopri di piu",
  "leggi di piu",
  "maggiori informazioni",
  "invia candidatura",
  // Dutch
  "solliciteer",
  "solliciteer nu",
  "lees meer",
  "meer info",
  "meer informatie",
  "bekijk vacature",
  // Polish
  "aplikuj",
  "aplikuj teraz",
  "zobacz wiecej",
  "dowiedz sie wiecej",
  "czytaj wiecej",
  "zobacz oferte",
  // Swedish, Danish, Norwegian and Finnish
  "ansok",
  "ansok nu",
  "las mer",
  "visa mer",
  "ansog",
  "laes mere",
  "les mer",
  "hae nyt",
  "lue lisaa",
  // Turkish
  "basvur",
  "basvuru yap",
  "daha fazla bilgi",
  "devamini oku",
  // Russian
  "откликнуться",
  "подробнее",
  "подать заявку",
  "узнать больше",
  // Japanese
  "応募する",
  "詳細を見る",
  "詳しく見る",
  "もっと見る",
  "エントリー",
  // Chinese
  "立即申请",
  "申请职位",
  "了解更多",
  "查看详情",
  "查看更多",
  "投递简历",
  // Korean
  "지원하기",
  "자세히 보기",
  "더 보기",
  // Vietnamese
  "ung tuyen",
  "ung tuyen ngay",
  "xem them",
  // Indonesian
  "lamar sekarang",
  "selengkapnya",
  "lihat detail",
];

/**
 * Sign-in walls and bot checks in other languages: anmelden, einloggen, passwort vergessen, konto erstellen,
 * se connecter, mot de passe oublie, creer un compte, iniciar sesion, olvidaste tu contrasena, crear cuenta,
 * fazer login, esqueceu a senha, criar conta, accedi, password dimenticata, inloggen, wachtwoord vergeten,
 * zaloguj sie, logga in, no soy un robot, nao sou um robo, … The English wording is in `jd.ts`.
 * Words that also turn up in real job text are left out, so a real description is not taken for a wall:
 * a bare "entrar", "registreren" and "cadastre-se" (the end of many Brazilian postings), "registrati" (also
 * "registered"), a Chinese "注册" (also "注册会计师"), and a Russian "войти в команду" or "зарегистрироваться
 * как самозанятый". "anmelden" and "accedi" stay: they are the usual sign-in links.
 */
export const SIGN_IN_WALL_WORDS: readonly string[] = [
  // German
  "anmelden",
  "einloggen",
  "passwort vergessen",
  "kennwort vergessen",
  "passwort zurucksetzen",
  "konto erstellen",
  "konto anlegen",
  "jetzt registrieren",
  "ich bin kein roboter",
  "zugriff verweigert",
  // French
  "se connecter",
  "connectez-vous",
  "mot de passe oublie",
  "creer un compte",
  "creer votre compte",
  "inscrivez-vous",
  "je ne suis pas un robot",
  "acces refuse",
  // Spanish
  "iniciar sesion",
  "inicia sesion",
  "olvidaste tu contrasena",
  "olvide mi contrasena",
  "has olvidado tu contrasena",
  "crear cuenta",
  "crear una cuenta",
  "registrate",
  "no soy un robot",
  "acceso denegado",
  // Portuguese
  "fazer login",
  "esqueceu a senha",
  "esqueci minha senha",
  "criar conta",
  "criar uma conta",
  "nao sou um robo",
  "acesso negado",
  // Italian
  "accedi",
  "password dimenticata",
  "hai dimenticato la password",
  "crea un account",
  "crea account",
  "non sono un robot",
  "accesso negato",
  // Dutch
  "inloggen",
  "wachtwoord vergeten",
  "account aanmaken",
  "ik ben geen robot",
  "toegang geweigerd",
  // Polish
  "zaloguj sie",
  "zapomniales hasla",
  "zapomnialas hasla",
  "zaloz konto",
  "utworz konto",
  "zarejestruj sie",
  "nie jestem robotem",
  // Swedish
  "logga in",
  "glomt losenord",
  "glomt ditt losenord",
  "skapa konto",
  "skapa ett konto",
  "registrera dig",
  "jag ar inte en robot",
  // Danish and Norwegian
  "log ind",
  "glemt adgangskode",
  "opret konto",
  "opret en konto",
  "jeg er ikke en robot",
  "logg inn",
  "glemt passord",
  "glemt passordet",
  "opprett konto",
  "opprett en konto",
  // Finnish
  "kirjaudu sisaan",
  "unohdin salasanan",
  "unohtuiko salasana",
  "luo tili",
  "rekisteroidy",
  "en ole robotti",
  // Turkish
  "giris yap",
  "oturum ac",
  "sifremi unuttum",
  "hesap olustur",
  "uye ol",
  "kayit ol",
  "ben robot degilim",
  // Russian
  "забыли пароль",
  "создать аккаунт",
  "авторизоваться",
  "я не робот",
  "доступ запрещен",
  // Japanese
  "ログイン",
  "パスワードを忘れた",
  "パスワードをお忘れ",
  "新規登録",
  "会員登録",
  "アカウント作成",
  "ロボットではありません",
  // Chinese
  "登录",
  "登錄",
  "登入",
  "忘记密码",
  "忘記密碼",
  "立即注册",
  "免费注册",
  "立即註冊",
  "我不是机器人",
  "我不是機器人",
  "验证码",
  "驗證碼",
  // Korean
  "로그인",
  "비밀번호 찾기",
  "비밀번호를 잊으셨나요",
  "회원가입",
  "계정 만들기",
  "로봇이 아닙니다",
];

/** The nine things a job description usually says. `jd.ts` counts how many of them a page has. */
export type JobTextSignal =
  | "responsibilities"
  | "requirements"
  | "qualifications"
  | "experience"
  | "skills"
  | "whatYouWillDo"
  | "aboutTheRole"
  | "youWill"
  | "benefits";

/**
 * Each of those in other languages (de, fr, es, pt, it, nl, pl, sv, da, no, fi, tr, ru, ja, zh, ko), as whole
 * words in folded text. For example, responsibilities: aufgaben, vos missions, responsabilidades, funciones,
 * mansioni, obowiazki, arbetsuppgifter; requirements: anforderungen, dein profil, profil recherche, requisitos,
 * requisiti, vereisten, wymagania; experience: erfahrung, experience, experiencia, esperienza, ervaring,
 * doswiadczenie; skills: kenntnisse, competences requises, habilidades, competenze, vaardigheden, umiejetnosci;
 * benefits: wir bieten, avantages, ofrecemos, beneficios, offriamo, wij bieden, oferujemy.
 * Words that are also English ("taken", "benefit", "missions", and the French plurals "experiences",
 * "exigences" and "competences") are left out or only kept in a longer phrase ("jouw taken", "vos missions",
 * "exigences du poste"), so an English page doesn't pass as a job description. Korean words end at a
 * space or mark, because a particle stuck to them would hide them.
 */
export const JOB_TEXT_WORDS: Readonly<Record<JobTextSignal, readonly string[]>> = {
  responsibilities: [
    // German
    "aufgaben",
    "aufgabengebiet",
    "aufgabenbereich",
    "verantwortlichkeiten",
    "tatigkeiten",
    "tatigkeitsbereich",
    // French
    "vos missions",
    "votre mission",
    "missions principales",
    "principales missions",
    "responsabilites",
    // Spanish and Portuguese
    "responsabilidades",
    "funciones",
    "tareas",
    "atribuicoes",
    "atividades",
    // Italian
    "mansioni",
    "responsabilita",
    "compiti",
    // Dutch
    "jouw taken",
    "je taken",
    "uw taken",
    "verantwoordelijkheden",
    "takenpakket",
    // Polish
    "obowiazki",
    "zakres obowiazkow",
    "zadania",
    // Swedish
    "arbetsuppgifter",
    "ansvarsomraden",
    "ansvarsomrade",
    // Danish and Norwegian
    "arbejdsopgaver",
    "ansvarsomrader",
    "opgaver",
    "arbeidsoppgaver",
    "oppgaver",
    // Finnish
    "tehtavat",
    "tyotehtavat",
    "tehtavasi",
    // Turkish
    "sorumluluklar",
    "gorevler",
    // Russian
    "обязанности",
    "задачи",
    // Japanese
    "業務内容",
    "仕事内容",
    "職務内容",
    "担当業務",
    // Chinese
    "岗位职责",
    "工作职责",
    "工作内容",
    "崗位職責",
    "工作職責",
    "工作內容",
    // Korean
    "담당업무",
    "주요업무",
    "주요 업무",
  ],
  requirements: [
    // German
    "anforderungen",
    "anforderungsprofil",
    "voraussetzungen",
    "dein profil",
    "ihr profil",
    "was du mitbringst",
    "was sie mitbringen",
    "wir erwarten",
    // French
    "profil recherche",
    "votre profil",
    "prerequis",
    "exigences du poste",
    "ce que nous recherchons",
    // Spanish and Portuguese
    "requisitos",
    "requerimientos",
    "perfil requerido",
    "perfil buscado",
    "tu perfil",
    "lo que buscamos",
    "pre-requisitos",
    // Italian
    "requisiti",
    "profilo richiesto",
    "profilo ricercato",
    "il tuo profilo",
    // Dutch
    "vereisten",
    "functie-eisen",
    "jouw profiel",
    "uw profiel",
    "wij vragen",
    // Polish
    "wymagania",
    "oczekiwania",
    "twoj profil",
    "czego oczekujemy",
    // Swedish, Danish and Norwegian
    "krav",
    "kravprofil",
    "din profil",
    // Finnish
    "vaatimukset",
    "odotamme sinulta",
    // Turkish
    "gereksinimler",
    // "aranan nitelikler" is left out: its "nitelikler" already counts as qualifications.
    "is gereksinimleri",
    // Russian
    "требования",
    // Japanese
    "必須要件",
    "必須条件",
    "応募要件",
    // Chinese
    "任职要求",
    "任職要求",
    "岗位要求",
    "崗位要求",
    "职位要求",
    "職位要求",
    // Korean
    "자격요건",
    "자격 요건",
  ],
  qualifications: [
    // German
    "qualifikationen",
    "qualifikation",
    // French
    "diplome",
    "diplomes",
    // Spanish
    "formacion academica",
    "titulacion",
    // Portuguese
    "qualificacoes",
    "formacao academica",
    "escolaridade",
    // Italian
    "qualifiche",
    "titolo di studio",
    "formazione",
    // Dutch
    "kwalificaties",
    "opleiding",
    "opleidingsniveau",
    // Polish
    "kwalifikacje",
    "wyksztalcenie",
    // Swedish, Danish and Norwegian
    "kvalifikationer",
    "utbildning",
    "uddannelse",
    "kvalifikasjoner",
    "utdanning",
    // Finnish
    "koulutus",
    "patevyys",
    "kelpoisuusvaatimukset",
    // Turkish
    "nitelikler",
    "egitim",
    // Russian
    "квалификация",
    "образование",
    // Japanese
    "応募資格",
    "応募条件",
    "歓迎要件",
    "歓迎条件",
    // Chinese
    "任职资格",
    "任職資格",
    "学历要求",
    "學歷要求",
    // Korean
    "지원자격",
    "우대사항",
    "우대 사항",
  ],
  experience: [
    // German
    "erfahrung",
    "erfahrungen",
    "berufserfahrung",
    // French
    "experience",
    // Spanish and Portuguese
    "experiencia",
    // Italian
    "esperienza",
    // Dutch
    "ervaring",
    "werkervaring",
    // Polish
    "doswiadczenie",
    "doswiadczenia",
    // Swedish
    "erfarenhet",
    "erfarenheter",
    // Danish and Norwegian
    "erfaring",
    // Finnish
    "kokemus",
    "kokemusta",
    "tyokokemus",
    // Turkish
    "deneyim",
    "deneyimi",
    "tecrube",
    // Russian
    "опыт",
    // Japanese
    "経験",
    // Chinese
    "工作经验",
    "工作經驗",
    "相关经验",
    "相關經驗",
    // Korean
    "경력",
    "경험",
  ],
  skills: [
    // German
    "kenntnisse",
    "fahigkeiten",
    "fertigkeiten",
    "kompetenzen",
    // French
    "competences requises",
    "competences recherchees",
    "competences techniques",
    "competences cles",
    "vos competences",
    // Spanish and Portuguese
    "habilidades",
    "competencias",
    "conocimientos",
    "conhecimentos",
    // Italian
    "competenze",
    "conoscenze",
    "abilita",
    // Dutch
    "vaardigheden",
    "competenties",
    "kennis",
    // Polish
    "umiejetnosci",
    "kompetencje",
    "znajomosc",
    // Swedish
    "kompetens",
    "kompetenser",
    "fardigheter",
    "kunskaper",
    // Danish
    "kompetencer",
    "faerdigheder",
    // Norwegian
    "kompetanse",
    "ferdigheter",
    "kunnskaper",
    // Finnish
    "taidot",
    "osaaminen",
    // Turkish
    "beceriler",
    "yetkinlikler",
    // Russian
    "навыки",
    "компетенции",
    "знания",
    "знание",
    // Japanese
    "スキル",
    "知識",
    // Chinese
    "技能",
    // Korean
    "역량",
    "스킬",
  ],
  whatYouWillDo: [
    // German
    "was dich erwartet",
    "was sie erwartet",
    "das erwartet dich",
    "das erwartet sie",
    "was du bei uns machst",
    // French
    "ce que vous ferez",
    "ce que tu feras",
    // Spanish
    "que haras",
    "tu dia a dia",
    // Portuguese
    "o que voce fara",
    "seu dia a dia",
    // Italian
    "cosa farai",
    "di cosa ti occuperai",
    // Dutch
    "wat ga je doen",
    "wat ga jij doen",
    // Polish
    "czym sie zajmiesz",
    // Danish and Norwegian
    "det skal du lave",
    "dette skal du gjore",
    // Finnish
    "mita teet",
    // Russian
    "что предстоит делать",
    "чем предстоит заниматься",
    "что нужно делать",
  ],
  aboutTheRole: [
    // German
    "stellenbeschreibung",
    "deine rolle",
    "ihre rolle",
    "uber die stelle",
    "uber die position",
    // French
    "description du poste",
    "descriptif du poste",
    "a propos du poste",
    "presentation du poste",
    // Spanish
    "descripcion del puesto",
    "descripcion del cargo",
    "descripcion de la vacante",
    "sobre el puesto",
    "acerca del puesto",
    "sobre el rol",
    "sobre la vacante",
    "acerca de la vacante",
    // Portuguese
    "descricao da vaga",
    "descricao do cargo",
    "sobre a vaga",
    "sobre o cargo",
    "sobre a oportunidade",
    // Italian
    "descrizione del ruolo",
    "descrizione della posizione",
    "informazioni sul ruolo",
    // Dutch
    "functieomschrijving",
    "functiebeschrijving",
    "over de functie",
    "over de rol",
    // Polish
    "opis stanowiska",
    "opis oferty",
    "o stanowisku",
    // Swedish, Danish and Norwegian
    "om rollen",
    "om tjansten",
    "om jobbet",
    "om stillingen",
    "stillingsbeskrivelse",
    // Finnish
    "tehtavan kuvaus",
    // Turkish
    "is tanimi",
    "pozisyon hakkinda",
    "pozisyon tanimi",
    // Russian
    "о вакансии",
    "описание вакансии",
    // Japanese
    "募集要項",
    "求人概要",
    "職務概要",
    // Chinese
    "职位描述",
    "職位描述",
    "岗位描述",
    "崗位描述",
    "职位介绍",
    "職位介紹",
    // Korean
    "포지션 소개",
    "직무 소개",
    "모집요강",
  ],
  youWill: [
    // German
    "du wirst",
    "sie werden",
    // French
    "vous serez",
    "vous allez",
    "tu seras",
    "vous aurez",
    "tu auras",
    // Spanish
    "tendras",
    "seras",
    "trabajaras",
    "formaras parte",
    "te encargaras",
    // Portuguese
    "voce vai",
    "voce ira",
    "voce sera",
    "voce atuara",
    // Italian
    "sarai",
    "lavorerai",
    "avrai",
    // Dutch
    "je gaat",
    "je zult",
    "u zult",
    // Polish
    "bedziesz",
    "zajmiesz sie",
    // Swedish
    "du kommer att",
    // Danish
    "du kommer til at",
    // Norwegian
    "du kommer til a",
    // Finnish
    "tulet tekemaan",
    "tulet olemaan",
    // Turkish
    "yapacaksiniz",
    "calisacaksiniz",
    "sorumlu olacaksiniz",
    // Russian
    "вы будете",
    "ты будешь",
    "вам предстоит",
    // Japanese
    "お任せします",
    "担当していただきます",
    // Chinese
    "你将",
    "您将",
    "你將",
    "您將",
    // Korean
    "담당하게 됩니다",
  ],
  benefits: [
    // German
    "wir bieten",
    "unser angebot",
    "das bieten wir",
    "deine vorteile",
    "ihre vorteile",
    "sozialleistungen",
    "zusatzleistungen",
    // French
    "avantages",
    "nous offrons",
    "nous vous offrons",
    "nous proposons",
    "nous vous proposons",
    // Spanish and Portuguese
    "ofrecemos",
    "beneficios",
    "prestaciones",
    "oferecemos",
    // Italian
    "offriamo",
    "vantaggi",
    // Dutch
    "wij bieden",
    "ons aanbod",
    "arbeidsvoorwaarden",
    "wat bieden wij",
    // Polish
    "oferujemy",
    "benefity",
    "nasza oferta",
    "warunki zatrudnienia",
    "zapewniamy",
    // Swedish
    "vi erbjuder",
    "formaner",
    // Danish and Norwegian
    "vi tilbyder",
    "fordele",
    "goder",
    "vi tilbyr",
    "fordeler",
    // Finnish
    "tarjoamme",
    "edut",
    // Turkish
    "yan haklar",
    // Russian
    "мы предлагаем",
    "условия работы",
    "преимущества",
    // Japanese
    "福利厚生",
    "待遇",
    // Chinese
    "福利",
    "我们提供",
    "我們提供",
    // Korean
    "복리후생",
  ],
};

/**
 * Titles that ask for applicants for future openings, in other languages. Folded and plain ASCII,
 * because Postgres matches them after `translate()` has removed the accents: initiativbewerbung,
 * spontanbewerbung, blindbewerbung, talentpool, candidature spontanee, candidatures spontanees,
 * vivier de talents, candidatura espontanea, candidaturas espontaneas, bolsa de talento, banco de talentos,
 * cadastro reserva, cadastro de reserva, candidatura spontanea, autocandidatura, open sollicitatie,
 * spontanansokan, uopfordret ansogning, apen soknad. They are matched anywhere in a title, as the English
 * ones are, so a recruiter's title such as "Talentpool Manager" matches too.
 */
export const OPEN_ENDED_TITLE_PHRASES: readonly string[] = [
  // German
  "initiativbewerbung",
  "spontanbewerbung",
  "blindbewerbung",
  "talentpool",
  // French
  "candidature spontanee",
  "candidatures spontanees",
  "vivier de talents",
  // Spanish
  "candidatura espontanea",
  "candidaturas espontaneas",
  "bolsa de talento",
  // Portuguese
  "banco de talentos",
  "cadastro reserva",
  "cadastro de reserva",
  // Italian
  "candidatura spontanea",
  "autocandidatura",
  // Dutch
  "open sollicitatie",
  // Swedish, Danish and Norwegian
  "spontanansokan",
  "uopfordret ansogning",
  "apen soknad",
];

/**
 * Job-description wording that says the posting itself is open-ended, in other languages. Folded and
 * plain ASCII, like the title phrases, but each is a small regular expression, because the words alone
 * are not enough: "constituer un vivier" is also a recruiter's or a salesperson's duty, and "cadastro
 * reserva" also sits in real postings ("Vagas: 2 + cadastro reserva") and in boilerplate about candidates
 * who were not hired. So each phrase names the posting as the subject: "cette offre vise a constituer un
 * vivier", "esta vaga e para cadastro reserva". Only groups, `|` and `?` are used, which Postgres reads too.
 */
export const OPEN_ENDED_JD_PHRASES: readonly string[] = [
  "(offre|annonce) (vise|visant) a constituer un vivier",
  "vaga (e )?(exclusivamente |somente |apenas )?(para|de) cadastro (de )?reserva",
];

/**
 * Company legal forms in scripts other than Latin, which `employerKey` drops from the start or
 * end of a name so "株式会社メルカリ", "メルカリ株式会社" and "メルカリ" share a key. Japanese,
 * Korean and Chinese forms are often written glued to the name; the Cyrillic ones stand as a
 * word of their own ("ООО «Яндекс»"). Latin forms ("Ltd", "GmbH") are a separate list in
 * sponsorship.ts.
 */
export const NON_LATIN_LEGAL_FORMS: readonly string[] = [
  // Japanese: kabushiki, yugen and godo kaisha
  "株式会社",
  "有限会社",
  "合同会社",
  // Korean: jusik and yuhan hoesa
  "주식회사",
  "유한회사",
  // Chinese: limited, joint-stock limited, and limited-liability company
  "有限公司",
  "股份有限公司",
  "有限责任公司",
  // Russian: OOO, AO, PAO, ZAO, OAO
  "ооо",
  "ао",
  "пао",
  "зао",
  "оао",
];

/**
 * English words that show a sentence is in English, whatever names it holds. "For", "have", "team"
 * and "working" aren't here: Danish, German and Italian ("smart working") use them too.
 */
export const ENGLISH_SENTENCE_WORDS: readonly string[] = [
  "the",
  "and",
  "with",
  "you",
  "your",
  "our",
  "we",
  "this",
  "are",
  "must",
  "years",
  "experience",
  "work",
  "hiring",
  "only",
  "from",
  "role",
];

/**
 * Common words of other languages written in Latin letters: small words, and words for work,
 * places and living somewhere. None is an English word, or part of a place or a name people write
 * in English ("Los Angeles", "Del Mar", "Des Moines", "Rio Grande do Sul", "Notre Dame").
 */
export const OTHER_LANGUAGE_WORDS: readonly string[] = [
  // German
  "und",
  "oder",
  "wir",
  "nur",
  "ohne",
  "innerhalb",
  "eine",
  "einen",
  "nicht",
  "auf",
  "auch",
  "zum",
  "zur",
  "unser",
  "unsere",
  "unserem",
  "kein",
  "keine",
  "wohnsitz",
  "wohnhaft",
  "zwingend",
  "arbeit",
  "arbeiten",
  "mobiles",
  "gesamten",
  "bundesgebiet",
  "mitarbeiter",
  "bewerber",
  "standort",
  "ausschliesslich",
  "moglich",
  "erforderlich",
  "erfahrung",
  "kenntnisse",
  // Dutch
  "het",
  "een",
  "voor",
  "binnen",
  "alleen",
  "wij",
  "jij",
  "jouw",
  "bij",
  "naar",
  "niet",
  "geen",
  "onze",
  "deze",
  "kunnen",
  "wordt",
  "zijn",
  "vanuit",
  "werken",
  "thuiswerken",
  "woonachtig",
  "ervaring",
  "kandidaten",
  "functie",
  "medewerker",
  // French
  "nous",
  "vous",
  "pour",
  "avec",
  "dans",
  "uniquement",
  "parrainage",
  "offrons",
  "votre",
  "sont",
  "cette",
  "depuis",
  "territoire",
  "candidats",
  "obligatoire",
  "obligatoirement",
  "entreprise",
  // Spanish and Portuguese
  "para",
  "por",
  "pero",
  "con",
  "tu",
  "ofrecemos",
  "patrocinio",
  "empresa",
  "trabajo",
  "residentes",
  "oferecemos",
  "trabalho",
  "somente",
  "apenas",
  "damos",
  "somos",
  "ajudamos",
  "necesitas",
  "tienes",
  "clientes",
  "experiencia",
  "desde",
  "dentro",
  "nuestro",
  "nuestra",
  "cualquier",
  "nosso",
  "nossa",
  "voce",
  "qualquer",
  "lugar",
  "candidatos",
  "territorio",
  "residencia",
  "residir",
  "vivir",
  "morar",
  "trabajar",
  "trabalhar",
  "equipo",
  "equipe",
  "buscamos",
  "puesto",
  "oferta",
  "vaga",
  // Italian
  "della",
  "nel",
  "offriamo",
  "sponsorizzazione",
  "lavoro",
  "visto",
  "inclusa",
  "degli",
  "delle",
  "gli",
  "dalla",
  "tutta",
  "anche",
  "nostra",
  "nostro",
  "presso",
  "nazionale",
  "residenza",
  "lavorare",
  "azienda",
  "candidati",
  "obbligatoria",
  "ricerchiamo",
  // Polish
  "tylko",
  "wylacznie",
  "oraz",
  "nie",
  "przez",
  "praca",
  "pracy",
  "miejsca",
  "dowolnego",
  "kraj",
  "kraju",
  "terenu",
  "terenie",
  "calej",
  "wymagane",
  "zamieszkania",
  "osoby",
  "kandydaci",
  // Czech and Slovak
  "pouze",
  "nebo",
  "jsme",
  "musi",
  "cele",
  "celeho",
  "prace",
  "domova",
  "domu",
  "republice",
  "republiky",
  "uzemi",
  "uzemia",
  "uzemie",
  "bydliste",
  "pobyt",
  "spolecnost",
  "dalku",
  "dialku",
  "odkudkoliv",
  "kdekoliv",
  // Swedish, Danish and Norwegian
  "och",
  "endast",
  "inom",
  "inte",
  "ikke",
  "kun",
  "tilbyr",
  "arbeta",
  "arbete",
  "arbeid",
  "arbejde",
  "hemifran",
  "hela",
  "landet",
  "bosatt",
  "bosat",
  "bopael",
  "distansarbete",
  "hjemmearbejde",
  "hjemmekontor",
  "sokande",
  "soker",
  "jobba",
  "foretag",
  "medarbejder",
  // Finnish
  "maassa",
  "tyo",
  "asua",
  "asuva",
  "asuvat",
  "tahansa",
  "voit",
  "tyoskennella",
  "edellyttaa",
  "haemme",
  "kotona",
  // Remote work
  "homeoffice",
  "telearbeit",
  "telewerk",
  "teletravail",
  "teletrabajo",
  "teletrabalho",
  "telelavoro",
  "remoto",
  "remota",
  "zdalna",
  "zdalnie",
  "distans",
  "etatyo",
  "uzaktan",
  "tavmunka",
  "kaugtoo",
  // Turkish, Indonesian, Vietnamese
  "icin",
  "yalnizca",
  "yang",
  "hanya",
  "untuk",
  "trong",
  "sadece",
  "calisma",
  "evden",
  "genelinde",
  "icinde",
  "ulke",
  "ikamet",
  "adaylar",
  "herhangi",
  "kerja",
  "bekerja",
  "rumah",
  "seluruh",
  "wilayah",
  "harus",
  "berdomisili",
  "jarak",
  "jauh",
  "kami",
  "perusahaan",
  "khong",
  "viec",
  // Romanian, Hungarian, Croatian, Slovenian and Baltic languages
  "lucru",
  "acasa",
  "toata",
  "doar",
  "pentru",
  "munca",
  "este",
  "oriunde",
  "distanta",
  "otthoni",
  "munka",
  "csak",
  "kizarolag",
  "lakohely",
  "belul",
  "vagy",
  "daljinu",
  "daljavo",
  "unutar",
  "kuce",
  "posao",
  "iskljucivo",
  "nuotolinis",
  "nuotoliniu",
  "darbas",
  "attalinats",
  "attalinati",
  "darbs",
  "tikai",
  "ainult",
  "kodukontor",
];
