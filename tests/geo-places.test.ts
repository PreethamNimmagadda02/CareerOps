import { describe, expect, it } from "vitest";

import {
  CITIES,
  citiesNamed,
  CITY_CODES,
  CITY_CODES_BESIDE_A_CITY,
  CODES_OF_CITIES_ABROAD,
  HUB_NAMESAKES,
} from "../src/lib/geo/cities.js";
import { COUNTRY_CODES } from "../src/lib/geo/countries.js";
import { foldText, nameKey } from "../src/lib/geo/fold.js";
import { isBareCode } from "../src/lib/geo/place-entries.js";
import {
  clearPlaceCache,
  locationWithCountry,
  placeInfo,
  unpinnedCountries,
} from "../src/lib/geo/places.js";
import { regionMembers } from "../src/lib/geo/regions.js";
import {
  SHARED_SUBDIVISION_NAMES,
  subdivisionCountriesForCode,
  subdivisionIdForCode,
  SUBDIVISIONS,
} from "../src/lib/geo/subdivisions.js";
import {
  EXCLUSION_BUT_AFTER_WORDS,
  EXCLUSION_LEAD_WORDS,
  EXCLUSION_WORDS,
  LIST_ARTICLE_WORDS,
  LIST_JOINING_WORDS,
  NEGATION_WORDS,
  NEW_PREFIX_WORDS,
  PLACE_QUALIFIER_WORDS,
  PLACE_FILLER_WORDS,
  PLACE_SIDE_WORDS,
  STREET_DIRECTION_WORDS,
  STREET_PREFIX_WORDS,
  STREET_WORDS,
  TIME_ZONE_CODES,
  TIME_ZONE_WORDS,
} from "../src/lib/world-words.js";
import { growth, LINEAR } from "./helpers/growth.js";

type Row = readonly [text: string, countries: readonly string[], cities: readonly string[]];
type CountriesRow = readonly [text: string, countries: readonly string[]];

function place(countries: readonly string[], cities: readonly string[]) {
  return {
    countries,
    namedCountries: expect.any(Array),
    cities,
    remote: false,
    remoteCountries: null,
  };
}

const EMPTY = place([], []);

const NORTH_AMERICA = regionMembers("North America") ?? [];

function remotePlace(
  remoteCountries: "anywhere" | readonly string[],
  countries: readonly string[] = [],
  cities: readonly string[] = [],
) {
  return { countries, namedCountries: expect.any(Array), cities, remote: true, remoteCountries };
}

