import { describe, expect, it } from "vitest";

import {
  COUNTRY_CODES,
  COUNTRY_NAME_ALIASES,
  countryFromName,
  countryName,
  countryNameIndex,
  demonymCountry,
} from "../src/lib/geo/countries.js";
import { DEMONYMS } from "../src/lib/geo/demonyms.js";
import { nameKey } from "../src/lib/geo/fold.js";

/** Codes Intl names that aren't officially assigned: user-assigned, grouping or exceptionally reserved. */
const NOT_OFFICIALLY_ASSIGNED = /^(?:AA|Q[M-Z]|X[A-Z]|ZZ|EU|EZ|UN|AC|CP|CQ|DG|EA|IC|TA)$/;
/** Short names in these scripts can be English words ("Man", "Sec"), so they need 4 characters. */
const LATIN_CYRILLIC_OR_GREEK = /[\p{scx=Latin}\p{scx=Cyrillic}\p{scx=Greek}]/u;

function officiallyAssignedCodes(): string[] {
  const english = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const codes: string[] = [];
  for (const first of letters) {
    for (const second of letters) {
      const code = first + second;
      if (NOT_OFFICIALLY_ASSIGNED.test(code)) continue;
      const name = english.of(code);
      if (name === undefined || name === code) continue;
      // Deprecated codes (UK, DD, YU, BU) canonicalise to another code.
      if (Intl.getCanonicalLocales(`und-${code}`)[0] !== `und-${code}`) continue;
      codes.push(code);
    }
  }
  return codes;
}

function pairs(
  table: ReadonlyArray<readonly [string, readonly string[]]>,
): Array<[string, string]> {
  return table.flatMap(([code, texts]) => texts.map((text): [string, string] => [text, code]));
}

const COUNTRY_TEXTS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["DE", ["Germany", "Deutschland", "Allemagne", "Alemania", "ドイツ", "德国", "Германия", "DE"]],
  [
    "US",
    [
      "United States",
      "USA",
      "U.S.",
      "u.s.a.",
      "us",
      "America",
      "United States of America",
      "アメリカ合衆国",
      "美国",
      "US only",
      "USA-based",
      "United States (remote)",
      "US residents",
      "Remote (US)",
    ],
  ],
  ["GB", ["UK", "Great Britain", "England", "Scotland", "GBR"]],
  ["AE", ["UAE"]],
  ["SA", ["KSA"]],
  ["NL", ["Holland", "The Netherlands"]],
  ["CZ", ["Czech Republic", "Czechia"]],
  ["TR", ["Turkey", "Türkiye"]],
  ["KR", ["South Korea", "Korea", "Korea, Republic of"]],
  ["MX", ["México", "Mexico"]],
  ["ES", ["España"]],
  ["BR", ["Brasil"]],
  ["IN", ["India", "  India ", "IN", "IND"]],
  ["CI", ["Côte d'Ivoire", "Ivory Coast"]],
  ["BA", ["Bosnia and Herzegovina", "Bosnia & Herzegovina"]],
  ["KN", ["Saint Kitts and Nevis", "St. Kitts & Nevis"]],
  ["HK", ["Hong Kong"]],
  ["RU", ["Russian Federation"]],
  ["VN", ["Viet Nam"]],
  ["CA", ["CAN"]],
];

const SHORT_NAMES_IN_OTHER_SCRIPTS: Array<[string, string]> = [
  ["독일", "DE"],
  ["미국", "US"],
  ["ไทย", "TH"],
  ["مصر", "EG"],
  ["قطر", "QA"],
];

/** One country with filler or remote words around it, in capitals or with filler inside the name. */
const COUNTRY_WITH_WORDS_AROUND: Array<[string, string]> = [
  ["REMOTE IN INDIA", "IN"],
  ["BASED IN THE UK", "GB"],
  ["REMOTE IN THE US", "US"],
  ["United States of America (Remote)", "US"],
  ["Republic of Ireland (Remote)", "IE"],
  ["Korea, Republic of (Remote)", "KR"],
  ["Democratic Republic of the Congo (Remote)", "CD"],
  ["U.A.E. (Remote)", "AE"],
  ["Isle of Man", "IM"],
  ["Remote - El Salvador", "SV"],
  ["El Salvador only", "SV"],
  ["Remote - Trinidad and Tobago", "TT"],
  ["Remote (DE)", "DE"],
  ["Democratic Republic of Congo", "CD"],
  ["Congo (DRC)", "CD"],
  ["Republic of Congo", "CG"],
  // Filler between the pieces of a name is dropped when no run of words is a name.
  ["Saint Vincent and the Grenadines", "VC"],
  ["South Georgia and the South Sandwich Islands", "GS"],
  // Persian names with a zero-width non-joiner inside a word.
  ["Remote - سری\u200Cلانکا", "LK"],
  ["مونته\u200Cنگرو (Remote)", "ME"],
];

