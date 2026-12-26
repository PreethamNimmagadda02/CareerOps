/**
 * Country names as they stand inside a sentence, in any language the app reads: "innerhalb
 * Deutschlands", "z terenu Polski", "по России". They only check that a quote names a country the
 * app already read somewhere else. They never pin a location, so a rare clash with another word
 * can't put a job in a country.
 *
 * Many of these words also name a language or a people ("polski", "suomen", 日本 in 日本語), so
 * `namesPlace` believes one only where the sentence uses it for the place.
 *
 * Pure and synchronous, built on first use.
 */
import { countryNameIndex } from "./countries.js";
import { foldTextKeepingCase, nameKey, unicodeWordPattern } from "./fold.js";

/**
 * Case forms and common short names `countryNameIndex` doesn't have, by country: the country's own
 * language first, then the languages its neighbours advertise jobs in. Languages missing from
 * `Intl`'s list there (Croatian, Serbian, Baltic, Caucasian and Central Asian ones) have their own
 * names here.
 */
const SENTENCE_FORMS: Readonly<Record<string, readonly string[]>> = {
  AE: ["ОАЭ", "Emiraten", "الإمارات"],
  AL: ["Shqipëri", "Shqipëria", "Shqipërisë"],
  AM: ["Հայաստան", "Հայաստանում", "Հայաստանի", "Армении"],
  AT: ["Austrii", "Rakouska", "Rakousku", "Австрии", "Австрії"],
  AZ: ["Azərbaycan", "Azərbaycanda", "Азербайджана", "Азербайджане"],
  BA: ["Bosna i Hercegovina", "Bosni i Hercegovini", "Bosne i Hercegovine"],
  BD: ["বাংলাদেশে", "বাংলাদেশের"],
  BG: ["Bułgarii", "Болгарии", "Болгарії"],
  BY: ["Беларуси", "Белоруссии", "Рэспубліка Беларусь"],
  CH: ["Szwajcarii", "Švýcarska", "Švýcarsku", "Швейцарии", "Швейцарії"],
  CY: ["Κύπρου", "Кипра", "Кипре"],
  CZ: ["České republiky", "České republice", "Česku", "Česka", "Czechach", "Чехии", "Чехії"],
  DE: [
    "Niemiec",
    "Niemczech",
    "Německa",
    "Německu",
    "Германии",
    "Германию",
    "Німеччини",
    "Німеччині",
  ],
  EE: ["Eesti", "Eestis", "Eestist", "Эстонии"],
  ES: ["Hiszpanii", "Španělska", "Španělsku", "Испании", "Іспанії"],
  FI: ["Suomessa", "Suomen", "Suomesta", "Suomeen", "Финляндии"],
  FR: ["Francji", "Francii", "Франции", "Франції"],
  GB: [
    "UK",
    "Vereinigten Königreich",
    "Vereinigten Königreichs",
    "Wielkiej Brytanii",
    "Velké Británii",
    "Velké Británie",
    "Великобритании",
    "Великої Британії",
    "Великій Британії",
    "イギリス",
  ],
  GE: ["საქართველო", "საქართველოში", "საქართველოს", "Грузии", "Грузію", "Грузії"],
  GR: ["Ελλάδας", "Греции"],
  HR: ["Hrvatska", "Hrvatske", "Hrvatskoj", "Hrvatsku", "Chorwacji"],
  HU: ["Magyarországon", "Magyarországról", "Magyarország területén"],
  IE: ["Irlandii", "Ирландии"],
  IL: ["Израиля", "Израиле", "Ізраїлю", "Ізраїлі"],
  IN: [
    "इंडिया",
    "भारतात",
    "भारतातील",
    "ভারতে",
    "ভারতের",
    "இந்தியாவில்",
    "భారతదేశంలో",
    "ఇండియాలో",
    "Индии",
  ],
  IT: ["Włoch", "Włoszech", "Itálii", "Италии", "Італії"],
  JP: ["Японии", "Японію"],
  KR: ["한국", "남한"],
  KZ: ["Қазақстан", "Қазақстанда", "Казахстана", "Казахстане"],
  LT: ["Lietuva", "Lietuvos", "Lietuvoje", "Litwy", "Litwie", "Литвы", "Литве"],
  LV: ["Latvija", "Latvijas", "Latvijā", "Łotwy", "Łotwie", "Латвии"],
  MD: ["Молдовы", "Молдове"],
  ME: ["Crna Gora", "Crnoj Gori", "Crne Gore"],
  MK: ["Северна Македонија"],
  NL: [
    "Niederlanden",
    "Holandii",
    "Niderlandów",
    "Nizozemska",
    "Nizozemsku",
    "Нидерландов",
    "Нидерландах",
  ],
  NO: ["Noreg", "Norwegii", "Норвегии"],
  PL: ["Polski", "Polsce", "Polskę", "Polsku", "Польши", "Польше", "Польшу", "Польщі", "Польщу"],
  PT: ["Portugalii", "Portugalska", "Portugalsku", "Португалии"],
  RO: ["României", "Rumunii", "Rumunska", "Rumunsku", "Румынии"],
  RS: ["Srbija", "Srbije", "Srbiji", "Србија", "Србије", "Србији", "Serbii", "Сербии"],
  RU: ["России", "Россию", "Россией", "РФ", "Российской Федерации", "Rosji"],
  SE: ["Szwecji", "Švédsku", "Швеции"],
  SI: ["Slovenija", "Slovenije", "Sloveniji", "Słowenii"],
  SK: [
    "Slovenska",
    "Slovensku",
    "Slovenskej republiky",
    "Slovenskej republike",
    "Słowacji",
    "Словакии",
  ],
  TR: ["Türkiyede", "Türkiyeden", "Турции", "Туреччині", "Туреччини"],
  UA: [
    "України",
    "Україні",
    "Україну",
    "Украины",
    "Украине",
    "Украину",
    "Ukrainy",
    "Ukrajiny",
    "Ukrajině",
  ],
  US: [
    "США",
    "САЩ",
    "EE. UU.",
    "EEUU",
    "EUA",
    "E.U.A.",
    "ארה״ב",
    "アメリカ",
    "米国",
    "Vereinigten Staaten",
    "Stanów Zjednoczonych",
    "Stanach Zjednoczonych",
    "Spojených států",
    "Yhdysvalloissa",
    "أمريكا",
  ],
  UZ: ["Oʻzbekiston", "O'zbekiston", "Узбекистана", "Узбекистане"],
};