describe("placeInfo", () => {
  it.each<Row>([
    ["Bangalore, IN", ["IN"], ["bengaluru|IN"]],
    ["Bengaluru, Karnataka", ["IN"], ["bengaluru|IN"]],
    ["München", ["DE"], ["munich|DE"]],
    ["Munich, Germany", ["DE"], ["munich|DE"]],
    ["Malmö", ["SE"], ["malmo|SE"]],
    ["Malmo", ["SE"], ["malmo|SE"]],
    ["東京都", ["JP"], ["tokyo|JP"]],
    ["東京都港区", ["JP"], ["tokyo|JP"]],
    ["Tokyo, Japan", ["JP"], ["tokyo|JP"]],
  ])("reads a city however it is written: %j", (text, countries, cities) => {
    expect(placeInfo(text)).toEqual(place(countries, cities));
  });

  it("reads a country in any language", () => {
    expect(placeInfo("Allemagne")).toEqual(place(["DE"], []));
    expect(placeInfo("Deutschland").countries).toEqual(["DE"]);
    expect(placeInfo("Köln")).toEqual(place(["DE"], ["cologne|DE"]));
    expect(placeInfo("Berlin")).toEqual(place(["DE"], ["berlin|DE"]));
    // "y" is never a country.
    expect(placeInfo("España y Portugal").countries).toEqual(["ES", "PT"]);
  });

  it.each<CountriesRow>([
    ["Austin, TX", ["US"]],
    ["Toronto, CA", ["CA"]],
    ["San Francisco, CA", ["US"]],
    ["Bloomington, IN", ["US"]],
    ["Wilmington, DE", ["US"]],
    ["Berlin, DE", ["DE"]],
    ["Berlin, DE 10115", ["DE"]],
    ["Tel Aviv, IL", ["IL"]],
    ["Munich, BY", ["DE"]],
    ["Greater Toronto Area, ON", ["CA"]],
    ["Bay Area, CA", ["US"]],
    ["US-CA", ["US"]],
    ["US & CA", ["US", "CA"]],
    ["Rouen, FR", ["FR"]],
    ["Bengaluru, IND", ["IN"]],
  ])("reads City, ST codes: %j", (text, countries) => {
    expect(placeInfo(text).countries).toEqual(countries);
  });

  it.each<Row>([
    ["Paris, TX", ["US"], []],
    ["Paris, Texas", ["US"], []],
    ["London, ON", ["CA"], []],
    ["Dublin, CA", ["US"], []],
    // An unknown city; MH is the Marshall Islands and an Indian state.
    ["Gotham, MH", [], []],
    ["Cambridge, MA", ["US"], ["cambridge|US"]],
    ["Cambridge, UK", ["GB"], ["cambridge|GB"]],
    ["Cambridge", [], ["cambridge|GB", "cambridge|US"]],
    ["San José, Costa Rica", ["CR"], ["san jose|CR"]],
  ])(
    "never invents a country from a contradicted or ambiguous code: %j",
    (text, countries, cities) => {
      expect(placeInfo(text)).toEqual(place(countries, cities));
    },
  );

  it("settles a name that is both a country and a state from its neighbours", () => {
    expect(placeInfo("Atlanta, Georgia").countries).toEqual(["US"]);
    expect(placeInfo("Tbilisi, Georgia").countries).toEqual(["GE"]);
    expect(placeInfo("Georgia").countries).toEqual([]);
    expect(placeInfo("New York")).toEqual(place(["US"], ["new york|US"]));
  });

  it.each<CountriesRow>([
    ["Work with us in Berlin", ["DE"]],
    ["WORK IN BERLIN", ["DE"]],
    ["IT Support, Berlin", ["DE"]],
    // TX is the last token of its segment, right after a city, so it reads against the city.
    ["Austin TX", ["US"]],
    ["in", []],
    ["us", []],
    ["Portland, OR", ["US"]],
  ])("two-letter codes count only as a capital segment, never in prose: %j", (text, countries) => {
    expect(placeInfo(text).countries).toEqual(countries);
  });

  it("reads regions, with word-like acronyms only in capitals", () => {
    expect(placeInfo("DACH").countries).toEqual(["AT", "CH", "DE"]);
    expect(placeInfo("dach").countries).toEqual([]);
    expect(placeInfo("Europe").countries).toEqual(expect.arrayContaining(["DE", "FR", "GB"]));
    expect(placeInfo("Asia: SEA").countries).toEqual(expect.arrayContaining(["SG", "VN"]));
    expect(placeInfo("sea view office, Lisbon").countries).toEqual(["PT"]);
  });

  it.each<CountriesRow>([
    ["vaga remota na Alemanha", ["DE"]],
    ["NA", NORTH_AMERICA],
    ["Remote - NA", NORTH_AMERICA],
    ["Remote (NA)", NORTH_AMERICA],
    ["Namibia", ["NA"]],
    ["Remote - N/A", []],
    ["N/A", []],
    ["n/a", []],
    ["na", []],
  ])("reads NA in capitals as North America, never Namibia: %j", (text, countries) => {
    expect(placeInfo(text).countries).toEqual(countries);
  });

  it.each<Row>([
    ["LA", ["US"], ["los angeles|US"]],
    ["LA, CA", ["US"], ["los angeles|US"]],
    ["Los Angeles, CA", ["US"], ["los angeles|US"]],
    // After a place, LA is Louisiana.
    ["New Orleans, LA", ["US"], ["new orleans|US"]],
    ["Baton Rouge, LA", ["US"], []],
    ["Shreveport, LA", ["US"], []],
    // Not alone in its segment, so not a code at all.
    ["LA Fitness, Austin, TX", ["US"], ["austin|US"]],
  ])("reads LA as Los Angeles only when it leads its part: %j", (text, countries, cities) => {
    expect(placeInfo(text)).toEqual(place(countries, cities));
  });

  it("reads LA as Los Angeles after a remote word, and the part is remote", () => {
    expect(placeInfo("Remote - LA")).toEqual({
      countries: ["US"],
      namedCountries: ["US"],
      cities: ["los angeles|US"],
      remote: true,
      remoteCountries: ["US"],
    });
  });

  it("doesn't read English words as foreign country names", () => {
    expect(placeInfo("Long Island City, NY").countries).toEqual(["US"]);
    expect(placeInfo("Isle of Man").countries).toEqual(["IM"]);
  });

  it.each<readonly [string, readonly string[], readonly string[] | null]>([
    ["Berlin / Munich", ["DE"], ["berlin|DE", "munich|DE"]],
    ["London or Berlin", ["GB", "DE"], null],
    ["San Francisco, CA; New York, NY", ["US"], ["san francisco|US", "new york|US"]],
    ["Bengaluru\nHyderabad", ["IN"], null],
    ["Toronto, CA / Austin, TX / Vancouver, BC", ["CA", "US"], null],
  ])("reads every place in a multi-place string, in order, once: %j", (text, countries, cities) => {
    const info = placeInfo(text);
    expect(info.countries).toEqual(countries);
    if (cities !== null) expect(info.cities).toEqual(cities);
  });

  it("returns an empty answer for junk, and never throws", () => {
    for (const junk of ["", "   ", "N/A", "TBD", "🌍", "12345"]) {
      expect(placeInfo(junk)).toEqual(EMPTY);
    }
    const lorem = "lorem ipsum ".repeat(417).slice(0, 5000);
    expect(lorem).toHaveLength(5000);
    expect(() => placeInfo(lorem)).not.toThrow();
    expect(growth((size) => placeInfo("lorem ipsum ".repeat(size)), 100)).toBeLessThan(LINEAR);
  });

  it("returns an empty answer for a missing value", () => {
    expect(placeInfo(undefined as unknown as string)).toEqual(EMPTY);
    expect(placeInfo(null as unknown as string)).toEqual(EMPTY);
  });

  // Hazards found while building the tables (Tasks 2–4).

  it.each<Row>([
    ["Porto Alegre", ["BR"], ["porto alegre|BR"]],
    ["Porto", ["PT"], ["porto|PT"]],
    ["Kingston upon Thames", ["GB"], ["kingston upon thames|GB"]],
    ["Kingston, Jamaica", ["JM"], ["kingston|JM"]],
    ["Santiago de Compostela", ["ES"], ["santiago de compostela|ES"]],
    ["Santiago de Querétaro", ["MX"], ["queretaro|MX"]],
    ["Santiago de los Caballeros", ["DO"], ["santiago de los caballeros|DO"]],
    ["Santiago", ["CL"], ["santiago|CL"]],
    ["Newcastle upon Tyne", ["GB"], ["newcastle upon tyne|GB"]],
    ["京都", ["JP"], ["kyoto|JP"]],
    ["東京都", ["JP"], ["tokyo|JP"]],
    ["Navi Mumbai", ["IN"], ["navi mumbai|IN"]],
    ["New Taipei", ["TW"], ["new taipei|TW"]],
  ])("lets the longest name win: %j", (text, countries, cities) => {
    expect(placeInfo(text)).toEqual(place(countries, cities));
  });

  it.each<CountriesRow>([
    ["Jersey City", ["US"]],
    ["Port of Spain", ["TT"]],
    ["El Salvador", ["SV"]],
    ["San Salvador", ["SV"]],
    ["Salvador, Bahia", ["BR"]],
    ["Kuala Lumpur", ["MY"]],
    ["Mexico City", ["MX"]],
    ["New Jersey", ["US"]],
    ["Papua New Guinea", ["PG"]],
  ])("doesn't read a country inside a longer place name: %j", (text, countries) => {
    expect(placeInfo(text).countries).toEqual(countries);
  });

  it.each<CountriesRow>([
    ["Remote - Northeast US / New England", ["US"]],
    ["Boston, MA (New England)", ["US"]],
    ["New England", ["US"]],
    ["New Britain, CT", ["US"]],
    ["New Holland, PA", ["US"]],
    ["New Britain", []],
    ["New Holland", []],
    ["Nueva Holanda", []],
    ["New Zealand", ["NZ"]],
    ["New Caledonia", ["NC"]],
    ["Papua New Guinea", ["PG"]],
    ["New Mexico", ["US"]],
    ["New Jersey", ["US"]],
    ["New South Wales", ["AU"]],
    ["New Delhi", ["IN"]],
    // Only a capitalised prefix names a place: "our new Germany office" is still Germany.
    ["our new Germany office", ["DE"]],
  ])("doesn't read a country after a 'New' that names another place: %j", (text, countries) => {
    expect(placeInfo(text).countries).toEqual(countries);
  });

  it.each<CountriesRow>([
    ["Athens, Georgia", []],
    ["Rome, Georgia", []],
    ["Atlanta, Georgia", ["US"]],
    ["Tbilisi, Georgia", ["GE"]],
  ])("drops a city that every reading of the next place contradicts: %j", (text, countries) => {
    expect(placeInfo(text).countries).toEqual(countries);
  });

  it.each<CountriesRow>([
    ["Remote (MT)", []],
    ["Remote - ET", []],
    ["Remote (EST)", []],
    ["Remote - PST", []],
    ["Remote - US (PT)", ["US"]],
    ["Remote - US (EST), CA", ["US", "CA"]],
    // After a city or an unknown place, a time zone's letters are still a code.
    ["Bozeman, MT", ["US"]],
    ["Billings, MT", ["US"]],
    ["Lisbon, PT", ["PT"]],
    ["Valletta, MT", ["MT"]],
  ])("never reads a lone time zone as a country: %j", (text, countries) => {
    expect(placeInfo(text).countries).toEqual(countries);
  });

  it.each<CountriesRow>([
    ["Remote - GA", []],
    ["Remote - PA", []],
    ["Remote - MA", []],
    ["Remote - CO", []],
    ["CA", []],
    // Ruling final I3: "XX, K" with XX a subdivision of K reads K alone, as in an address.
    ["CA, US", ["US"]],
    ["DE OR NL", ["DE", "NL"]],
    // A state code or a city next to it doesn't make it a country.
    ["GA, TX", ["US"]],
    ["GA, Atlanta", ["US"]],
    ["CA, Toronto", ["CA"]],
    ["CA, Canada", ["CA"]],
    ["US, CA", ["US", "CA"]],
    ["Remote - US, CA", ["US", "CA"]],
    ["Berlin, DE", ["DE"]],
    ["FR", ["FR"]],
    ["GB", ["GB"]],
    ["IN-KA", ["IN"]],
    ["CA-ON", ["CA"]],
  ])(
    "reads a lone code that is a country and a US state as a country only beside another: %j",
    (text, countries) => {
      expect(placeInfo(text).countries).toEqual(countries);
    },
  );

  it.each<CountriesRow>([
    ["Dublin OH", ["US"]],
    ["Athens GA", ["US"]],
    ["Birmingham AL", ["US"]],
    ["Paris TX", ["US"]],
    ["Austin TX", ["US"]],
    ["Berlin DE", ["DE"]],
    ["London ON", ["CA"]],
    // A country code with no state reading doesn't overrule the city ("IT" is a department).
    ["Berlin IT", ["DE"]],
    ["Seattle PT", ["US"]],
    // A code that names no single place doesn't overrule the city either (AM: Armenia, Amazonas).
    ["Berlin AM", ["DE"]],
  ])(
    "reads a code that ends its segment right after a city against the city: %j",
    (text, countries) => {
      expect(placeInfo(text).countries).toEqual(countries);
    },
  );

  it.each<Row>([
    ["台北市南京東路", ["TW"], ["taipei|TW"]],
    ["重慶南路, 台北", ["TW"], ["taipei|TW"]],
    ["杭州南路一段, 臺北市", ["TW"], ["taipei|TW"]],
    ["南京東路", [], []],
    ["Nanjing E. Rd., Taipei", ["TW"], ["taipei|TW"]],
    ["Nanjing Dong Lu, Shanghai", ["CN"], ["shanghai|CN"]],
    ["Rue de Paris, Montréal", ["CA"], ["montreal|CA"]],
    ["Avenue of the Americas, New York, NY", ["US"], ["new york|US"]],
    ["Victoria Street, London", ["GB"], ["london|GB"]],
    // A house number is not a linking word.
    ["Calle 100 Bogotá", ["CO"], ["bogota|CO"]],
  ])("doesn't read a place inside a street name: %j", (text, countries, cities) => {
    expect(placeInfo(text)).toEqual(place(countries, cities));
  });

  it.each<CountriesRow>([
    ["DE OR NL", ["DE", "NL"]],
    ["IN or US", ["IN", "US"]],
    ["US / CA", ["US", "CA"]],
    ["US, UK", ["US", "GB"]],
    ["US or Canada", ["US", "CA"]],
    ["Remote - US or Canada", ["US", "CA"]],
    ["Work with us", []],
    ["WORK AT HOME", []],
    ["Remote OR Hybrid", []],
    ["REMOTE OR HYBRID", []],
    ["US Canada", ["CA"]],
  ])("reads code lists itself, never a prose word as a code: %j", (text, countries) => {
    expect(placeInfo(text).countries).toEqual(countries);
  });

  it.each<CountriesRow>([
    // R4: a code after a country is another country, so lists of countries read whole.
    ["Canada, US", ["CA", "US"]],
    ["Germany, AT, CH", ["DE", "AT", "CH"]],
    ["US, CA", ["US", "CA"]],
    ["Remote - US, CA", ["US", "CA"]],
    // A country written as a capitals code reads like one ("UK, CA" is two countries).
    ["UK, CA", ["GB", "CA"]],
  ])("reads a code after a country as another country: %j", (text, countries) => {
    expect(placeInfo(text).countries).toEqual(countries);
  });

  it.each<CountriesRow>([
    // The country's own code, or one of its own subdivision codes.
    ["India, IN", ["IN"]],
    ["India, KA", ["IN"]],
    ["India, TN", ["IN"]],
    ["Canada, ON", ["CA"]],
    ["Israel, IL", ["IL"]],
    ["Panama, PA", ["PA"]],
    ["Brazil, SP", ["BR"]],
    // Neither, but a US state code: a US town named after a country.
    ["Peru, IN", ["US"]],
    ["Lebanon, PA", ["US"]],
    ["Mexico, MO", ["US"]],
    ["Jordan, MN", ["US"]],
    ["Remote - Peru, IN", ["US"]],
    // The accepted cost: a country and a US state code read as a US town.
    ["Germany, CA", ["US"]],
  ])("reads a code right after a country name against that country: %j", (text, countries) => {
    expect(placeInfo(text).countries).toEqual(countries);
  });

  it.each<CountriesRow>([
    ["Mumbai, MH", ["IN"]],
    ["Chennai, TN", ["IN"]],
    ["Curitiba, PR", ["BR"]],
    ["Adelaide, SA", ["AU"]],
    ["Dresden, SN", ["DE"]],
    ["Monterrey, NL", ["MX"]],
    ["Recife, PE", ["BR"]],
    ["Amsterdam, NL", ["NL"]],
    ["Guadalajara, JAL", ["MX"]],
    ["Sydney, NSW", ["AU"]],
    // Unknown cities before a code that is a country code and another country's state code.
    ["Patna, BR", []],
    ["Charlottetown, PE", []],
    ["St. John's, NL", []],
    // "K-XX": a country code, a hyphen, one of its own subdivision codes.
    ["DE-BY", ["DE"]],
    ["IN-KA", ["IN"]],
    ["CA-ON", ["CA"]],
    ["USA-CA-San Jose", ["US"]],
    // After a state name, a code reads against the state's country, as after a city.
    ["Indiana, IN", ["US"]],
    ["California, CA", ["US"]],
    // Fix round 2, N3: Ontario, California, or the province.
    ["Ontario, CA", ["CA", "US"]],
    ["Bavaria, DE", ["DE"]],
    ["Georgia, GA", ["US"]],
    ["Punjab, PK", ["PK"]],
  ])(
    "settles a code that is also a country code from the place before it: %j",
    (text, countries) => {
      expect(placeInfo(text).countries).toEqual(countries);
    },
  );

  it.each<CountriesRow>([
    ["Pará", ["BR"]],
    ["Belém, Pará", ["BR"]],
    ["Trabajo remoto para México", ["MX"]],
    ["Vaga remota para Portugal", ["PT"]],
    ["Bahía Blanca, Argentina", ["AR"]],
    ["Texas or Florida", ["US"]],
    ["Remote in Texas", ["US"]],
    ["Paris Texas", ["US"]],
    ["Georgia Tech, Atlanta", ["US"]],
  ])("reads a state name only as a whole location segment: %j", (text, countries) => {
    expect(placeInfo(text).countries).toEqual(countries);
  });

  it.each<Row>([
    ["Lahore, Punjab, Pakistan", ["PK"], ["lahore|PK"]],
    ["Victoria, BC", ["CA"], ["victoria|CA"]],
    ["Birmingham, Alabama", ["US"], []],
    ["Perth, Scotland", ["GB"], []],
    ["Hyderabad, Sindh, Pakistan", ["PK"], []],
    ["London, Canada", ["CA"], []],
  ])("drops a city or state the next place contradicts: %j", (text, countries, cities) => {
    expect(placeInfo(text)).toEqual(place(countries, cities));
  });

  it.each<CountriesRow>([
    // Twin towns: on its own the name gives no country; beside its state or country, that one.
    ["Kingston", []],
    ["Kingston, ON", ["CA"]],
    ["Kingston, Jamaica", ["JM"]],
    ["Victoria", []],
    ["Victoria, BC", ["CA"]],
  ])("a name two countries' towns share gives neither on its own: %j", (text, countries) => {
    expect(placeInfo(text).countries).toEqual(countries);
  });

  it.each<CountriesRow>([
    // A name shared with a smaller place keeps only the hub on its own; beside a state or country
    // that contradicts it, the hub is dropped.
    ["Perth", ["AU"]],
    ["Perth, WA", ["AU"]],
    ["Perth, Scotland", ["GB"]],
    ["Hyderabad", ["IN"]],
    ["Hyderabad, Telangana", ["IN"]],
    ["Hyderabad, India", ["IN"]],
    ["Hyderabad, Sindh", ["PK"]],
    ["Karachi, Sindh", ["PK"]],
  ])("a hub name reads as the hub unless its state says otherwise: %j", (text, countries) => {
    expect(placeInfo(text).countries).toEqual(countries);
  });

  it.each<Row>([
    // Punjab is a state of India and a province of Pakistan.
    ["Punjab", [], []],
    ["Lahore, Punjab", ["PK"], ["lahore|PK"]],
    ["Lahore, Punjab, Pakistan", ["PK"], ["lahore|PK"]],
    ["Mohali, Punjab", ["IN"], ["mohali|IN"]],
    ["Punjab, India", ["IN"], []],
    // Amazonas is a state of Brazil and of Venezuela, and a department of Colombia and of Peru.
    ["Amazonas", [], []],
    ["Manaus, Amazonas", ["BR"], ["manaus|BR"]],
  ])(
    "settles a state name another country shares from its neighbours: %j",
    (text, countries, cities) => {
      expect(placeInfo(text)).toEqual(place(countries, cities));
    },
  );

  it.each<Row>([
    ["Plano Piloto, Brasília", ["BR"], ["brasilia|BR"]],
    ["Essen", ["DE"], ["essen|DE"]],
    ["Lima", ["PE"], ["lima|PE"]],
    ["جدة", ["SA"], ["jeddah|SA"]],
    ["대구", ["KR"], ["daegu|KR"]],
    ["กรุงเทพมหานคร", ["TH"], ["bangkok|TH"]],
  ])(
    "reads a city that is also an everyday word only where it is a place: %j",
    (text, countries, cities) => {
      expect(placeInfo(text)).toEqual(place(countries, cities));
    },
  );

  it("doesn't read a country inside a longer katakana word", () => {
    // タイ (Thailand) sits inside フルタイム (full-time) and パートタイム (part-time).
    expect(placeInfo("東京都 (フルタイム)")).toEqual(place(["JP"], ["tokyo|JP"]));
    expect(placeInfo("パートタイム")).toEqual(EMPTY);
    expect(placeInfo("タイ").countries).toEqual(["TH"]);
  });

  it("reads each part between ; | and newlines on its own, but not inside brackets", () => {
    expect(placeInfo("Remote (US; Canada)").countries).toEqual(["US", "CA"]);
    expect(placeInfo("London | Berlin | Remote").countries).toEqual(["GB", "DE"]);
    expect(placeInfo("Berlin, DE\r\nParis, FR").countries).toEqual(["DE", "FR"]);
  });
});