function withWordsAround(name: string): string[] {
  return [`${name} (Remote)`, `Remote - ${name}`, `${name} only`];
}

const NOT_ONE_COUNTRY = [
  "",
  "Remote",
  "Worldwide",
  "in",
  "de",
  "gbr",
  "can",
  "Bengaluru",
  "Europe",
  "EMEA",
  "United States, California",
  "Island",
  "Long Island",
  "Man",
  "Sec",
  "Sip",
  "Granada",
];

const DEMONYM_TEXTS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["IN", ["Indian"]],
  ["US", ["American"]],
  ["GB", ["British", "Scottish", "Welsh", "Northern Irish"]],
  ["DE", ["German"]],
  ["FR", ["French"]],
  ["ES", ["Spanish"]],
  ["BR", ["Brazilian"]],
  ["MX", ["Mexican"]],
  ["CA", ["Canadian"]],
  ["CN", ["Chinese"]],
  ["JP", ["Japanese"]],
  ["KR", ["South Korean", "Korean"]],
  ["KP", ["North Korean"]],
  ["PH", ["Filipino", "Filipina"]],
  ["VN", ["Vietnamese"]],
  ["ID", ["Indonesian"]],
  ["MY", ["Malaysian"]],
  ["SG", ["Singaporean"]],
  ["PK", ["Pakistani"]],
  ["BD", ["Bangladeshi"]],
  ["LK", ["Sri Lankan"]],
  ["NG", ["Nigerian"]],
  ["NE", ["Nigerien"]],
  ["KE", ["Kenyan"]],
  ["ZA", ["South African"]],
  ["EG", ["Egyptian"]],
  ["AE", ["Emirati"]],
  ["SA", ["Saudi"]],
  ["IL", ["Israeli"]],
  ["TR", ["Turkish"]],
  ["PL", ["Polish"]],
  ["NL", ["Dutch"]],
  ["CH", ["Swiss"]],
  ["SE", ["Swedish", "Swede"]],
  ["IE", ["Irish"]],
  ["AU", ["Australian"]],
  ["NZ", ["New Zealander"]],
  ["AR", ["Argentine", "Argentinian"]],
  ["CO", ["Colombian"]],
  ["CI", ["Ivorian"]],
  ["CZ", ["Czech"]],
  ["UA", ["Ukrainian"]],
  ["SD", ["Sudanese"]],
  ["SS", ["South Sudanese"]],
];

const NOT_ONE_DEMONYM = [
  "",
  "Remote",
  "Dominican",
  "Congolese",
  "Kiwi",
  "Pole",
  "Indian citizen",
  "African",
  "European",
  "Latin American",
];

const MUST_HAVE_DEMONYM =
  "US GB IN DE FR ES IT NL BE CH AT SE NO DK FI IE PT PL CZ RO HU GR TR UA RU IL AE SA EG NG KE ZA MA GH CN JP KR TW HK SG MY ID PH VN TH PK BD LK NP AU NZ CA MX BR AR CL CO PE UY CR".split(
    " ",
  );

describe("COUNTRY_CODES", () => {
  it("lists the 249 officially assigned codes Intl names", () => {
    expect(COUNTRY_CODES).toEqual(officiallyAssignedCodes());
    expect(COUNTRY_CODES).toHaveLength(249);
    expect([...COUNTRY_CODES].sort()).toEqual(COUNTRY_CODES);
    const codes = new Set(COUNTRY_CODES);
    const assigned = [
      "US",
      "GB",
      "IN",
      "DE",
      "SS",
      "CW",
      "BQ",
      "SX",
      "AX",
      "PS",
      "TW",
      "HK",
      "MO",
      "EH",
    ];
    expect(assigned.filter((code) => !codes.has(code))).toEqual([]);
    const notAssigned = ["UK", "EU", "UN", "ZZ", "XK", "AC", "IC", "EA", "DD", "YU", "AA", "QO"];
    expect(notAssigned.filter((code) => codes.has(code))).toEqual([]);
  });
});

describe("countryName", () => {
  it("names countries in English as Intl does", () => {
    expect(countryName("DE")).toBe("Germany");
    expect(countryName("de")).toBe("Germany");
    expect(countryName("CI")).toBe("Côte d’Ivoire");
    expect(countryName("TR")).toBe("Türkiye");
    expect(countryName("HK")).toBe("Hong Kong SAR China");
    expect(countryName("ZZ")).toBe("ZZ");
    expect(countryName("UK")).toBe("UK");
  });
});

