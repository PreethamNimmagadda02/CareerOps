/**
 * First-level subdivisions (states, provinces, territories, nations) for the countries whose
 * job posts write "City, ST": names and the usual short codes.
 * Pure and synchronous: web client components import this file. Only literal data exists at
 * import; the lookup maps are built on first use.
 */
import { nameKey } from "./fold.js";

export interface Subdivision {
  country: string;
  /** Usual short codes, capitals, ISO 3166-2 suffix first ("CA", "NSW", "KA", "NW", "NRW"); [] when unsure. Never "UK". */
  codes: readonly string[];
  /** English name first, then local names ("Bavaria", "Bayern"). */
  names: readonly string[];
}

/** When several countries use a code, this one is listed first: "CA" after a city is California. */
const FIRST_COUNTRY_FOR_CODE = "US";

function inCountry(
  country: string,
  rows: ReadonlyArray<readonly [readonly string[], readonly string[]]>,
): Subdivision[] {
  return rows.map(([codes, names]) => ({ country, codes, names }));
}

export const SUBDIVISIONS: readonly Subdivision[] = [
  // United States: 50 states and the District of Columbia. USPS codes are the ISO suffixes.
  ...inCountry("US", [
    [["AL"], ["Alabama"]],
    [["AK"], ["Alaska"]],
    [["AZ"], ["Arizona"]],
    [["AR"], ["Arkansas"]],
    [["CA"], ["California"]],
    [["CO"], ["Colorado"]],
    [["CT"], ["Connecticut"]],
    [["DE"], ["Delaware"]],
    [["DC"], ["District of Columbia"]],
    [["FL"], ["Florida"]],
    [["GA"], ["Georgia"]],
    [["HI"], ["Hawaii", "Hawaiʻi"]],
    [["ID"], ["Idaho"]],
    [["IL"], ["Illinois"]],
    [["IN"], ["Indiana"]],
    [["IA"], ["Iowa"]],
    [["KS"], ["Kansas"]],
    [["KY"], ["Kentucky"]],
    [["LA"], ["Louisiana"]],
    [["ME"], ["Maine"]],
    [["MD"], ["Maryland"]],
    [["MA"], ["Massachusetts"]],
    [["MI"], ["Michigan"]],
    [["MN"], ["Minnesota"]],
    [["MS"], ["Mississippi"]],
    [["MO"], ["Missouri"]],
    [["MT"], ["Montana"]],
    [["NE"], ["Nebraska"]],
    [["NV"], ["Nevada"]],
    [["NH"], ["New Hampshire"]],
    [["NJ"], ["New Jersey"]],
    [["NM"], ["New Mexico"]],
    [["NY"], ["New York", "New York State"]],
    [["NC"], ["North Carolina"]],
    [["ND"], ["North Dakota"]],
    [["OH"], ["Ohio"]],
    [["OK"], ["Oklahoma"]],
    [["OR"], ["Oregon"]],
    [["PA"], ["Pennsylvania"]],
    [["RI"], ["Rhode Island"]],
    [["SC"], ["South Carolina"]],
    [["SD"], ["South Dakota"]],
    [["TN"], ["Tennessee"]],
    [["TX"], ["Texas"]],
    [["UT"], ["Utah"]],
    [["VT"], ["Vermont"]],
    [["VA"], ["Virginia"]],
    [["WA"], ["Washington", "Washington State"]],
    [["WV"], ["West Virginia"]],
    [["WI"], ["Wisconsin"]],
    [["WY"], ["Wyoming"]],
  ]),
  // Canada: 10 provinces and 3 territories. Postal codes are the ISO suffixes.
  ...inCountry("CA", [
    [["AB"], ["Alberta"]],
    [["BC"], ["British Columbia", "Colombie-Britannique"]],
    [["MB"], ["Manitoba"]],
    [["NB"], ["New Brunswick", "Nouveau-Brunswick"]],
    [["NL"], ["Newfoundland and Labrador", "Newfoundland", "Terre-Neuve-et-Labrador"]],
    [["NS"], ["Nova Scotia", "Nouvelle-Écosse"]],
    [["ON"], ["Ontario"]],
    [
      ["PE", "PEI"],
      ["Prince Edward Island", "Île-du-Prince-Édouard"],
    ],
    [["QC"], ["Quebec", "Québec"]],
    [["SK"], ["Saskatchewan"]],
    [
      ["NT", "NWT"],
      ["Northwest Territories", "Territoires du Nord-Ouest"],
    ],
    [["NU"], ["Nunavut"]],
    [["YT"], ["Yukon"]],
  ]),
  // Australia: 6 states and 2 mainland territories.
  ...inCountry("AU", [
    [["NSW"], ["New South Wales"]],
    [["VIC"], ["Victoria"]],
    [["QLD"], ["Queensland"]],
    [["SA"], ["South Australia"]],
    [["WA"], ["Western Australia"]],
    [["TAS"], ["Tasmania"]],
    [["NT"], ["Northern Territory"]],
    [["ACT"], ["Australian Capital Territory"]],
  ]),
  // India: 28 states and 8 union territories. "UK" (Uttarakhand) is left out: it means Britain.
  ...inCountry("IN", [
    [["AP"], ["Andhra Pradesh"]],
    [["AR"], ["Arunachal Pradesh"]],
    [["AS"], ["Assam"]],
    [["BR"], ["Bihar"]],
    [["CG"], ["Chhattisgarh"]],
    [["GA"], ["Goa"]],
    [["GJ"], ["Gujarat"]],
    [["HR"], ["Haryana"]],
    [["HP"], ["Himachal Pradesh"]],
    [["JH"], ["Jharkhand"]],
    [["KA"], ["Karnataka"]],
    [["KL"], ["Kerala"]],
    [["MP"], ["Madhya Pradesh"]],
    [["MH"], ["Maharashtra"]],
    [["MN"], ["Manipur"]],
    [["ML"], ["Meghalaya"]],
    [["MZ"], ["Mizoram"]],
    [["NL"], ["Nagaland"]],
    [["OD"], ["Odisha", "Orissa"]],
    [["PB"], ["Punjab"]],
    [["RJ"], ["Rajasthan"]],
    [["SK"], ["Sikkim"]],
    [["TN"], ["Tamil Nadu"]],
    [["TG", "TS"], ["Telangana"]],
    [["TR"], ["Tripura"]],
    [["UP"], ["Uttar Pradesh"]],
    [["UT"], ["Uttarakhand", "Uttaranchal"]],
    [["WB"], ["West Bengal"]],
    [["AN"], ["Andaman and Nicobar Islands"]],
    [["CH"], ["Chandigarh"]],
    [
      ["DH"],
      ["Dadra and Nagar Haveli and Daman and Diu", "Dadra and Nagar Haveli", "Daman and Diu"],
    ],
    [["DL"], ["Delhi", "National Capital Territory of Delhi"]],
    [["JK"], ["Jammu and Kashmir"]],
    [["LA"], ["Ladakh"]],
    [["LD"], ["Lakshadweep"]],
    [["PY"], ["Puducherry", "Pondicherry"]],
  ]),
  // Brazil: 26 states and the Federal District.
  ...inCountry("BR", [
    [["AC"], ["Acre"]],
    [["AL"], ["Alagoas"]],
    [["AP"], ["Amapá"]],
    [["AM"], ["Amazonas"]],
    [["BA"], ["Bahia"]],
    [["CE"], ["Ceará"]],
    [["DF"], ["Federal District", "Distrito Federal"]],
    [["ES"], ["Espírito Santo"]],
    [["GO"], ["Goiás"]],
    [["MA"], ["Maranhão"]],
    [["MT"], ["Mato Grosso"]],
    [["MS"], ["Mato Grosso do Sul"]],
    [["MG"], ["Minas Gerais"]],
    [["PA"], ["Pará"]],
    [["PB"], ["Paraíba"]],
    [["PR"], ["Paraná"]],
    [["PE"], ["Pernambuco"]],
    [["PI"], ["Piauí"]],
    [["RJ"], ["Rio de Janeiro", "State of Rio de Janeiro", "Estado do Rio de Janeiro"]],
    [["RN"], ["Rio Grande do Norte"]],
    [["RS"], ["Rio Grande do Sul"]],
    [["RO"], ["Rondônia"]],
    [["RR"], ["Roraima"]],
    [["SC"], ["Santa Catarina"]],
    [["SP"], ["São Paulo", "State of São Paulo", "Estado de São Paulo"]],
    [["SE"], ["Sergipe"]],
    [["TO"], ["Tocantins"]],
  ]),
  // Mexico: 31 states and Mexico City. "BC" is left to British Columbia.
  ...inCountry("MX", [
    [["AGU"], ["Aguascalientes"]],
    [["BCN"], ["Baja California"]],
    [["BCS"], ["Baja California Sur"]],
    [["CAM"], ["Campeche"]],
    [["CHP"], ["Chiapas"]],
    [["CHH"], ["Chihuahua"]],
    [
      ["CMX", "CDMX", "DF"],
      ["Mexico City", "Ciudad de México", "Distrito Federal", "Federal District"],
    ],
    [["COA"], ["Coahuila", "Coahuila de Zaragoza"]],
    [["COL"], ["Colima"]],
    [["DUR"], ["Durango"]],
    [["GUA", "GTO"], ["Guanajuato"]],
    [["GRO"], ["Guerrero"]],
    [["HID"], ["Hidalgo"]],
    [["JAL"], ["Jalisco"]],
    [["MEX"], ["State of Mexico", "Estado de México", "Edomex"]],
    [["MIC"], ["Michoacán", "Michoacán de Ocampo"]],
    [["MOR"], ["Morelos"]],
    [["NAY"], ["Nayarit"]],
    [["NLE", "NL"], ["Nuevo León"]],
    [["OAX"], ["Oaxaca"]],
    [["PUE"], ["Puebla"]],
    [["QUE", "QRO"], ["Querétaro"]],
    [["ROO"], ["Quintana Roo"]],
    [["SLP"], ["San Luis Potosí"]],
    [["SIN"], ["Sinaloa"]],
    [["SON"], ["Sonora"]],
    [["TAB"], ["Tabasco"]],
    [["TAM"], ["Tamaulipas"]],
    [["TLA"], ["Tlaxcala"]],
    [["VER"], ["Veracruz", "Veracruz de Ignacio de la Llave"]],
    [["YUC"], ["Yucatán"]],
    [["ZAC"], ["Zacatecas"]],
  ]),
  // Germany: 16 states.
  ...inCountry("DE", [
    [["BW"], ["Baden-Württemberg"]],
    [["BY"], ["Bavaria", "Bayern"]],
    [["BE"], ["Berlin"]],
    [["BB"], ["Brandenburg"]],
    [["HB"], ["Bremen"]],
    [["HH"], ["Hamburg"]],
    [["HE"], ["Hesse", "Hessen"]],
    [["MV"], ["Mecklenburg-Western Pomerania", "Mecklenburg-Vorpommern"]],
    [["NI"], ["Lower Saxony", "Niedersachsen"]],
    [
      ["NW", "NRW"],
      ["North Rhine-Westphalia", "Nordrhein-Westfalen"],
    ],
    [["RP"], ["Rhineland-Palatinate", "Rheinland-Pfalz"]],
    [["SL"], ["Saarland"]],
    [["SN"], ["Saxony", "Sachsen"]],
    [["ST"], ["Saxony-Anhalt", "Sachsen-Anhalt"]],
    [["SH"], ["Schleswig-Holstein"]],
    [["TH"], ["Thuringia", "Thüringen"]],
  ]),
  // Pakistan: 2 provinces, by name only. Sindh, so "Hyderabad, Sindh" is in Pakistan; Punjab is
  // also a state of India, so on its own it gives no country.
  ...inCountry("PK", [
    [[], ["Punjab"]],
    [[], ["Sindh"]],
  ]),
  // United Kingdom: the 4 nations.
  ...inCountry("GB", [
    [["ENG"], ["England"]],
    [["SCT"], ["Scotland"]],
    [["WLS"], ["Wales", "Cymru"]],
    [["NIR"], ["Northern Ireland"]],
  ]),
];