/** The languages whose genitive adds an "s" to a country's name: "Deutschlands", "Norges". */
const GENITIVE_S_LOCALES: readonly string[] = ["de", "sv", "da", "nb"];
/**
 * Genitives that are other words: in English ("Islands" is Iceland's in German), or a language in
 * Dutch ("Nederlands").
 */
const NOT_GENITIVES: readonly string[] = [
  "islands",
  "jerseys",
  "guernseys",
  "chiles",
  "jordans",
  "bermudas",
  "nederlands",
  "luxemburgs",
  "japans",
  "curacaos",
];

/** Prepositions Hebrew and Arabic write as part of the next word ("in", "to", "from"). */
const HEBREW_PREFIXES: readonly string[] = ["ב", "ל", "מ", "ש"];
const ARABIC_PREFIXES: readonly string[] = ["ب", "ل", "و"];
const ARABIC_ARTICLE = "ال";
/** Particles Korean writes onto the end of a place ("in", "within", "to"). */
const KOREAN_ENDINGS: readonly string[] = ["에", "에서", "내", "으로", "로"];

/** The forms one name takes with its script's prefixes or endings; none for most scripts. */
function attachedForms(name: string): string[] {
  if (/^\p{Script=Hebrew}/u.test(name)) return HEBREW_PREFIXES.map((prefix) => prefix + name);
  if (/^\p{Script=Arabic}/u.test(name)) {
    const forms = ARABIC_PREFIXES.map((prefix) => prefix + name);
    // "To the" is written with the article's first letter dropped.
    if (name.startsWith(ARABIC_ARTICLE)) forms.push(`لل${name.slice(ARABIC_ARTICLE.length)}`);
    return forms;
  }
  if (/\p{Script=Hangul}$/u.test(name)) return KOREAN_ENDINGS.map((ending) => name + ending);
  return [];
}

let formsByCountry: ReadonlyMap<string, readonly string[]> | undefined;