describe("locationWithCountry", () => {
  it.each<readonly [string | null, string, string]>([
    ["Berlin", "DE", "Berlin"],
    ["Bangalore", "in", "Bangalore"],
    ["Remote", "DE", "Remote, Germany"],
    ["Remote (EMEA)", "DE", "Remote (EMEA), Germany"],
    ["Springfield", "US", "Springfield, United States"],
    ["", "IN", "India"],
    [null, "IN", "India"],
    ["Berlin", "ZZ", "Berlin"],
  ])(
    "adds the board's country only when the location doesn't name it: %j, %j",
    (location, code, result) => {
      expect(locationWithCountry(location, code)).toBe(result);
    },
  );

  it("counts a country named by code, city or state, but not by a region", () => {
    expect(locationWithCountry("Austin, TX", "US")).toBe("Austin, TX");
    expect(locationWithCountry("Karnataka", "IN")).toBe("Karnataka");
    expect(locationWithCountry("Remote - FR", "FR")).toBe("Remote - FR");
    // DE is also Delaware, so a lone DE names no country.
    expect(locationWithCountry("Remote - DE", "DE")).toBe("Remote - DE, Germany");
    expect(locationWithCountry("DACH", "DE")).toBe("DACH, Germany");
  });

  it("adds the country when the location's own name is ambiguous", () => {
    expect(locationWithCountry("Cambridge", "GB")).toBe("Cambridge, United Kingdom");
    expect(placeInfo(locationWithCountry("Cambridge", "GB"))).toEqual(
      place(["GB"], ["cambridge|GB"]),
    );
    expect(locationWithCountry("Georgia", "US")).toBe("Georgia, United States");
    expect(locationWithCountry("Punjab", "IN")).toBe("Punjab, India");
  });
});

describe("locationWithCountry on long input", () => {
  it("trims the end in linear time", () => {
    locationWithCountry("Berlin", "DE");
    const spaced = (size: number) => `Austin,${" ".repeat(size)}TX`;
    const slowdown = growth((size) => locationWithCountry(spaced(size), "US"), 12_500);
    expect(slowdown).toBeLessThan(LINEAR);
    // As for "Austin, TX": the location already names the country, so it comes back unchanged.
    expect(locationWithCountry(spaced(100_000), "US")).toBe(spaced(100_000));
    expect(locationWithCountry("Austin, TX", "US")).toBe("Austin, TX");

    const trailing = (size: number) => `Springfield${", ;".repeat(size)}`;
    expect(locationWithCountry(trailing(50_000), "US")).toBe("Springfield, United States");
    const trimming = growth((size) => locationWithCountry(trailing(size), "US"), 6_250);
    expect(trimming).toBeLessThan(LINEAR);
  });
});

describe("a town or district that shares a hub's name", () => {
  it.each<Row>([
    ["San Francisco, Córdoba, Argentina", ["AR"], ["cordoba|AR"]],
    ["San Francisco, Cordoba, Argentina (Hybrid)", ["AR"], ["cordoba|AR"]],
    ["San Antonio, Valparaíso, Chile", ["CL"], ["valparaiso|CL"]],
    ["San Francisco, Heredia, Costa Rica", ["CR"], ["heredia|CR"]],
    ["San Antonio, Pasig, Philippines", ["PH"], ["pasig|PH"]],
    ["Palermo, Buenos Aires, Argentina", ["AR"], ["buenos aires|AR"]],
    ["Alexandria, Sydney, Australia", ["AU"], ["sydney|AU"]],
    ["Waterloo, London, UK", ["GB"], ["london|GB"]],
    ["Menlo Park, Pretoria, South Africa", ["ZA"], ["pretoria|ZA"]],
  ])("%s", (text, countries, cities) => {
    expect(placeInfo(text)).toEqual(place(countries, cities));
  });

  it.each<Row>([
    // A list of offices is written the same way, so any pair the table doesn't hold keeps both.
    ["London, Berlin, Germany", ["GB", "DE"], ["london|GB", "berlin|DE"]],
    ["London, New York, USA", ["GB", "US"], ["london|GB", "new york|US"]],
    [
      "San Francisco, Buenos Aires, Argentina",
      ["US", "AR"],
      ["san francisco|US", "buenos aires|AR"],
    ],
    [
      "London, Montreal, Singapore",
      ["GB", "CA", "SG"],
      ["london|GB", "montreal|CA", "singapore|SG"],
    ],
    // So does a pair it holds, when anything but a comma joins the two or no country follows.
    ["San Francisco or Córdoba, Argentina", ["US", "AR"], ["san francisco|US", "cordoba|AR"]],
    ["San Francisco / Córdoba, Argentina", ["US", "AR"], ["san francisco|US", "cordoba|AR"]],
    ["San Francisco & Córdoba, Argentina", ["US", "AR"], ["san francisco|US", "cordoba|AR"]],
    ["San Francisco, CA, Córdoba, Argentina", ["US", "AR"], ["san francisco|US", "cordoba|AR"]],
    ["San Francisco, Córdoba", ["US", "AR"], ["san francisco|US", "cordoba|AR"]],
    ["Córdoba, San Francisco, United States", ["US", "AR"], ["cordoba|AR", "san francisco|US"]],
  ])("keeps both of %s", (text, countries, cities) => {
    const info = placeInfo(text);
    expect(new Set(info.countries)).toEqual(new Set(countries));
    expect(new Set(info.cities)).toEqual(new Set(cities));
  });
});

describe("place data", () => {
  it("writes each hub's namesake with a city of the table, and another city's name", () => {
    const keys = new Set(CITIES.map((city) => city.key));
    for (const [city, names] of Object.entries(HUB_NAMESAKES)) {
      expect(keys.has(city), city).toBe(true);
      for (const name of names) {
        const hubs = citiesNamed(name);
        expect(hubs.length, name).toBeGreaterThan(0);
        const country = city.slice(city.indexOf("|") + 1);
        expect(
          hubs.map((hub) => hub.country),
          name,
        ).not.toContain(country);
      }
    }
  });

  it("reads every city code as a city in the city table", () => {
    const keys = new Set(CITIES.map((city) => city.key));
    for (const [code, key] of Object.entries(CITY_CODES)) {
      expect(code).toMatch(/^[A-Z]{2,3}$/);
      expect(keys.has(key), key).toBe(true);
    }
  });

  it("reads every code that needs a city beside it as a city in the city table", () => {
    const keys = new Set(CITIES.map((city) => city.key));
    for (const [code, key] of Object.entries(CITY_CODES_BESIDE_A_CITY)) {
      expect(code).toMatch(/^[A-Z]{2,3}$/);
      expect(keys.has(key), key).toBe(true);
      expect(CITY_CODES[code]).toBeUndefined();
    }
  });

  it("has a city's own local code only where the code alone would mislead", () => {
    const keys = new Set(CITIES.map((city) => city.key));
    for (const [code, cities] of Object.entries(CODES_OF_CITIES_ABROAD)) {
      expect(isBareCode(code), code).toBe(true);
      const elsewhere =
        subdivisionCountriesForCode(code).length > 0 || COUNTRY_CODES.includes(code);
      for (const key of cities) {
        const [name = "", country = ""] = key.split("|");
        expect(elsewhere || citiesNamed(name).length > 1, `${key} ${code}`).toBe(true);
        // A known city needs no entry in a country whose subdivisions the table codes; a city no
        // table knows is a state capital there.
        const inOwnState = subdivisionIdForCode(country, code) !== undefined;
        expect(inOwnState, `${key} ${code}`).toBe(!keys.has(key));
      }
    }
  });

  it("shares only names a subdivision in the table has, with countries outside it", () => {
    const inTable = new Set(SUBDIVISIONS.map((record) => record.country));
    const names = new Set(SUBDIVISIONS.flatMap((record) => record.names));
    for (const record of SHARED_SUBDIVISION_NAMES) {
      expect(inTable.has(record.country), record.country).toBe(false);
      expect(record.codes).toEqual([]);
      for (const name of record.names) expect(names.has(name), name).toBe(true);
    }
  });
});