/**
 * First-level subdivisions of countries outside the table above that share a name with one in
 * it. Names only, no codes: they exist so that such a name on its own gives no single country.
 */
export const SHARED_SUBDIVISION_NAMES: readonly Subdivision[] = [
  // Amazonas is a state of Brazil and of Venezuela, and a department of Colombia and of Peru.
  { country: "CO", codes: [], names: ["Amazonas"] },
  { country: "PE", codes: [], names: ["Amazonas"] },
  { country: "VE", codes: [], names: ["Amazonas"] },
];

/**
 * US towns named after another country's state or province, by the state's name (as `nameKey`
 * writes it) and the codes of the US states they are in. "Ontario, CA" is the province, or
 * Ontario, California, so it reads both.
 */
export const US_TOWNS_NAMED_AFTER_STATES: Readonly<Record<string, readonly string[]>> = {
  ontario: ["CA"],
};

/**
 * Subdivisions split off from another one, by `subdivisionId`: posts still write a city of the new
 * one with the old one's name ("Hyderabad, Andhra Pradesh", in Telangana since 2014).
 */
const SPLIT_FROM: Readonly<Record<string, string>> = { "IN-TG": "IN-AP" };

/** Subdivision names that alone may also mean a city the tables only know by a longer name. */
const ALSO_A_CITY: ReadonlySet<string> = new Set(["washington"]);