function buildForms(): ReadonlyMap<string, readonly string[]> {
  const genitives = GENITIVE_S_LOCALES.map(
    (locale) => new Intl.DisplayNames([locale], { type: "region", fallback: "none" }),
  );
  const names = new Map<string, Set<string>>();
  const add = (code: string, name: string): void => {
    const key = nameKey(name.replace(/\./g, ""));
    if (key === "") return;
    const known = names.get(code) ?? new Set<string>();
    names.set(code, known.add(key));
  };
  for (const [name, code] of countryNameIndex()) add(code, name);
  for (const [code, forms] of Object.entries(SENTENCE_FORMS)) {
    for (const form of forms) add(code, form);
  }
  for (const [code, known] of names) {
    for (const name of [...known]) {
      for (const form of attachedForms(name)) known.add(form);
    }
    for (const locale of genitives) {
      const name = locale.of(code);
      if (name === undefined) continue;
      const genitive = `${nameKey(name)}s`;
      if (!NOT_GENITIVES.includes(genitive)) known.add(genitive);
    }
  }
  return new Map([...names].map(([code, known]) => [code, [...known]]));
}

/** Every form of the country's name a sentence may use, as `nameKey` writes it, without dots. */
export function countrySentenceForms(code: string): readonly string[] {
  formsByCountry ??= buildForms();
  return formsByCountry.get(code) ?? [];
}

/**
 * The names of other countries that hold one of `names`: 印度尼西亚 (Indonesia) holds 印度 (India),
 * and "папуа новая гвинея" holds "гвинея". `names` are `nameKey`s.
 */
export function longerCountryNames(
  names: readonly string[],
  codes: readonly string[],
): readonly string[] {
  if (names.length === 0) return [];
  const inside = unicodeWordPattern(names);
  return [...countryNameIndex()]
    .filter(([key, code]) => !codes.includes(code) && !names.includes(key) && inside.test(key))
    .map(([key]) => key);
}

// --- a name used for the place ----------------------------------------------

/** Names that are also a language, a people or an adjective, and the words that make them a place. */
interface PlaceWords {
  names: readonly string[];
  /** Words right before the name. */
  before: readonly string[];
  /** Words right after it. */
  after?: readonly string[];
}

/** German and Scandinavian country names that are French adjectives: "italien", "indien". */
const IEN_NAMES: readonly string[] = [
  "algerien",
  "armenien",
  "australien",
  "bolivien",
  "georgien",
  "indien",
  "indonesien",
  "italien",
  "jordanien",
  "libyen",
  "syrien",
  "tunesien",
  "tunisien",
];