describe("street and list words", () => {
  it.each([
    ["STREET_WORDS", STREET_WORDS],
    ["STREET_PREFIX_WORDS", STREET_PREFIX_WORDS],
    ["STREET_DIRECTION_WORDS", STREET_DIRECTION_WORDS],
    ["LIST_JOINING_WORDS", LIST_JOINING_WORDS],
    ["LIST_ARTICLE_WORDS", LIST_ARTICLE_WORDS],
    ["NEW_PREFIX_WORDS", NEW_PREFIX_WORDS],
    ["TIME_ZONE_WORDS", TIME_ZONE_WORDS],
    ["PLACE_QUALIFIER_WORDS", PLACE_QUALIFIER_WORDS],
    ["NEGATION_WORDS", NEGATION_WORDS],
    ["PLACE_FILLER_WORDS", PLACE_FILLER_WORDS],
    ["EXCLUSION_LEAD_WORDS", EXCLUSION_LEAD_WORDS],
  ])("stores every word folded, once: %s", (_name, words) => {
    for (const word of words) {
      expect(word).not.toBe("");
      expect(word).toBe(foldText(word));
    }
    expect(new Set(words).size).toBe(words.length);
  });
});

describe("time zone codes", () => {
  it("stores every code in capitals, once", () => {
    for (const code of TIME_ZONE_CODES) expect(code).toMatch(/^[A-Z]{2,4}$/);
    expect(new Set(TIME_ZONE_CODES).size).toBe(TIME_ZONE_CODES.length);
  });

  it("stores every time-zone phrase as plain words, which is how the reader compares them", () => {
    for (const phrase of TIME_ZONE_WORDS) expect(nameKey(phrase), phrase).toBe(phrase);
  });
});