const CODE_TOKEN = /^[A-Z]{2,4}$/;

let codeIndex: ReadonlyMap<string, readonly string[]> | undefined;
let idIndex: ReadonlyMap<string, string> | undefined;
let idsByName: ReadonlyMap<string, readonly string[]> | undefined;
let nameIndex: ReadonlyMap<string, readonly string[]> | undefined;

/** Distinct countries, FIRST_COUNTRY_FOR_CODE first, then A–Z. */
function orderedCountries(countries: Iterable<string>): string[] {
  return [...new Set(countries)].sort((a, b) => {
    if (a === b) return 0;
    if (a === FIRST_COUNTRY_FOR_CODE) return -1;
    if (b === FIRST_COUNTRY_FOR_CODE) return 1;
    return a < b ? -1 : 1;
  });
}

function groupCountries(pairs: ReadonlyArray<readonly [string, string]>): Map<string, string[]> {
  const grouped = new Map<string, string[]>();
  for (const [key, country] of pairs) grouped.set(key, [...(grouped.get(key) ?? []), country]);
  return new Map([...grouped].map(([key, countries]) => [key, orderedCountries(countries)]));
}

/** The key a subdivision name is looked up under, with "&" read as "and". */
function subdivisionKey(text: string): string {
  return nameKey(text.replace(/&/g, " and "));
}

