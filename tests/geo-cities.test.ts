import { describe, expect, it } from "vitest";

import { CITIES, citiesNamed } from "../src/lib/geo/cities.js";
import { COUNTRY_CODES, countryFromName } from "../src/lib/geo/countries.js";
import { foldText, nameKey } from "../src/lib/geo/fold.js";
import { regionMembers } from "../src/lib/geo/regions.js";
import { subdivisionsNamed } from "../src/lib/geo/subdivisions.js";

/**
 * Indian cities in Hindi and in their state's own script. "Mumbai" and "Pune" are written the same
 * in Marathi as in Hindi, but for a spelling or two.
 */
const INDIAN_NAMES: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["bengaluru|IN", ["बेंगलुरु", "बैंगलोर", "ಬೆಂಗಳೂರು"]],
  ["mumbai|IN", ["मुंबई", "मुम्बई"]],
  ["navi mumbai|IN", ["नवी मुंबई"]],
  ["delhi|IN", ["दिल्ली", "नई दिल्ली"]],
  ["gurugram|IN", ["गुरुग्राम", "गुड़गांव"]],
  ["noida|IN", ["नोएडा"]],
  ["hyderabad|IN", ["हैदराबाद", "హైదరాబాద్"]],
  ["chennai|IN", ["चेन्नई", "சென்னை"]],
  ["kolkata|IN", ["कोलकाता", "কলকাতা"]],
  ["pune|IN", ["पुणे"]],
  ["ahmedabad|IN", ["अहमदाबाद", "અમદાવાદ"]],
  ["vadodara|IN", ["वडोदरा", "વડોદરા"]],
  ["jaipur|IN", ["जयपुर"]],
  ["chandigarh|IN", ["चंडीगढ़", "ਚੰਡੀਗੜ੍ਹ"]],
  ["mohali|IN", ["मोहाली", "ਮੋਹਾਲੀ"]],
  ["kochi|IN", ["कोच्चि", "കൊച്ചി"]],
  ["thiruvananthapuram|IN", ["तिरुवनंतपुरम", "തിരുവനന്തപുരം"]],
  ["coimbatore|IN", ["कोयंबटूर", "கோயம்புத்தூர்"]],
  ["indore|IN", ["इंदौर"]],
  ["nagpur|IN", ["नागपुर", "नागपूर"]],
  ["lucknow|IN", ["लखनऊ"]],
  ["bhubaneswar|IN", ["भुवनेश्वर", "ଭୁବନେଶ୍ୱର"]],
  ["mysuru|IN", ["मैसूर", "ಮೈಸೂರು"]],
  ["mangaluru|IN", ["मंगलुरु", "ಮಂಗಳೂರು"]],
  ["visakhapatnam|IN", ["विशाखापट्टनम", "విశాఖపట్నం"]],
];