describe("remote", () => {
  it("bare remote, worldwide words and job-type words mean anywhere", () => {
    for (const text of [
      "Remote",
      "Remote, Worldwide",
      "Remote - Anywhere",
      "100% Remote",
      "Fully remote (Full-time)",
      "Remote (Contract)",
      "WFH",
    ]) {
      expect(placeInfo(text), text).toEqual(remotePlace("anywhere"));
    }
  });

  it.each<CountriesRow>([
    ["Remoto - México", ["MX"]],
    ["Télétravail (France)", ["FR"]],
    ["Homeoffice, Deutschland", ["DE"]],
    ["Remote (US / India)", ["US", "IN"]],
    ["Remote - US only", ["US"]],
    ["US Remote", ["US"]],
    ["US-Remote", ["US"]],
    ["Remote US", ["US"]],
    ["United States (Remote)", ["US"]],
    ["Remote - US or Canada", ["US", "CA"]],
    ["US / India - Remote", ["US", "IN"]],
    ["Remote in US", ["US"]],
    ["REMOTE IN US", ["US"]],
    ["Anywhere in the US", ["US"]],
    // CA alone is Canada or California, so it names no country and the limit names nothing.
    ["Remote - CA", []],
    ["Remote - TX", ["US"]],
    ["リモート（東京）", ["JP"]],
  ])("limits a remote role to the places it names, in any language: %j", (text, limit) => {
    expect(placeInfo(text).remoteCountries).toEqual(limit);
  });

  it("limits a remote role to a city's country, and to a region's members", () => {
    expect(placeInfo("Bengaluru, India (Remote)")).toEqual(
      remotePlace(["IN"], ["IN"], ["bengaluru|IN"]),
    );
    expect(placeInfo("Remote (EMEA)").remoteCountries).toEqual(regionMembers("EMEA"));
    expect(placeInfo("Remote (SEA)").remoteCountries).toEqual(regionMembers("SEA"));
    expect(regionMembers("EMEA")?.length).toBeGreaterThan(0);
  });

  it.each<readonly [string]>([
    ["Remote - Bay Area"],
    ["Remote (EST)"],
    ["Remote (sea)"],
    ["Remote OR Hybrid, Gotham"],
    // A name that could be two countries is a place, though it settles on none.
    ["Remote - Cambridge"],
    ["Remote - Georgia"],
  ])("a limit naming nothing recognisable is empty, not anywhere: %j", (text) => {
    expect(placeInfo(text)).toMatchObject({ remote: true, remoteCountries: [] });
  });

  it.each<CountriesRow>([
    ["Remote - Eastern Time (ET)", []],
    ["Remote - Pacific Time (PT)", []],
    ["Remote (EST)", []],
    ["Remote, GMT+1 ± 2 hours", []],
    ["Remote (UTC-5 to UTC+1)", []],
    ["Remote - Central European Time (CET)", []],
    ["Remote - Central Standard Time (CT)", []],
    ["Remote (utc+05:30)", []],
    ["Remote - Alaska Time", []],
    ["Remote - Hawaii Time (HST)", []],
    ["Remote - US (PT)", ["US"]],
    ["Remote - US, Pacific Time", ["US"]],
  ])("never reads a time zone as a place or as a limit: %j", (text, countries) => {
    const info = placeInfo(text);
    expect(info.countries).toEqual(countries);
    expect(info.remoteCountries).toEqual(countries);
  });

  it("still reads a time zone's letters after a city or an unknown place", () => {
    expect(placeInfo("Bozeman, MT").countries).toEqual(["US"]);
    expect(placeInfo("Lisbon, PT").countries).toEqual(["PT"]);
    expect(placeInfo("Alaska").countries).toEqual(["US"]);
    expect(placeInfo("Remote - Alaska").remoteCountries).toEqual(["US"]);
  });

  it.each<
    readonly [
      text: string,
      limit: "anywhere" | readonly string[],
      countries: readonly string[],
      cities: readonly string[],
    ]
  >([
    ["New York, NY; Remote", "anywhere", ["US"], ["new york|US"]],
    ["London | Berlin | Remote (Germany)", ["DE"], ["GB", "DE"], ["london|GB", "berlin|DE"]],
    // DE alone is Germany or Delaware, so a lone DE names no country.
    ["London | Berlin | Remote (DE)", [], ["GB", "DE"], ["london|GB", "berlin|DE"]],
    ["Remote (US); Remote (Canada)", ["US", "CA"], ["US", "CA"], []],
    ["Remote; Remote (US)", "anywhere", ["US"], []],
    ["Remote (US); Remote (US, Canada)", ["US", "CA"], ["US", "CA"], []],
    ["Remote (EST); Remote (France)", ["FR"], ["FR"], []],
    ["Remote (EST); Remote (Gotham)", [], [], []],
  ])("reads each part of a multi-part string on its own: %j", (text, limit, countries, cities) => {
    expect(placeInfo(text)).toEqual(remotePlace(limit, countries, cities));
  });

  it.each<readonly [string]>([
    ["Remote - Worldwide (US hours)"],
    ["Remote - Global (US preferred)"],
    ["Remote, anywhere (EU time zones)"],
    ["Remote - Worldwide (Europe overlap)"],
    ["Remote - Worldwide (US working hours)"],
    ["Remote - International (UK business hours)"],
    ["Remote - Worldwide (US Eastern Time)"],
    ["Remote - Worldwide (US PT)"],
  ])(
    "a country that only qualifies hours or a time zone leaves a worldwide role open: %j",
    (text) => {
      expect(placeInfo(text)).toEqual(remotePlace("anywhere"));
    },
  );

  it.each<readonly [string]>([
    ["Remote (EU timezone)"],
    ["Remote - US Eastern Time"],
    ["Remote (UK hours)"],
    ["Remote - US preferred"],
    ["Remote - Germany working hours"],
    ["Remote - US PT"],
    ["Remote - Canada time zones"],
    ["Remote (Deutschland Zeitzone)"],
    // Something else the reader doesn't know keeps a worldwide role closed.
    ["Remote - Worldwide (Bay Area, US hours)"],
    // The qualifier names no limit, and a name that settles on nothing can't stand in for one.
    ["Remote - Georgia (US hours)"],
  ])("a country that only qualifies hours or a time zone is no limit: %j", (text) => {
    expect(placeInfo(text)).toEqual(remotePlace([]));
  });

  it("keeps the places beside a qualifying country, and a country that doesn't qualify", () => {
    expect(placeInfo("Remote - Berlin (US hours)")).toEqual(
      remotePlace(["DE"], ["DE"], ["berlin|DE"]),
    );
    expect(placeInfo("Remote - Worldwide (US hours), Germany")).toEqual(
      remotePlace(["DE"], ["DE"]),
    );
    expect(placeInfo("Remote - US, Eastern Time")).toEqual(remotePlace(["US"], ["US"]));
    expect(placeInfo("Remote - US (EST)")).toEqual(remotePlace(["US"], ["US"]));
    expect(placeInfo("Remote - US (Pacific Time)")).toEqual(remotePlace(["US"], ["US"]));
    expect(placeInfo("Remote - US only")).toEqual(remotePlace(["US"], ["US"]));
    expect(placeInfo("Anywhere in the US")).toEqual(remotePlace(["US"], ["US"]));
    // "Full-time", "part time" and the like are not directly after the country.
    expect(placeInfo("Remote US Full-time")).toEqual(remotePlace(["US"], ["US"]));
  });

  it.each<readonly [string, "anywhere" | readonly string[]]>([
    // A list followed by hours or time zones qualifies every country in it.
    ["Remote (Canada, US time zones)", []],
    ["Remote - UK/Ireland time zone", []],
    ["Remote - Germany or France hours", []],
    ["Remote - US, Canada and Mexico working hours", []],
    ["Remote - Worldwide (UK and Ireland hours)", "anywhere"],
    // An article between the items doesn't break the list.
    ["Remote - Germany and the US time zones", []],
    ["Remote - Canada, the US time zones", []],
    ["Remote - Worldwide (the UK and the US hours)", "anywhere"],
    ["Remote - France or an EU time zone", []],
    // A country with other words or a bracket between it and the hours is a place of its own.
    ["Remote - US, Eastern Time", ["US"]],
    ["Remote - US (UK hours)", ["US"]],
    ["Remote - US, hours flexible", ["US"]],
    ["Remote - US only, UK hours", ["US"]],
  ])("reads the countries of a list as one qualifier: %j", (text, limit) => {
    expect(placeInfo(text).remoteCountries).toEqual(limit);
    expect(placeInfo(text).countries).toEqual(limit === "anywhere" ? [] : limit);
  });

  it("reads a qualifier in a part of its own", () => {
    expect(placeInfo("Remote - Worldwide (US hours); Remote (Canada)")).toEqual(
      remotePlace("anywhere", ["CA"]),
    );
    expect(placeInfo("Remote (US hours); Remote (Canada)")).toEqual(remotePlace(["CA"], ["CA"]));
  });

  it("adds the board's country when the only mention of it is a qualifier", () => {
    expect(locationWithCountry("Remote (US hours)", "US")).toBe("Remote (US hours), United States");
    expect(locationWithCountry("Remote (US)", "US")).toBe("Remote (US)");
  });

  it.each<readonly [string]>([
    ["On-site, no remote"],
    ["Not remote"],
    ["Non-remote"],
    ["non remote"],
    ["Sin teletrabajo"],
    ["Kein Homeoffice"],
    ["Keine Remote-Arbeit"],
    ["Pas de télétravail"],
    ["Sem home office"],
    ["Niet remote"],
    ["NO REMOTE"],
  ])("a negated remote word is not remote: %j", (text) => {
    expect(placeInfo(text)).toEqual(place([], []));
  });

  it("reads NO and SIN written in capitals as codes, not as negations", () => {
    expect(placeInfo("NO - Remote")).toEqual(remotePlace(["NO"], ["NO"]));
    expect(placeInfo("Oslo, NO - Remote")).toEqual(remotePlace(["NO"], ["NO"], ["oslo|NO"]));
    expect(placeInfo("SIN - Remote")).toMatchObject({ remote: true });
    expect(placeInfo("Remote - NO")).toMatchObject({ remote: true, remoteCountries: ["NO"] });
    // Written in capitals, a word that is also a code is the code before a remote word too.
    expect(placeInfo("NO Remote")).toMatchObject({ remote: true });
    expect(placeInfo("SIN Remote")).toMatchObject({ remote: true });
    expect(placeInfo("Oslo, NO Remote")).toMatchObject({ remote: true });
    expect(placeInfo("Oslo, NO, Remote")).toMatchObject({ remote: true });
    // Except when the part has no lowercase letters: then capitals say nothing, and a NO right
    // before the remote word, with a space or a hyphen with no spaces, is a negation.
    expect(placeInfo("NO REMOTE")).toEqual(place([], []));
    expect(placeInfo("  NO   REMOTE ")).toEqual(place([], []));
    expect(placeInfo("NO-REMOTE")).toMatchObject({ remote: false, remoteCountries: null });
    expect(placeInfo("SIN TELETRABAJO")).toMatchObject({ remote: false });
    expect(placeInfo("ONSITE, NO REMOTE")).toMatchObject({ remote: false, remoteCountries: null });
    // A spaced hyphen or a comma still keeps NO a code, in capitals too.
    expect(placeInfo("OSLO, NO - REMOTE")).toEqual(remotePlace(["NO"], ["NO"], ["oslo|NO"]));
    expect(placeInfo("OSLO, NO, REMOTE")).toMatchObject({ remote: true });
    expect(placeInfo("NO - REMOTE")).toMatchObject({ remote: true });
    // Only a capitals word is a code.
    expect(placeInfo("No Remote")).toEqual(place([], []));
    expect(placeInfo("no remote")).toEqual(place([], []));
    expect(placeInfo("Sin teletrabajo")).toEqual(place([], []));
    expect(placeInfo("SEM TELETRABALHO")).toEqual(place([], []));
    expect(placeInfo("NOT REMOTE")).toEqual(place([], []));
    expect(placeInfo("NON-REMOTE")).toEqual(place([], []));
  });

  it("only a negation word directly before the remote word negates it", () => {
    // Spaces around the hyphen: the hyphen is a separator, not a joiner.
    expect(placeInfo("no - remote")).toMatchObject({ remote: true });
    expect(placeInfo("Not - Remote")).toMatchObject({ remote: true });
    expect(placeInfo("non – remote")).toMatchObject({ remote: true });
    expect(placeInfo("no -- remote")).toMatchObject({ remote: true });
    expect(placeInfo("no, remote")).toMatchObject({ remote: true });
    expect(placeInfo("no/remote")).toMatchObject({ remote: true });
    // A hyphen with no spaces joins them, as does any run of spaces.
    expect(placeInfo("non-remote")).toMatchObject({ remote: false });
    expect(placeInfo("not-remote")).toMatchObject({ remote: false });
    expect(placeInfo("no   remote")).toMatchObject({ remote: false });
    expect(placeInfo("no\u00a0remote")).toMatchObject({ remote: false });
    expect(placeInfo("Berlin (No Remote)")).toEqual(place(["DE"], ["berlin|DE"]));
    expect(placeInfo("On-site, no remote")).toEqual(place([], []));
  });

  it("keeps the places of a part that is not remote", () => {
    expect(placeInfo("Berlin (No Remote)")).toEqual(place(["DE"], ["berlin|DE"]));
    expect(placeInfo("Non-remote - Austin, TX")).toEqual(place(["US"], ["austin|US"]));
    expect(placeInfo("Austin, TX - Not Remote")).toEqual(place(["US"], ["austin|US"]));
  });

  it("is remote when a remote word is not negated", () => {
    expect(placeInfo("Remote, no relocation")).toEqual(remotePlace("anywhere"));
    expect(placeInfo("Remote; no remote for interns")).toEqual(
      expect.objectContaining({ remote: true, remoteCountries: "anywhere" }),
    );
    expect(placeInfo("No office, remote")).toEqual(remotePlace("anywhere"));
    expect(placeInfo("Remote, no remote for interns")).toMatchObject({ remote: true });
    // Only a negation word directly before the remote word turns it off.
    expect(placeInfo("No, remote")).toMatchObject({ remote: true });
    expect(placeInfo("Not hybrid, remote")).toMatchObject({ remote: true });
    expect(placeInfo("Remote (unknown)")).toMatchObject({ remote: true });
    expect(placeInfo("Nonremote")).toMatchObject({ remote: false });
  });

  it("is not remote without a remote word", () => {
    expect(placeInfo("Hybrid - Berlin")).toMatchObject({ remote: false, remoteCountries: null });
    expect(placeInfo("Berlin")).toMatchObject({ remote: false, remoteCountries: null });
    expect(placeInfo("")).toEqual(EMPTY);
    expect(placeInfo("Remoteness, Berlin")).toMatchObject({ remote: false });
  });

  it("remembers answers, frozen", () => {
    clearPlaceCache();
    const first = placeInfo("Berlin");
    expect(placeInfo("Berlin")).toBe(first);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.countries)).toBe(true);
    expect(Object.isFrozen(first.cities)).toBe(true);
    const limited = placeInfo("Remote (US / India)");
    expect(Object.isFrozen(limited.remoteCountries)).toBe(true);
    expect(() => (limited.countries as string[]).push("FR")).toThrow(TypeError);
    clearPlaceCache();
    const second = placeInfo("Berlin");
    expect(second).not.toBe(first);
    expect(second).toEqual(first);
    // Junk gives an empty, frozen answer too.
    expect(placeInfo(undefined as unknown as string)).toEqual(EMPTY);
    expect(Object.isFrozen(placeInfo(undefined as unknown as string))).toBe(true);
  });

  it("forgets once full, and never remembers huge input", () => {
    clearPlaceCache();
    const first = placeInfo("City 0");
    for (let city = 1; city <= 5000; city += 1) placeInfo(`City ${city}`);
    expect(placeInfo("City 0")).not.toBe(first);
    expect(placeInfo("City 0")).toEqual(first);

    const huge = `Berlin${" ".repeat(600)}`;
    expect(huge.length).toBeGreaterThan(500);
    expect(placeInfo(huge)).not.toBe(placeInfo(huge));
    expect(placeInfo(huge)).toEqual(placeInfo(huge));
    const edge = `Berlin${" ".repeat(494)}`;
    expect(edge).toHaveLength(500);
    expect(placeInfo(edge)).toBe(placeInfo(edge));
  });

  it("reads long hostile input in linear time", () => {
    placeInfo("Berlin");
    const hostile: Array<(size: number) => string> = [
      (size) => "remote ".repeat(15 * size),
      (size) => `Remote${"x".repeat(100 * size)}`,
      (size) => `${"a".repeat(100 * size)} remote`,
      (size) => `Remote ${"Eastern Time, ".repeat(8 * size)}`,
      (size) => `Remote ${"UTC+1 ".repeat(16 * size)}`,
      (size) => `Remote${", Berlin".repeat(12 * size)}`,
      (size) => `Remote (${"(".repeat(50 * size)}`,
      (size) => `${"time ".repeat(20 * size)}zone remote`,
      (size) => `remote time${" ".repeat(50 * size)},zone`,
      (size) => `${"remot".repeat(20 * size)}e`,
      (size) => "远程".repeat(30 * size),
      (size) => "no remote ".repeat(10 * size),
      (size) => `no${" ".repeat(100 * size)}remote`,
      (size) => `${"non-".repeat(25 * size)}remote`,
      (size) => `Remote ${"US hours, ".repeat(10 * size)}`,
      (size) => `Remote ${"US ".repeat(30 * size)}hours`,
      (size) => `Remote ${"Eastern Time ".repeat(8 * size)}`,
      (size) => `Remote ${"US, ".repeat(25 * size)}hours`,
      (size) => `Worldwide remote ${"UK or ".repeat(16 * size)}time zones`,
      (size) => `Remote ${"Germany hours ".repeat(8 * size)}`,
      // Time-zone codes that are also country codes, in one long run.
      (size) => `Remote ${"PT ".repeat(33 * size)}`,
      (size) => `Remote ${"MT ".repeat(33 * size)}`,
      (size) => `Remote ${"ET ".repeat(33 * size)}`,
      (size) => `Remote ${"PT PT ".repeat(16 * size)}`,
      (size) => `Remote ${"US hours ".repeat(12 * size)}`,
      (size) => `Remote ${"NO - Remote ".repeat(8 * size)}`,
      (size) => `${"NO REMOTE ".repeat(10 * size)}`,
      (size) => `${"SIN remote ".repeat(9 * size)}`,
      (size) => `Remote US${", the".repeat(20 * size)} UK hours`,
      (size) => `Remote ${"or ".repeat(30 * size)}hours`,
      (size) => `remote ${"-".repeat(50 * size)} non${"-".repeat(50 * size)}remote`,
      // Exclusion words, side words and articles beside codes.
      (size) => "except Russia ".repeat(8 * size),
      (size) => `Remote - Worldwide ${"except Russia ".repeat(8 * size)}`,
      (size) => `Remote ${"(except Russia) ".repeat(8 * size)}`,
      (size) => `Remote ${"all but ".repeat(20 * size)}`,
      (size) => `Remote ${"outside Sales ".repeat(10 * size)}`,
      (size) => `${"excluding sanctioned countries (Cuba) | ".repeat(6 * size)}`,
      (size) => `Remote ${"except the ".repeat(10 * size)}Russia`,
      (size) => `Remote ${"except Sales remote ".repeat(8 * size)}`,
      (size) => `Remote - Worldwide ${"excluding applicants from Russia, ".repeat(6 * size)}`,
      (size) => `Remote ${"US East ".repeat(16 * size)}`,
      (size) => `REMOTE ${"IN THE US OR ".repeat(8 * size)}`,
    ];
    // Every slow input is listed, not just the first.
    const slow = hostile.flatMap((text) => {
      const times = growth((size) => placeInfo(text(size)), 30);
      return times < LINEAR ? [] : [`${text(9).slice(0, 30)}… (${times.toFixed(1)} times)`];
    });
    expect(slow).toEqual([]);
  });

  // Their own test, so neither test nears the 5 s limit on a slow machine.
  it("reads long code runs, city codes, cities with states, list siblings and exclusion lead words in linear time", () => {
    placeInfo("Berlin");
    const hostile: Array<(size: number) => string> = [
      (size) => `Remote - ${"GA/PA/".repeat(16 * size)}`,
      (size) => `Remote - ${"IN, IL, OH, ".repeat(8 * size)}`,
      (size) => `${"US, CA, ".repeat(12 * size)}`,
      (size) => `${"CA, US, ".repeat(12 * size)}Remote`,
      (size) => `${"ES, PT, ".repeat(12 * size)}`,
      (size) => `${"SF, NYC, SEA, CHI, ".repeat(5 * size)}Remote`,
      (size) => `Remote ${"SEA ".repeat(25 * size)}`,
      (size) => `${"US and Canada ".repeat(7 * size)}Offices`,
      (size) => `Remote ${"in the US or the UK ".repeat(5 * size)}`,
      (size) => `Join ${"the US ".repeat(14 * size)}team`,
      (size) => `Remote - Worldwide ${"except for remote ".repeat(6 * size)}Russia`,
      (size) => `Remote - Worldwide except ${"the ".repeat(25 * size)}remote Russia`,
      (size) => `Remote ${"US / CA & ".repeat(10 * size)}`,
      // Cities written with a state.
      (size) => `Austin NSW${" 1".repeat(50 * size)}`,
      (size) => `Kansas City, ${"MO/KS/".repeat(16 * size)}`,
      (size) => `Portland ${"Office ".repeat(14 * size)}, OR`,
      (size) => "Portland, OR; ".repeat(7 * size),
      (size) => "Portland OR ".repeat(8 * size),
    ];
    const slow = hostile.flatMap((text) => {
      const times = growth((size) => placeInfo(text(size)), 30);
      return times < LINEAR ? [] : [`${text(9).slice(0, 30)}… (${times.toFixed(1)} times)`];
    });
    expect(slow).toEqual([]);
  });
});

