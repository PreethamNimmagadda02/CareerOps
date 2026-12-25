/**
 * Country names as they stand inside a sentence, in any language the app reads: "innerhalb
 * Deutschlands", "z terenu Polski", "по России". They only check that a quote names a country the
 * app already read somewhere else. They never pin a location, so a rare clash with another word
 * can't put a job in a country.
 *
 * Pure and synchronous, built on first use.
 */
import { countryNameIndex } from "./countries.js";
import { nameKey, unicodeWordPattern } from "./fold.js";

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
    "GB",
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
  HU: ["Magyarországon", "Magyarországi", "Magyarországról", "Magyarország területén"],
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
/** Genitives that are English words: "Islands" is Iceland's in German. */
const NOT_GENITIVES: readonly string[] = ["islands"];

/** Prepositions Hebrew and Arabic write as part of the next word ("in", "to", "from"). */
const HEBREW_PREFIXES: readonly string[] = ["ב", "ל", "מ", "ש"];
const ARABIC_PREFIXES: readonly string[] = ["ب", "ل", "و"];
const ARABIC_ARTICLE = "ال";
/** Particles Korean writes onto the end of a noun ("in", "of", "within" and the like). */
const KOREAN_ENDINGS: readonly string[] = [
  "에",
  "에서",
  "의",
  "내",
  "은",
  "는",
  "이",
  "가",
  "으로",
  "로",
];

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