/** Folded, like the text they are looked for in. */
const PLACE_ONLY_NAMES: readonly PlaceWords[] = [
  {
    names: [...IEN_NAMES, ...IEN_NAMES.map((name) => `${name}s`)],
    before: [
      ...["in", "aus", "nach", "ganz", "innerhalb", "i", "fran", "fra", "hela", "hele"],
      ...["til", "till", "inom", "inden for", "innenfor"],
    ],
  },
  {
    // Polish: "język polski", "polska firma", and "Niemiec", a German.
    names: ["polska", "polske", "polski", "polsku", "niemiec", "wloch"],
    before: [
      ...["z", "ze", "do", "terenu", "terenie", "terytorium", "obszaru", "obszarze", "obrebie"],
      ...["granic", "granicach", "cala", "cale", "calej", "calych"],
    ],
  },
  {
    // Czech and Slovak: "česká společnost", "německá společnost", "po slovensky".
    names: [
      ...["ceska", "cesku", "slovenska", "slovensku", "nemecka", "nemecku", "rakouska", "rakousku"],
      ...["spanelska", "spanelsku", "portugalska", "portugalsku", "rumunska", "rumunsku"],
      ...["nizozemska", "nizozemsku", "svycarska", "svycarsku", "svedsku"],
    ],
    before: [
      ...["z", "ze", "zo", "do", "v", "ve", "vo", "na", "po", "uzemi", "uzemia", "uzemie"],
      ...["celeho", "celem", "celom", "cele", "ramci", "hranic", "hranicich", "hraniciach"],
    ],
  },
  {
    names: ["hrvatska", "hrvatske", "hrvatskoj", "hrvatsku"],
    before: [
      ...["u", "iz", "republika", "republike", "republici", "republiku", "cijela", "cijele"],
      ...["cijeloj", "cijelu", "teritoriju", "teritorija", "podrucju", "podrucja", "diljem"],
      ...["sirom", "unutar"],
    ],
  },
  {
    names: ["eesti"],
    before: ["kogu", "ule", "terves"],
    after: ["piires", "territooriumil", "vabariik", "vabariigi", "vabariigis"],
  },
  {
    names: ["suomen"],
    before: ["koko"],
    after: ["alueella", "alueelta", "sisalla", "sisapuolella", "rajojen"],
  },
  {
    // Finnish names a language as it does the country: "ruotsi eduksi" is about Swedish.
    names: [
      ...["suomi", "ruotsi", "norja", "tanska", "viro", "saksa", "ranska", "espanja", "portugali"],
      ...["puola", "tsekki", "unkari", "kreikka", "turkki", "venaja", "kiina", "japani", "islanti"],
      "liettua",
    ],
    before: ["koko"],
  },
  {
    names: ["lietuvos"],
    before: ["is", "visos"],
    after: ["teritorijoje", "teritorijos", "ribose", "respublika", "respublikos"],
  },
  {
    names: ["latvijas"],
    before: ["no", "visas"],
    after: ["teritorija", "robezas", "republika", "republikas"],
  },
  {
    // French, and brands: "Argentine tax law", "suisse allemand", "Credit Suisse".
    names: ["argentine", "suisse"],
    before: ["en", "la", "l", "d"],
  },
  { names: ["phap"], before: ["tai", "o", "tu", "nuoc"] },
  {
    // Indonesian and Malay use the country's name as the adjective: "perusahaan Jepang".
    names: [
      ...["swiss", "filipina", "jepang", "jepun", "jerman", "belanda", "perancis", "prancis"],
      ...["spanyol", "sepanyol", "mesir", "yunani", "swedia", "norwegia"],
    ],
    before: ["di", "dari", "ke", "seluruh", "wilayah", "negara"],
  },
  { names: ["somali"], before: [] },
];

/** Words before a country's name that make it a language, a people or a firm, whatever the name. */
const NOT_A_PLACE_AFTER: readonly string[] = [
  ...["bahasa", "berbahasa", "perusahaan", "budaya", "orang"],
  ...["tieng", "cong ty", "nguoi", "van hoa"],
  "credit", // Credit Suisse
];

/** Words after a name that make it a language: "Japán nyelvtudás", "Azərbaycan dili". */
const LANGUAGE_AFTER = /^ (?:nyelv|dili|keel|kiel|tili|тілі|тили)/u;

/**
 * English names that are ordinary words in another language without their capital: "empresa
 * argentina", "usa Python", "mali tim", and Finnish "sujuva romania".
 */
const SHARED_NAMES: readonly string[] = [
  ...["argentina", "china", "india", "mali", "usa", "eu"],
  ...["albania", "armenia", "bulgaria", "burma", "georgia", "indonesia", "korea", "latvia"],
  ...["malta", "romania", "serbia", "vietnam"],
];

/** English words before a place, which show that one of those is the country: "in india". */
const ENGLISH_PLACE_BEFORE = /(?:^| )(?:in|from|to|within) $/;

/** Country names that are also Spanish, Portuguese or Italian adjectives, which follow their noun. */
const ROMANCE_ADJECTIVES: readonly string[] = [
  ...["argentina", "china", "india", "noruega", "filipinas", "suiza", "suica", "svizzera"],
];

/** Two-letter codes that are units or fields of work: "16 GB", "IT", "HR". */
const NOT_NAMES: readonly string[] = ["gb", "it", "hr", "ai", "qa"];

/** Country names in other languages that are English adjectives: "Swiss watch industry". */
const ENGLISH_ADJECTIVES: readonly string[] = ["swiss", "argentine", "somali", "filipina"];

/** Slavic compounds, which name peoples: "česko-německý tým", "polsko-niemiecka firma". */
const SLAVIC_COMPOUND = /(?<![\p{L}\p{M}])[\p{L}\p{M}]{1,20}[sc]ko\p{Pd}(?=\p{L})/giu;