describe("namedCountries", () => {
  const named = (text: string) => [...placeInfo(text).namedCountries];

  it("lists the countries a text names, never ones only a region implies", () => {
    expect(named("Singapore (APAC)")).toEqual(["SG"]);
    expect(named("Remote - EMEA")).toEqual([]);
    expect(named("Bangalore, IN")).toEqual(["IN"]);
    expect(named("London | Remote (EMEA)")).toEqual(["GB"]);
    expect(named("Texas")).toEqual(["US"]);
  });

  it("leaves countries alone: a region's members still count there", () => {
    const apac = placeInfo("Singapore (APAC)");
    expect(apac.countries).toContain("SG");
    expect(apac.countries).toContain("IN");
    expect(placeInfo("Remote - EMEA").countries).toContain("GB");
  });

  it("is frozen and empty for junk", () => {
    expect(Object.isFrozen(placeInfo("Singapore (APAC)").namedCountries)).toBe(true);
    expect(placeInfo("").namedCountries).toEqual([]);
    expect(placeInfo("N/A").namedCountries).toEqual([]);
  });
});

describe("a capital country code beside a side of the country, or an article", () => {
  it.each<readonly [string]>([
    ["Remote - US East Coast"],
    ["Remote (Continental US)"],
    ["Remote (US East)"],
    ["US East Coast - Remote"],
    ["Remote - Eastern US"],
    ["Remote (Northeast US)"],
    ["Remote US East"],
    ["Remote East Coast US"],
    ["Remote - Midwest US"],
    ["Remote - Southern US"],
    ["Remote - Contiguous US"],
    ["Remote - Central US"],
    ["Remote - US Midwest"],
    ["REMOTE US EAST COAST"],
    ["Remote - US West Coast, US only"],
  ])("limits the role to the country: %j", (text) => {
    expect(placeInfo(text)).toEqual(remotePlace(["US"], ["US"]));
  });

  it("reads a capital code after 'the' in an all-capitals list, and leaves IN unread", () => {
    const info = placeInfo("REMOTE IN THE US OR CANADA");
    expect(info.remoteCountries).toEqual(["US", "CA"]);
    expect(info.countries).toEqual(["US", "CA"]);
    expect(info.countries).not.toContain("IN");
    expect(placeInfo("REMOTE IN THE US")).toEqual(remotePlace(["US"], ["US"]));
    // The same list in lower case was already read.
    expect(placeInfo("Remote in the US or Canada").remoteCountries).toEqual(["US", "CA"]);
  });

  it("still leaves a code that is also a word, and a side with no country, unread", () => {
    expect(placeInfo("IT Support - Remote")).toEqual(remotePlace([]));
    expect(placeInfo("Remote - East Coast")).toEqual(remotePlace([]));
    expect(placeInfo("Remote - IN")).toEqual(remotePlace([]));
    // A time-zone code stays a time zone beside a side word.
    expect(placeInfo("Remote - PT East")).toEqual(remotePlace([]));
  });

  it("reads a US state code beside a side word as the US", () => {
    expect(placeInfo("Remote - NY East")).toEqual(remotePlace(["US"], ["US"]));
  });
});

describe("exclusion words", () => {
  const americas = regionMembers("Americas") ?? [];
  const europe = regionMembers("Europe") ?? [];

  it.each<readonly [string]>([
    ["Remote - Worldwide except Russia"],
    ["Remote (Anywhere but India)"],
    ["Remote - excluding China / Cuba / Russia and Belarus"],
    ["Remote (outside the EU)"],
    ["Remote - outside of the US"],
    ["Remote not in the US"],
    ["Remote - Anywhere, but India"],
    ["Remote - global, excl. Russia"],
    ["Remote - Worldwide (excluding China)"],
    ["Remote - weltweit außer Russland"],
    ["Remoto (excepto México)"],
    ["Télétravail - sauf Russie"],
  ])("leaves a role open to anywhere when an exclusion takes out the only places: %j", (text) => {
    expect(placeInfo(text)).toEqual(remotePlace("anywhere"));
  });

  it("keeps the places the exclusion doesn't touch", () => {
    expect(placeInfo("Remote (US only, except California)")).toEqual(remotePlace(["US"], ["US"]));
    expect(placeInfo("Remote (US or Canada, except Quebec)")).toEqual(
      remotePlace(["US", "CA"], ["US", "CA"]),
    );
    expect(placeInfo("Remote, but US only")).toEqual(remotePlace(["US"], ["US"]));
  });

  it("takes an excluded country out of a region's members", () => {
    expect(placeInfo("Remote - Americas except Brazil")).toEqual(
      remotePlace(
        americas.filter((code) => code !== "BR"),
        americas.filter((code) => code !== "BR"),
      ),
    );
    expect(placeInfo("Remote - Europe except UK").remoteCountries).toEqual(
      europe.filter((code) => code !== "GB"),
    );
    expect(placeInfo("Remote - Europe except Germany, France").remoteCountries).toEqual(
      europe.filter((code) => code !== "DE" && code !== "FR"),
    );
  });

  it("ends an exclusion at its closing bracket or at the end of its part", () => {
    expect(placeInfo("Remote (Worldwide except Russia) Germany")).toEqual(
      remotePlace(["DE"], ["DE"]),
    );
    expect(placeInfo("Worldwide except Russia; Berlin")).toEqual({
      countries: ["DE"],
      namedCountries: ["DE"],
      cities: ["berlin|DE"],
      remote: false,
      remoteCountries: null,
    });
    expect(placeInfo("Remote - Worldwide except Russia | Hybrid - Berlin")).toEqual(
      remotePlace("anywhere", ["DE"], ["berlin|DE"]),
    );
  });

  it("takes 'but' as an exclusion only right after anywhere, everywhere, worldwide or all", () => {
    expect(placeInfo("Remote - worldwide but Canada")).toEqual(remotePlace("anywhere"));
    expect(placeInfo("Remote - all but Canada")).toEqual(remotePlace("anywhere"));
    // Ruling final minors: "everywhere" is a worldwide word, so the role is open.
    expect(placeInfo("Remote - everywhere but Canada").remoteCountries).toEqual("anywhere");
    expect(placeInfo("Remote - everywhere but Canada").countries).toEqual([]);
    // Anywhere else, "but" is only a filler word.
    expect(placeInfo("Remote, but US only").remoteCountries).toEqual(["US"]);
  });

  it("excludes no country for a city, a state or a code that isn't a country's own", () => {
    expect(placeInfo("Remote - US except Texas").remoteCountries).toEqual(["US"]);
    expect(placeInfo("Remote - US excluding Austin, TX").remoteCountries).toEqual(["US"]);
  });

  it("stores every exclusion word folded, once", () => {
    for (const list of [EXCLUSION_WORDS, EXCLUSION_BUT_AFTER_WORDS, PLACE_SIDE_WORDS]) {
      for (const word of list) {
        expect(word).not.toBe("");
        expect(word).toBe(nameKey(word));
      }
      expect(new Set(list).size).toBe(list.length);
    }
  });
});