describe("countryFromName", () => {
  it.each(pairs(COUNTRY_TEXTS))("reads a country written any way: %j is %s", (text, code) => {
    expect(countryFromName(text)).toBe(code);
  });

  it.each(SHORT_NAMES_IN_OTHER_SCRIPTS)(
    "reads a short name in another script: %j is %s",
    (text, code) => {
      expect(countryFromName(text)).toBe(code);
    },
  );

  it.each(COUNTRY_WITH_WORDS_AROUND)(
    "reads one country with words around it: %j is %s",
    (text, code) => {
      expect(countryFromName(text)).toBe(code);
    },
  );

  it("reads every English name and alias with remote and filler words around it", () => {
    const names: Array<[string, string]> = [
      ...COUNTRY_CODES.map((code): [string, string] => [countryName(code), code]),
      ...Object.entries(COUNTRY_NAME_ALIASES),
    ];
    const misread = names
      .flatMap(([name, code]) =>
        withWordsAround(name).map((text) => [text, code, countryFromName(text)]),
      )
      .filter(([, code, read]) => read !== code);
    expect(misread).toEqual([]);
  });

  it("reads a code in capitals that is also a filler word only when it stands alone", () => {
    expect(countryFromName("IN")).toBe("IN");
    expect(countryFromName("DE")).toBe("DE");
    expect(countryFromName("NO")).toBe("NO");
    expect(countryFromName("REMOTE IN CANADA")).toBe("CA");
    expect(countryFromName("REMOTE IN THE US OR CANADA")).toBeNull();
  });

  it("returns null for anything that isn't exactly one country", () => {
    expect(NOT_ONE_COUNTRY.map((text) => [text, countryFromName(text)])).toEqual(
      NOT_ONE_COUNTRY.map((text) => [text, null]),
    );
  });

  it("keeps the name index clean", () => {
    const index = countryNameIndex();
    const codes = new Set(COUNTRY_CODES);
    expect([...index].filter(([, code]) => !codes.has(code))).toEqual([]);
    expect(COUNTRY_CODES.filter((code) => index.get(nameKey(countryName(code))) !== code)).toEqual(
      [],
    );

    const aliasKeys = new Set(Object.keys(COUNTRY_NAME_ALIASES).map(nameKey));
    const tooShort = [...index.keys()].filter(
      (key) =>
        !aliasKeys.has(key) && Array.from(key).length < (LATIN_CYRILLIC_OR_GREEK.test(key) ? 4 : 2),
    );
    expect(tooShort).toEqual([]);

    // "island" is Iceland and "man" the Isle of Man in other languages; "granada" is Grenada in
    // Spanish. The rest are places elsewhere that other languages use for a country.
    const words = [
      "us",
      "island",
      "man",
      "granada",
      "salvador",
      "guadalupe",
      "columbia",
      "norfolk",
      "san martin",
      "santa elena",
      "congo",
      // Other languages' names for a country that are English words.
      "indie",
      "chili",
      "suede",
      "grenade",
      "chine",
      "kina",
    ];
    expect(words.filter((word) => index.has(word))).toEqual([]);
  });
});

describe("demonymCountry", () => {
  it.each([...pairs(DEMONYM_TEXTS), ["  INDIAN ", "IN"], ["indian", "IN"]])(
    "reads demonyms: %j is %s",
    (text, code) => {
      expect(demonymCountry(text)).toBe(code);
    },
  );

  it("returns null for a word that isn't one country's demonym", () => {
    expect(NOT_ONE_DEMONYM.map((text) => [text, demonymCountry(text)])).toEqual(
      NOT_ONE_DEMONYM.map((text) => [text, null]),
    );
  });

  it("covers every country in the demonym table", () => {
    expect(Object.keys(DEMONYMS).sort()).toEqual(COUNTRY_CODES);

    const forms = Object.entries(DEMONYMS).flatMap(([code, list]) =>
      list.map((form): [string, string] => [code, form]),
    );
    expect(forms.filter(([, form]) => form === "" || form !== form.trim())).toEqual([]);

    const ownerOf = new Map<string, string>();
    const shared: Array<[string, string, string]> = [];
    for (const [code, form] of forms) {
      const key = nameKey(form);
      const owner = ownerOf.get(key);
      if (owner !== undefined && owner !== code) shared.push([form, owner, code]);
      ownerOf.set(key, code);
    }
    expect(shared).toEqual([]);

    const withForm = COUNTRY_CODES.filter((code) => (DEMONYMS[code] ?? []).length > 0);
    expect(withForm.length).toBeGreaterThanOrEqual(200);
    expect(MUST_HAVE_DEMONYM.filter((code) => !withForm.includes(code))).toEqual([]);
  });
});

describe("aliases added in Part 2 Task 3", () => {
  it("reads Bharat as India", () => {
    expect(countryFromName("Bharat")).toBe("IN");
    expect(countryFromName("Bhārat")).toBe("IN");
  });
});