/** [key, names] rows: every name must find exactly that one city. */
const SAMPLE: ReadonlyArray<readonly [string, readonly string[]]> = [
  // Asia
  ["bengaluru|IN", ["Bangalore", "Bengaluru"]],
  ["gurugram|IN", ["Gurgaon"]],
  ["mumbai|IN", ["Bombay"]],
  ["chennai|IN", ["Madras"]],
  ["kolkata|IN", ["Calcutta"]],
  ["pune|IN", ["Poona"]],
  ["delhi|IN", ["New Delhi"]],
  ["hyderabad|IN", ["Hyderabad"]],
  ...INDIAN_NAMES,
  ["tokyo|JP", ["東京", "東京都"]],
  ["osaka|JP", ["大阪"]],
  ["seoul|KR", ["서울"]],
  ["beijing|CN", ["北京", "Peking"]],
  ["shanghai|CN", ["上海"]],
  ["shenzhen|CN", ["深圳"]],
  ["hong kong|HK", ["香港"]],
  ["taipei|TW", ["台北", "臺北"]],
  ["singapore|SG", ["Singapore"]],
  ["ho chi minh city|VN", ["Saigon"]],
  ["hanoi|VN", ["Hà Nội"]],
  ["bangkok|TH", ["กรุงเทพมหานคร"]],
  ["jakarta|ID", ["Jakarta"]],
  ["manila|PH", ["Manila"]],
  ["kuala lumpur|MY", ["Kuala Lumpur"]],
  ["karachi|PK", ["Karachi"]],
  ["dhaka|BD", ["Dhaka"]],
  ["tel aviv|IL", ["תל אביב", "Tel Aviv-Yafo"]],
  ["dubai|AE", ["دبي"]],
  ["riyadh|SA", ["Riyadh"]],
  ["istanbul|TR", ["İstanbul"]],
  ["tbilisi|GE", ["Tbilisi"]],
  // Europe
  ["munich|DE", ["München"]],
  ["cologne|DE", ["Köln"]],
  ["frankfurt|DE", ["Frankfurt am Main"]],
  ["zurich|CH", ["Zürich"]],
  ["geneva|CH", ["Genève"]],
  ["vienna|AT", ["Wien"]],
  ["prague|CZ", ["Praha"]],
  ["krakow|PL", ["Kraków"]],
  ["lodz|PL", ["Łódź"]],
  ["warsaw|PL", ["Warszawa"]],
  ["malmo|SE", ["Malmö"]],
  ["gothenburg|SE", ["Göteborg"]],
  ["copenhagen|DK", ["København"]],
  ["lisbon|PT", ["Lisboa"]],
  ["milan|IT", ["Milano"]],
  ["the hague|NL", ["Den Haag"]],
  ["brussels|BE", ["Bruxelles"]],
  ["kyiv|UA", ["Київ", "Kiev"]],
  ["bucharest|RO", ["București"]],
  ["athens|GR", ["Αθήνα"]],
  ["moscow|RU", ["Москва"]],
  ["dublin|IE", ["Dublin"]],
  ["edinburgh|GB", ["Edinburgh"]],
  ["london|GB", ["London"]],
  ["berlin|DE", ["Berlin"]],
  // Africa
  ["lagos|NG", ["Lagos"]],
  ["nairobi|KE", ["Nairobi"]],
  ["cape town|ZA", ["Kaapstad"]],
  ["johannesburg|ZA", ["Joburg"]],
  ["cairo|EG", ["القاهرة"]],
  ["casablanca|MA", ["Casablanca"]],
  ["accra|GH", ["Accra"]],
  ["kigali|RW", ["Kigali"]],
  // North America
  ["san francisco|US", ["San Francisco"]],
  ["new york|US", ["New York City"]],
  ["austin|US", ["Austin"]],
  ["toronto|CA", ["Toronto"]],
  ["montreal|CA", ["Montréal"]],
  ["mexico city|MX", ["Ciudad de México", "CDMX"]],
  ["guadalajara|MX", ["Guadalajara"]],
  // South America
  ["sao paulo|BR", ["São Paulo"]],
  ["bogota|CO", ["Bogotá"]],
  ["medellin|CO", ["Medellín"]],
  ["buenos aires|AR", ["Buenos Aires"]],
  ["santiago|CL", ["Santiago"]],
  ["lima|PE", ["Lima"]],
  ["montevideo|UY", ["Montevideo"]],
  // Oceania
  ["sydney|AU", ["Sydney"]],
  ["melbourne|AU", ["Melbourne"]],
  ["auckland|NZ", ["Auckland"]],
  ["wellington|NZ", ["Wellington"]],
];

const SAMPLE_ROWS = SAMPLE.flatMap(([key, names]) => names.map((name) => [name, key] as const));

const LETTER = /\p{L}/gu;
const LATIN_LETTER = /\p{Script=Latin}/u;
const HAN_OR_KANA = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]/u;

function isLatin(name: string): boolean {
  const letters = name.match(LETTER) ?? [];
  return letters.length > 0 && letters.every((letter) => LATIN_LETTER.test(letter));
}

function keysNamed(name: string): string[] {
  return citiesNamed(name)
    .map((city) => city.key)
    .sort();
}

function duplicates(values: readonly string[]): string[] {
  const seen = new Set<string>();
  return values.filter((value) => (seen.has(value) ? true : (seen.add(value), false)));
}

function countIn(region: string): number {
  const members = new Set(regionMembers(region) ?? []);
  return CITIES.filter((city) => members.has(city.country)).length;
}

describe("citiesNamed", () => {
  it.each(SAMPLE_ROWS)("finds a city by any of its names: %j is %s", (name, key) => {
    expect(citiesNamed(name).map((city) => city.key)).toEqual([key]);
  });

  it("finds a city whatever the case, accents and punctuation", () => {
    expect(keysNamed("  SAO PAULO ")).toEqual(["sao paulo|BR"]);
    expect(keysNamed("zurich")).toEqual(["zurich|CH"]);
    expect(keysNamed("Tel Aviv Yafo")).toEqual(["tel aviv|IL"]);
  });

  it("keeps a name shared by two hubs under both", () => {
    expect(keysNamed("Cambridge")).toEqual(["cambridge|GB", "cambridge|US"]);
    expect(keysNamed("San José")).toEqual(["san jose|CR", "san jose|US"]);
    expect(keysNamed("Newcastle")).toEqual(["newcastle upon tyne|GB", "newcastle|AU"]);
    expect(keysNamed("Alexandria")).toEqual(["alexandria|EG", "alexandria|US"]);
    expect(keysNamed("Kingston")).toEqual(["kingston|CA", "kingston|JM"]);
    expect(keysNamed("Verona")).toEqual(["verona|IT", "verona|US"]);
    expect(keysNamed("Parma")).toEqual(["parma|IT", "parma|US"]);
    expect(keysNamed("Lodi")).toEqual(["lodi|IT", "lodi|US"]);
    expect(keysNamed("Venice")).toEqual(["venice|IT", "venice|US"]);
  });

  it("shares no other name across countries", () => {
    const countriesByName = new Map<string, Set<string>>();
    for (const city of CITIES) {
      for (const name of city.names.map(nameKey)) {
        countriesByName.set(name, (countriesByName.get(name) ?? new Set()).add(city.country));
      }
    }
    const shared = [...countriesByName]
      .filter(([, countries]) => countries.size > 1)
      .map(([name]) => name)
      .sort();
    expect(shared).toEqual([
      "alexandria",
      "cambridge",
      "kingston",
      "lodi",
      "newcastle",
      "parma",
      "san jose",
      "venice",
      "verona",
    ]);
  });

  // Kept on purpose: everyday English words, but real hiring hubs and rarely anything else in a location field.
  it.each([
    ["Cork", "cork|IE"],
    ["Boulder", "boulder|US"],
    ["Phoenix", "phoenix|US"],
    ["Limerick", "limerick|IE"],
    ["Gent", "ghent|BE"],
  ])("keeps a hub whose name is also a word: %j is %s", (name, key) => {
    expect(keysNamed(name)).toEqual([key]);
  });

  it.each(["Mexico", "Reading", "Nice", "Mobile", "Split", "Remote", "NYC", "SF", ""])(
    "never treats a country or an everyday word as a city: %j",
    (text) => {
      expect(citiesNamed(text)).toEqual([]);
    },
  );
});