describe("exclusion words that are also places or other words", () => {
  it("doesn't read 'poza' or 'salvo' as an exclusion", () => {
    expect(placeInfo("Remote - Poza Rica, Mexico")).toEqual(remotePlace(["MX"], ["MX"]));
    expect(placeInfo("Poza Rica, MX (Remote)")).toEqual(remotePlace(["MX"], ["MX"]));
    expect(placeInfo("Poza Rica, Veracruz").countries).toEqual(["MX"]);
    expect(placeInfo("Remote - Salvo, NC")).toEqual(remotePlace(["US"], ["US"]));
    expect(EXCLUSION_WORDS).not.toContain("poza");
    expect(EXCLUSION_WORDS).not.toContain("salvo");
  });

  it("opens an unbracketed exclusion only when a place follows it", () => {
    expect(placeInfo("Outside IR35 - Remote UK")).toEqual(remotePlace(["GB"], ["GB"]));
    expect(placeInfo("Outside Sales Representative - Remote US")).toEqual(
      remotePlace(["US"], ["US"]),
    );
    expect(placeInfo("Remote UK - Outside IR35")).toEqual(remotePlace(["GB"], ["GB"]));
    // Nothing else is left that says where, so the role is not open.
    expect(placeInfo("Outside Sales - Remote")).toEqual(remotePlace([]));
  });

  it("still opens it when a country, region, code or worldwide word follows, past filler", () => {
    expect(placeInfo("Remote - outside of the US")).toEqual(remotePlace("anywhere"));
    expect(placeInfo("Remote not in the EU")).toEqual(remotePlace("anywhere"));
    expect(placeInfo("Remote - except FR")).toEqual(remotePlace("anywhere"));
    expect(placeInfo("Remote - except Berlin")).toMatchObject({ remote: true });
    expect(placeInfo("Remote - 日本以外")).toMatchObject({ remote: true });
  });
});

describe("an unbracketed exclusion's clause", () => {
  it.each<readonly [string]>([
    ["Remote - Worldwide, excluding sanctioned countries (Cuba, Iran, North Korea, Syria)"],
    ["Remote - anywhere except the following countries: Russia, Belarus"],
    ["Remote - Worldwide, excluding applicants from Russia"],
    ["Remote - Worldwide, except candidates in Russia and Belarus"],
    ["Remote - Global, excluding OFAC-sanctioned countries such as Cuba and Iran"],
    ["Remote - Anywhere except embargoed countries (Cuba, Iran, Syria)"],
    ["Remote (Worldwide) - except sanctioned countries: Cuba, Iran"],
    ["Remote - excluding sanctioned regions (Cuba, Iran)"],
  ])("takes the places named anywhere after it out of the limit: %j", (text) => {
    expect(placeInfo(text)).toEqual(remotePlace("anywhere"));
  });

  it("opens before a name that starts with a filler word, and before a script run", () => {
    expect(placeInfo("Remote - Worldwide except Los Angeles")).toEqual(remotePlace("anywhere"));
    expect(placeInfo("Remote - except El Salvador")).toEqual(remotePlace("anywhere"));
    expect(placeInfo("Remote - except 日本")).toEqual(remotePlace("anywhere"));
  });

  it("ends at the next remote word or phrase, so the rest of the part is kept", () => {
    expect(placeInfo("Outside IT - Remote UK")).toEqual(remotePlace(["GB"], ["GB"]));
    expect(placeInfo("Worldwide except Russia, Remote - US")).toEqual(remotePlace(["US"], ["US"]));
    expect(placeInfo("Remote - Worldwide except Russia - Remote US")).toEqual(
      remotePlace(["US"], ["US"]),
    );
  });

  it("is not ended by 'from', but is by 'work from home'", () => {
    expect(placeInfo("Remote - Worldwide, excluding applicants from Russia")).toEqual(
      remotePlace("anywhere"),
    );
    expect(placeInfo("Remote - Worldwide, excluding work from home Russia")).toEqual(
      remotePlace(["RU"], ["RU"]),
    );
  });

  it("stays ordinary words when no place starts in its clause", () => {
    expect(placeInfo("Outside IR35 - Remote UK")).toEqual(remotePlace(["GB"], ["GB"]));
    expect(placeInfo("Outside Sales Representative - Remote US")).toEqual(
      remotePlace(["US"], ["US"]),
    );
    expect(placeInfo("Outside Sales - Remote")).toEqual(remotePlace([]));
    expect(placeInfo("Remote UK - Outside IR35")).toEqual(remotePlace(["GB"], ["GB"]));
    // Nothing is named after it, so the role is not read as open either.
    expect(placeInfo("Remote - Worldwide, excluding sanctioned countries")).toEqual(
      remotePlace([]),
    );
  });
});

describe("a capital code listed with a country named in words (Ruling final I2)", () => {
  it.each<CountriesRow>([
    ["US and Canada Offices", ["US", "CA"]],
    ["Offices in the US and Canada", ["US", "CA"]],
    ["USA and Canada Offices", ["US", "CA"]],
    ["UK and Ireland Offices", ["GB", "IE"]],
    ["Remote - hiring in US, Canada", ["US", "CA"]],
    ["Remote - hiring in Canada, US", ["CA", "US"]],
    ["US Remote", ["US"]],
  ])("reads the code as a country, whatever else is in its segment: %j", (text, countries) => {
    expect(placeInfo(text).countries).toEqual(countries);
  });

  it.each<CountriesRow>([
    [
      "This is a remote position that can be done from anywhere in the US or Canada, working PST or CST hours.",
      ["US", "CA"],
    ],
    ["Remote - candidates must be located in the US or Canada", ["US", "CA"]],
    ["REMOTE IN THE US OR THE UK", ["US", "GB"]],
    ["Remote - hiring in US, Canada", ["US", "CA"]],
    ["Remote - must reside in the US", ["US"]],
  ])("limits the remote role to both countries: %j", (text, countries) => {
    expect(placeInfo(text).remoteCountries).toEqual(countries);
  });

  it("needs a sibling named in words, so two codes in prose stay unread", () => {
    expect(placeInfo("IT or HR department")).toEqual(EMPTY);
  });

  it("reads a code after 'the' only when English writes that code with 'the'", () => {
    expect(placeInfo("the US and Canada Offices").countries).toEqual(["US", "CA"]);
    expect(placeInfo("Offices in the UK").countries).toEqual(["GB"]);
    expect(placeInfo("Based in the UAE").countries).toEqual(["AE"]);
    expect(placeInfo("Join the IT team - Remote")).toEqual(remotePlace([]));
    expect(placeInfo("the HR team")).toEqual(EMPTY);
    expect(placeInfo("the PR agency")).toEqual(EMPTY);
    expect(placeInfo("the QA lead")).toEqual(EMPTY);
  });
});

describe("a run of capital codes reads as one list (Ruling final I3)", () => {
  it.each<CountriesRow>([
    // Every code is a US state code and one isn't a country's: the run is the US.
    ["Remote - IN, IL, OH", ["US"]],
    ["Remote: CO, UT, AZ", ["US"]],
    ["Remote (AL, GA, FL)", ["US"]],
    ["Remote - TX, CA", ["US"]],
    ["Remote - DC, VA, MD", ["US"]],
    // Every code is both a country's and a US state's: unknown, so it never blocks.
    ["Remote - GA/PA", []],
    ["Remote - IN, IL", []],
    // "XX, K" with XX one of K's subdivision codes, after a comma: K alone, as in an address.
    ["Remote, CA, US", ["US"]],
    ["Lebanon, PA, US", ["US"]],
    ["PE, CA", ["CA"]],
    // "K, XX": K alone when XX is no country's own code; both when it is one, erring open.
    ["US, TX", ["US"]],
    ["US, LA", ["US", "LA"]],
    ["USA, LA", ["US", "LA"]],
    ["USA, CA", ["US", "CA"]],
    ["IN, BR", ["IN", "BR"]],
    ["CA, NL", ["CA", "NL"]],
    ["AU, SA", ["AU", "SA"]],
    // No code is a US state's: every code is a country, a time-zone look-alike too.
    ["Remote - ES, PT", ["ES", "PT"]],
    ["DE, NL", ["DE", "NL"]],
    // Joined by "/" or "&", or listed with a country named in words, it is still a list.
    ["US / CA", ["US", "CA"]],
    ["US & CA", ["US", "CA"]],
    ["US, CA and Mexico", ["US", "CA", "MX"]],
    // Time zones on their own stay time zones.
    ["PT, ET", []],
  ])("%j", (text, countries) => {
    expect(placeInfo(text).countries).toEqual(countries);
  });

  it("keeps a city beside the codes", () => {
    expect(placeInfo("United States - Remote (LA, SF and Seattle)")).toEqual(
      remotePlace(["US"], ["US"], ["san francisco|US", "seattle|US"]),
    );
    expect(placeInfo("Remote, CA, US")).toEqual(remotePlace(["US"], ["US"]));
    expect(placeInfo("Remote - ES, PT")).toEqual(remotePlace(["ES", "PT"], ["ES", "PT"]));
    expect(placeInfo("Remote - GA/PA")).toEqual(remotePlace([]));
  });
});

describe("an exclusion's clause and remote words (Ruling final I5)", () => {
  it.each<readonly [string]>([
    ["Remote - Worldwide except for remote work from Russia or Belarus"],
    ["Remote - Worldwide excluding remote hires in Russia and Belarus"],
    ["Remote - Worldwide except remote workers in sanctioned countries such as Cuba and Iran"],
    ["Remote - Worldwide except remote employees in Russia"],
  ])("isn't ended by a remote word that only filler words part from it: %j", (text) => {
    expect(placeInfo(text)).toEqual(remotePlace("anywhere"));
  });

  it("still ends at the part boundary", () => {
    expect(placeInfo("Worldwide except Russia; Remote - US")).toEqual(remotePlace(["US"], ["US"]));
  });
});

describe("US city codes (Ruling final I6)", () => {
  it.each<readonly [string, readonly string[], readonly string[]]>([
    ["SF, SEA, NYC, Remote", ["US"], ["san francisco|US", "seattle|US", "new york|US"]],
    [
      "NYC, SF, SEA, CHI, Remote",
      ["US"],
      ["new york|US", "san francisco|US", "seattle|US", "chicago|US"],
    ],
    ["New York, NYC", ["US"], ["new york|US"]],
    ["Remote - NYC", ["US"], ["new york|US"]],
    ["Remote (SF)", ["US"], ["san francisco|US"]],
    ["SEA, Austin", ["US"], ["seattle|US", "austin|US"]],
  ])("reads %j as US cities", (text, countries, cities) => {
    expect(placeInfo(text).countries).toEqual(countries);
    expect(placeInfo(text).cities).toEqual(cities);
  });

  it("reads SEA as Southeast Asia when no other US city is in its part", () => {
    const southeastAsia = regionMembers("Southeast Asia") ?? [];
    expect(southeastAsia.length).toBeGreaterThan(0);
    expect(placeInfo("Remote - SEA")).toEqual(remotePlace(southeastAsia, southeastAsia));
  });
});