const HAN_OR_KANA = /^[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]/u;
/** What follows a Han or kana name that is the place: 日本国内, 中国大陆, 日本に在住. */
const HAN_PLACE_AFTER = new RegExp(
  "^ ?(?:" +
    [
      "(?:国内|國內|境内|境內)(?!外|最|トップ|シェア|有数|屈指|初)",
      "[内內](?!外|容|科|部|最)",
      "全国|全國|全域|全土|全境|各地|大陆|大陸|本土|本岛|本島|地区|地區|居民|居住|在住",
      "限定|のみ|に(?:限|在住|居住|住|滞在)",
      "での?(?:リモート|フル|在宅|勤務|就労|就業|居住)",
      "からの?(?:リモート|フル|在宅|勤務|就業|参画|参加|働)",
    ].join("|") +
    ")",
  "u",
);
/** What stands before one: 仅限中国, 在中国. 現在日本 is "now, Japan". */
const HAN_PLACE_BEFORE = /(?:[仅僅只]?限[于於]?|位[于於]|居住[于於]|(?<![現现存潜])在|[从從]) ?$/u;
/** What makes even that a language, a people or a firm: 在日本企業, 仅限中国籍. */
const HAN_NOT_PLACE =
  /^ ?(?:[語语文人籍系製制产産车車酒菜]|公司|企[业業]|市[场場]|客[户戶]|[银銀]行|品牌|移[动動]|[电電]信|[联聯]通|石油|石化|平安)/u;
/** A name written with its own place word: 中国大陆. */
const HAN_PLACE_NAME = /(?:大陆|大陸|本土)$/u;

const HANGUL_END = /\p{Script=Hangul}$/u;
/** What follows a Korean name that is the place: 한국 거주자, 대한민국 내에서. */
const HANGUL_PLACE_AFTER = /^ ?(?:내|거주|국내|전역|전국|어디|체류|소재|지역|한정)/u;

const THAI = /^\p{Script=Thai}/u;
const THAI_COUNTRY = "ประเทศ";
/** What stands before a Thai name that is the place: "in", "from", "throughout", "the country". */
const THAI_PLACE_BEFORE = /(?:ประเทศ|ใน|จาก|ทั่ว|ทั้ง|เมือง|อยู่) ?$/u;

/** How much of the text on each side of a name is looked at: more than any of the words above. */
const CONTEXT = 24;

interface PlaceRule {
  before: RegExp;
  after: RegExp;
}

let placeRules: ReadonlyMap<string, PlaceRule> | undefined;
let notAPlaceAfter: RegExp | undefined;

function wordsBefore(words: readonly string[]): RegExp {
  return words.length === 0 ? /(?!)/ : new RegExp(`(?:^| )(?:${words.join("|")}) +$`, "u");
}

function placeRuleFor(name: string): PlaceRule | undefined {
  placeRules ??= new Map(
    PLACE_ONLY_NAMES.flatMap(({ names, before, after = [] }) => {
      const rule = {
        before: wordsBefore(before),
        after: after.length === 0 ? /(?!)/ : new RegExp(`^ (?:${after.join("|")})(?: |$)`, "u"),
      };
      return names.map((each) => [each, rule] as const);
    }),
  );
  return placeRules.get(name);
}

/** A quote as country names are looked for in it: folded, and the same text with its capitals. */
export interface PlaceText {
  key: string;
  /** `key` with its capitals, character for character. */
  cased: string;
  /** Whether the quote holds an English word, so "china" in it can be the country. */
  isEnglish: boolean;
  isAllCapitals: boolean;
}

/** `quote` without its dots ("U.S." is "us"), the pronoun "us" and Slavic compounds. */
export function placeText(quote: string, isEnglish: boolean): PlaceText {
  const text = quote.replace(/\bus\b/g, " ").replace(SLAVIC_COMPOUND, " ");
  const cased = foldTextKeepingCase(text.replace(/\./g, ""))
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
  return { key: cased.toLowerCase(), cased, isEnglish, isAllCapitals: !/\p{Ll}/u.test(cased) };
}