/** One subdivision, whatever name or code a text writes it with: "US-OR", "PK-Sindh". */
export function subdivisionId(record: Subdivision): string {
  return `${record.country}-${record.codes[0] ?? record.names[0] ?? ""}`;
}

/** The id of the subdivision `country` codes exactly `code` (case-sensitive), if any. */
export function subdivisionIdForCode(country: string, code: string): string | undefined {
  idIndex ??= new Map(
    SUBDIVISIONS.flatMap((record) =>
      record.codes.map((each): [string, string] => [
        `${record.country}-${each}`,
        subdivisionId(record),
      ]),
    ),
  );
  return idIndex.get(`${country}-${code}`);
}

/**
 * The ids of the subdivisions the whole text names, in every country that has one of the name:
 * "Texas" → ["US-TX"], "Punjab" → ["IN-PB", "PK-Punjab"]. None for "Washington", which may be the
 * capital; "Washington State" is the state.
 */
export function subdivisionsNamed(text: string): readonly string[] {
  if (idsByName === undefined) {
    const ids = new Map<string, string[]>();
    for (const record of SUBDIVISIONS) {
      for (const key of new Set(record.names.map(subdivisionKey))) {
        if (!ALSO_A_CITY.has(key)) ids.set(key, [...(ids.get(key) ?? []), subdivisionId(record)]);
      }
    }
    idsByName = ids;
  }
  return idsByName.get(subdivisionKey(text)) ?? [];
}

/** The ids a place in subdivision `id` may be written with: its own, and the one it was split from. */
export function subdivisionIdsWritten(id: string): string[] {
  const former = SPLIT_FROM[id];
  return former === undefined ? [id] : [id, former];
}

/** Countries with a subdivision coded exactly `code` (case-sensitive): US first, then A–Z. */
export function subdivisionCountriesForCode(code: string): string[] {
  codeIndex ??= groupCountries(
    SUBDIVISIONS.flatMap((record) =>
      record.codes.map((each): [string, string] => [each, record.country]),
    ),
  );
  return [...(codeIndex.get(code) ?? [])];
}

function countriesForName(text: string): readonly string[] {
  nameIndex ??= groupCountries(
    [...SUBDIVISIONS, ...SHARED_SUBDIVISION_NAMES].flatMap((record) =>
      record.names.map((name): [string, string] => [subdivisionKey(name), record.country]),
    ),
  );
  return nameIndex.get(subdivisionKey(text)) ?? [];
}

/**
 * The country of the one subdivision the whole text names, else null.
 * A single token of 2–4 ASCII capitals is a code: US when a US subdivision uses it, else the one
 * country that does; several others give null. A capitals token no subdivision uses as a code is
 * read as a name ("IOWA"). Anything else is a name: the one country, or null when the name
 * belongs to several ("Distrito Federal").
 */
export function subdivisionCountry(text: string): string | null {
  const trimmed = text.trim();
  if (CODE_TOKEN.test(trimmed)) {
    const countries = subdivisionCountriesForCode(trimmed);
    if (countries.includes(FIRST_COUNTRY_FOR_CODE)) return FIRST_COUNTRY_FOR_CODE;
    if (countries.length > 0) return onlyCountry(countries);
  }
  return onlyCountry(countriesForName(trimmed));
}

function onlyCountry(countries: readonly string[]): string | null {
  return countries.length === 1 ? (countries[0] ?? null) : null;
}