describe("AMER and NAMER (Ruling final minors, M6)", () => {
  it("reads them as regions in capitals only", () => {
    const americas = regionMembers("Americas") ?? [];
    expect(americas).toContain("BR");
    expect(placeInfo("Remote - AMER").remoteCountries).toEqual(americas);
    expect(placeInfo("Remote (NAMER)").remoteCountries).toEqual(NORTH_AMERICA);
    expect(placeInfo("Remote - amer").remoteCountries).toEqual([]);
  });
});

describe("everywhere (Ruling final minors)", () => {
  it("is a worldwide word", () => {
    expect(placeInfo("Remote - Everywhere")).toEqual(remotePlace("anywhere"));
    expect(placeInfo("Remote (Everywhere)")).toEqual(remotePlace("anywhere"));
  });
});

describe("locationWithCountry on a role open to anywhere (Ruling final minors, M2)", () => {
  it.each<readonly [string, string]>([
    ["Remote (Worldwide)", "US"],
    ["Remote, Worldwide", "GB"],
    ["Remote (outside the EU)", "DE"],
    ["Remote - everywhere but Canada", "US"],
    ["Remote - Worldwide except Russia", "US"],
  ])("leaves %j unchanged on a %j board", (location, code) => {
    expect(locationWithCountry(location, code)).toBe(location);
    expect(placeInfo(locationWithCountry(location, code)).remoteCountries).toBe("anywhere");
  });
});

describe("Part 2 Task 3: places.ts follow-ups from Part 1", () => {
  // NB-3: "XX, K" in brackets, where XX is also a country's own code and no city or state comes
  // before it, reads both, erring open.
  it.each<CountriesRow>([
    ["Remote (IN, US)", ["IN", "US"]],
    ["(DE, US)", ["DE", "US"]],
    ["Remote (CA, US)", ["CA", "US"]],
    // A code that is no country's own, or a city or state before the pair, keeps K alone.
    ["Remote (TX, US)", ["US"]],
    ["Atlanta (GA, US)", ["US"]],
    ["Austin, TX, US", ["US"]],
    ["Remote, CA, US", ["US"]],
    ["CA, US", ["US"]],
  ])("NB-3: %j", (text, countries) => {
    expect(placeInfo(text).countries).toEqual(countries);
  });

  it("NB-3: a bracketed pair limits a remote role to both", () => {
    expect(placeInfo("Remote (IN, US)")).toEqual(remotePlace(["IN", "US"], ["IN", "US"]));
  });

  // Hong Kong and Macau have their own codes: written with China, the place's own code wins.
  it.each<CountriesRow>([
    ["Hong Kong, China", ["HK"]],
    ["Macau, China", ["MO"]],
    ["Macao, China", ["MO"]],
    ["Hong Kong (China)", ["HK"]],
    ["Macau - China", ["MO"]],
    // Fix round 1, Important 1: only the place-first order is an address ("China, Hong Kong" is two places).
    ["China, Hong Kong", ["CN", "HK"]],
    ["Hong Kong, CN", ["HK"]],
    ["HK, China", ["HK"]],
    ["香港, 中国", ["HK"]],
    ["Kowloon, Hong Kong", ["HK"]],
    // Listed with China, both are places.
    ["Hong Kong and China", ["HK", "CN"]],
    ["Hong Kong or Shenzhen, China", ["HK", "CN"]],
    ["Shanghai, China", ["CN"]],
  ])("HK/MO: %j", (text, countries) => {
    expect(placeInfo(text).countries).toEqual(countries);
  });

  it("Bharat is India", () => {
    expect(placeInfo("Bharat").countries).toEqual(["IN"]);
    expect(placeInfo("Remote - Bharat")).toEqual(remotePlace(["IN"], ["IN"]));
  });

  // NB-5: a country listed with a run of codes that are all both a country's and a US state's
  // ("GA, AL") is a place the job may be, never one it is pinned to.
  it.each<readonly [string, readonly string[]]>([
    ["Remote in GA, AL, or Canada", ["CA"]],
    ["GA, AL, or Canada", ["CA"]],
    ["GA/PA or Canada", ["CA"]],
  ])("NB-5: %j names %j, but none outright", (text, countries) => {
    const info = placeInfo(text);
    expect(info.countries).toEqual(countries);
    expect(info.namedCountries).toEqual([]);
  });

  it("NB-5: the remote limit still holds the country", () => {
    expect(placeInfo("Remote in GA, AL, or Canada").remoteCountries).toEqual(["CA"]);
  });

  it("NB-5: a run with a code that is no country's still names its countries", () => {
    const info = placeInfo("Remote in GA, TX, or Canada");
    expect(info.countries).toEqual(["US", "CA"]);
    expect(info.namedCountries).toEqual(["US", "CA"]);
  });
});

describe("locationWithCountry beside a place with its own code (Part 2 Task 3)", () => {
  it("leaves a place written with the board's country as it is", () => {
    expect(locationWithCountry("Hong Kong, China", "CN")).toBe("Hong Kong, China");
    expect(locationWithCountry("Macau", "CN")).toBe("Macau");
    expect(locationWithCountry("Hong Kong", "HK")).toBe("Hong Kong");
    expect(locationWithCountry("Shanghai", "CN")).toBe("Shanghai");
    expect(locationWithCountry("Hong Kong", "CN")).toBe("Hong Kong");
    expect(locationWithCountry("Shanghai", "HK")).toBe("Shanghai, Hong Kong SAR China");
  });
});

describe("Part 2 Task 3 fix round 1: places.ts", () => {
  // Important 1: the place with its own code wins only when it comes first.
  it.each<CountriesRow>([
    ["Shanghai, China, Hong Kong", ["CN", "HK"]],
    ["Beijing, China, Hong Kong", ["CN", "HK"]],
    ["Shenzhen, China, Hong Kong", ["CN", "HK"]],
    ["Guangzhou, China, Hong Kong SAR", ["CN", "HK"]],
    ["Beijing, China, Macau", ["CN", "MO"]],
    ["Shanghai, China - Hong Kong", ["CN", "HK"]],
    ["Hong Kong, China", ["HK"]],
    ["Macau, China", ["MO"]],
  ])("Important 1: %j", (text, countries) => {
    expect(placeInfo(text).countries).toEqual(countries);
  });

  // Important 2: a code that overrules the city or state before it is a guess. Its countries stay
  // where they were, but it names none outright.
  it.each<readonly [string, readonly string[]]>([
    ["Milano (MI)", ["US"]],
    ["20121 Milano MI", ["US"]],
    ["Bologna (BO)", ["BO"]],
    ["Genova (GE)", ["GE"]],
    ["Geneva, GE", ["GE"]],
    ["Basel, BS", ["BS"]],
    ["Johannesburg, GP", ["GP"]],
    ["Beijing, BJ", ["BJ"]],
    ["Kuala Lumpur, KL", ["IN"]],
    ["Bogota, DC", ["US"]],
    ["Barcelona, CT", ["US"]],
    ["Paris, TX", ["US"]],
    ["Dublin OH", ["US"]],
    // A bracketed code after a place the reader doesn't know is a guess too.
    ["Cagliari (CA)", ["US"]],
    ["Brescia (BS)", ["BS"]],
    // A state followed by its country's code that is also a US state code: "Ontario, CA" may be
    // Ontario, California (fix round 2, N3: so it reads the US too).
    ["Ontario, CA", ["CA", "US"]],
    ["Ontario, CA 91761", ["CA", "US"]],
  ])("Important 2: %j keeps %j but names nothing outright", (text, countries) => {
    const info = placeInfo(text);
    expect(info.countries).toEqual(countries);
    expect(info.namedCountries).toEqual([]);
  });

  it.each<readonly [string, readonly string[]]>([
    ["Austin, TX", ["US"]],
    ["Cambridge, MA", ["US"]],
    ["Bangalore, IN", ["IN"]],
    ["Toronto, CA", ["CA"]],
    ["Toronto, Ontario, CA", ["CA"]],
    ["Ontario, CA, US", ["US"]],
    ["Plano, TX", ["US"]],
    ["Indiana, IN", ["US"]],
    ["Berlin IT", ["DE"]],
    ["Paris, TX | Berlin", ["DE"]],
  ])("Important 2: %j still names %j", (text, named) => {
    expect(placeInfo(text).namedCountries).toEqual(named);
  });

  it("Important 2: an excluded guess still excludes no country", () => {
    expect(placeInfo("Remote - Worldwide except Paris, TX").remoteCountries).toBe("anywhere");
  });

  // Minor 5: a place named only beside unsure codes still names its country for the board.
  it.each<readonly [string, string]>([
    ["GA, AL, United States", "US"],
    ["Remote in GA, AL, or Canada", "CA"],
    ["Paris, TX", "US"],
    ["Ontario, CA", "CA"],
  ])("Minor 5: leaves %j unchanged on a %j board", (location, code) => {
    expect(locationWithCountry(location, code)).toBe(location);
  });
});

describe("Part 2 Task 3 fix round 2: places.ts", () => {
  // N3: a state written with its country's code that is also a US state code, where a US town of
  // that name is in that state, keeps the US reading too, unpinned.
  it.each(["Ontario, CA", "Ontario, CA 91761", "Ontario (CA)", "Remote - Ontario, CA"])(
    "N3: %j reads Canada and the US, naming neither outright",
    (text) => {
      const info = placeInfo(text);
      expect(info.countries).toEqual(["CA", "US"]);
      expect(info.namedCountries).toEqual([]);
      expect(unpinnedCountries(info)).toEqual(["CA", "US"]);
    },
  );

  it.each<CountriesRow>([
    ["Toronto, Ontario, CA", ["CA"]],
    ["Ontario, CA, Canada", ["CA"]],
    ["Ontario, CA, USA", ["US"]],
    ["Karnataka, IN", ["IN"]],
    ["Maharashtra, IN", ["IN"]],
    ["British Columbia, CA", ["CA"]],
    ["Quebec, CA", ["CA"]],
    ["Hesse, DE", ["DE"]],
    ["Paris, TX", ["US"]],
    ["Milano (MI)", ["US"]],
  ])("N3: %j still reads only %j", (text, countries) => {
    expect(placeInfo(text).countries).toEqual(countries);
  });
});

describe("work words that start with a place's code", () => {
  it.each(["ON-SITE", "ON-SITE, Berlin", "IN-OFFICE, Berlin", "Berlin (ON-SITE)"])(
    "reads no Canada or India in %s",
    (text) => {
      const { countries } = placeInfo(text);
      expect(countries).toEqual(text.includes("Berlin") ? ["DE"] : []);
    },
  );

  it("still reads the code itself", () => {
    expect(placeInfo("Ottawa, ON - ON-SITE").countries).toEqual(["CA"]);
    expect(placeInfo("Remote - ON-SITE").remoteCountries).toBe("anywhere");
  });
});