/** Whether the words beside the name at `at` make it a language, a people or a firm. */
function namesLanguageOrFirm({ key }: PlaceText, name: string, at: number): boolean {
  notAPlaceAfter ??= wordsBefore(NOT_A_PLACE_AFTER);
  const end = at + name.length;
  return (
    notAPlaceAfter.test(key.slice(Math.max(0, at - CONTEXT), at)) ||
    LANGUAGE_AFTER.test(key.slice(end, end + CONTEXT))
  );
}

/** Whether the name at `at` stands for the place, by its script, its capital and its neighbours. */
function standsForPlace(
  text: PlaceText,
  name: string,
  at: number,
  english: ReadonlySet<string>,
): boolean {
  const before = text.key.slice(Math.max(0, at - CONTEXT), at);
  const after = text.key.slice(at + name.length, at + name.length + CONTEXT);
  if (HAN_OR_KANA.test(name)) {
    if (HAN_NOT_PLACE.test(after)) return false;
    return (
      HAN_PLACE_NAME.test(name) || HAN_PLACE_AFTER.test(after) || HAN_PLACE_BEFORE.test(before)
    );
  }
  if (THAI.test(name)) return name.startsWith(THAI_COUNTRY) || THAI_PLACE_BEFORE.test(before);
  // A name with an ending is a form of its own; the bare name needs a word after it.
  if (HANGUL_END.test(name)) return !isBareKorean(name) || HANGUL_PLACE_AFTER.test(after);

  if (NOT_NAMES.includes(name) || namesLanguageOrFirm(text, name, at)) return false;
  const isInEnglish = text.isEnglish || ENGLISH_PLACE_BEFORE.test(before);
  // Another language's name has its capital; without one it is an adjective or a language.
  if (/^\p{Ll}/u.test(text.cased.slice(at, at + 1))) {
    return english.has(name) && (!SHARED_NAMES.includes(name) || isInEnglish);
  }
  // In a sentence all in capitals, a capital says nothing: "EMPRESA ARGENTINA LÍDER".
  if (ROMANCE_ADJECTIVES.includes(name) && !isInEnglish && at > 0 && text.isAllCapitals) {
    return false;
  }
  const rule = placeRuleFor(name);
  return rule === undefined || rule.before.test(before) || rule.after.test(after);
}

/** Korean names `countryNameIndex` doesn't have, which take endings like the ones it has. */
const SHORT_KOREAN_NAMES: readonly string[] = ["한국", "남한"];

function isBareKorean(name: string): boolean {
  return countryNameIndex().has(name) || SHORT_KOREAN_NAMES.includes(name);
}

/** Whether any of `names` in `text`, outside the `longer` names that hold it, passes `test`. */
function someName(
  text: PlaceText,
  names: readonly string[],
  longer: readonly string[],
  test: (text: PlaceText, name: string, at: number) => boolean,
): boolean {
  let { key } = text;
  if (longer.length > 0) {
    const inside = unicodeWordPattern(longer);
    // Blanked, not cut, so `cased` still lines up.
    key = key.replace(new RegExp(inside.source, "gu"), (match) => " ".repeat(match.length));
  }
  const rest = { ...text, key };
  const named = new RegExp(unicodeWordPattern(names).source, "gu");
  for (const match of key.matchAll(named)) {
    if (test(rest, match[0], match.index)) return true;
  }
  return false;
}

/**
 * True when `text` uses one of `names` (`nameKey`s) for the place. `longer` are longer names that
 * hold one of them and mean somewhere else. `english` are the names English uses, which count
 * without a capital.
 */
export function namesPlace(
  text: PlaceText,
  names: readonly string[],
  longer: readonly string[],
  english: ReadonlySet<string>,
): boolean {
  return someName(text, names, longer, (rest, name, at) => standsForPlace(rest, name, at, english));
}

/**
 * True when `text` holds one of `names` with its capital, so it may name the place without a word
 * that shows it: "Vain Suomi" (Finland only). `longer` is as for `namesPlace`.
 */
export function mayNamePlace(
  text: PlaceText,
  names: readonly string[],
  longer: readonly string[],
): boolean {
  return someName(text, names, longer, (rest, name, at) => {
    if (NOT_NAMES.includes(name) || ENGLISH_ADJECTIVES.includes(name)) return false;
    return !namesLanguageOrFirm(rest, name, at) && !/^\p{Ll}/u.test(rest.cased.slice(at, at + 1));
  });
}