describe("CITIES", () => {
  it("keeps the table's shape", () => {
    const keys = CITIES.map((city) => city.key);
    expect(duplicates(keys)).toEqual([]);
    const codes = new Set(COUNTRY_CODES);
    for (const city of CITIES) {
      const [english = ""] = city.names;
      expect(city.key, city.key).toBe(`${foldText(english)}|${city.country}`);
      expect(codes.has(city.country), city.key).toBe(true);
      expect(isLatin(english), city.key).toBe(true);
      expect(duplicates(city.names.map(nameKey)), city.key).toEqual([]);
      for (const name of city.names) {
        expect(nameKey(name), `${city.key}: ${name}`).not.toBe("");
        if (isLatin(name)) {
          const letters = foldText(name).match(LETTER) ?? [];
          expect(letters.length, `${city.key}: ${name}`).toBeGreaterThanOrEqual(4);
        }
        if (HAN_OR_KANA.test(name)) {
          const characters = Array.from(nameKey(name).replace(/ /g, ""));
          expect(characters.length, `${city.key}: ${name}`).toBeGreaterThanOrEqual(2);
        }
      }
    }

    // Within one country, a folded name belongs to one record.
    const namesByCountry = new Map<string, string[]>();
    for (const city of CITIES) {
      const names = [...new Set(city.names.map(nameKey))];
      namesByCountry.set(city.country, [...(namesByCountry.get(city.country) ?? []), ...names]);
    }
    const repeated = [...namesByCountry].flatMap(([country, names]) =>
      duplicates(names).map((name) => `${name}|${country}`),
    );
    expect(repeated).toEqual([]);
  });

  it("never names another country or another country's subdivision", () => {
    const clashes = CITIES.flatMap((city) =>
      city.names.flatMap((name) => {
        const country = countryFromName(name);
        const subdivisions = new Set(subdivisionsNamed(name).map((id) => id.slice(0, 2)));
        const subdivision = subdivisions.size === 1 ? [...subdivisions] : [];
        const wrong = [country, ...subdivision].filter(
          (code) => code !== null && code !== city.country,
        );
        return wrong.length === 0 ? [] : [`${city.key}: ${name} → ${wrong.join(", ")}`];
      }),
    );
    // Victoria, BC shares its name with the Australian state on purpose: on its own it gives no
    // country.
    expect(clashes).toEqual(["victoria|CA: Victoria → AU"]);
  });

  it("covers the world", () => {
    expect(CITIES.length).toBeGreaterThanOrEqual(450);
    // Italy's provincial capitals (final review) take the table past 650.
    expect(CITIES.length).toBeLessThanOrEqual(720);
    expect(new Set(CITIES.map((city) => city.country)).size).toBeGreaterThanOrEqual(60);
    expect(countIn("Europe")).toBeGreaterThanOrEqual(120);
    expect(countIn("Asia")).toBeGreaterThanOrEqual(110);
    expect(countIn("Africa")).toBeGreaterThanOrEqual(30);
    expect(countIn("Oceania")).toBeGreaterThanOrEqual(12);
    expect(countIn("South America")).toBeGreaterThanOrEqual(30);
    const americas = new Set([
      ...(regionMembers("North America") ?? []),
      ...(regionMembers("Central America") ?? []),
      ...(regionMembers("Caribbean") ?? []),
    ]);
    expect(CITIES.filter((city) => americas.has(city.country)).length).toBeGreaterThanOrEqual(110);
    expect(CITIES.filter((city) => city.country === "US").length).toBeGreaterThanOrEqual(50);
  });
});
