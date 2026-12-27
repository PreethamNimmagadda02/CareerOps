#!/usr/bin/env tsx
/**
 * Makes the cities the profile page's location boxes suggest (`web/lib/options/places-data.json`)
 * and the time zones of its time zone box (`zones-data.json`) from GeoNames
 * (https://www.geonames.org, CC BY 4.0). Only needed to refresh the lists:
 *
 *   curl -O https://download.geonames.org/export/dump/cities15000.zip && unzip cities15000.zip
 *   curl -O https://download.geonames.org/export/dump/admin1CodesASCII.txt
 *   npx tsx scripts/build-place-options.ts <folder with both files>
 *
 * Every city with 15,000 people or more, and every smaller seat of a region or country. The first
 * file holds the regions' names, and a line for each city, largest first: name, country, the region's
 * place in the list, population in thousands, a US city's state code, and other names for it. The
 * second has a line for each zone, the most people first: its name, countries and biggest cities.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { COUNTRY_CODES } from "../src/lib/geo/countries.js";
import { nameKey } from "../src/lib/geo/fold.js";

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "../web/lib/options");
const SOURCE = "GeoNames, https://www.geonames.org, CC BY 4.0";
/** How many of its biggest cities a time zone is found by. */
const CITIES_PER_ZONE = 30;
/** Parts of a city, and places people left: nobody looks for a job there by that name. */
const NOT_A_CITY = new Set(["PPLX", "PPLQ", "PPLH", "PPLW", "PPLCH"]);

/** Where these marks are how a name is spelled ("Ogre", "Şişli"); elsewhere they transliterate one. */
const MARKS = /[āēīōūḩḑţḍṭṇş]/i;
const SPELLED_WITH_MARKS = new Set(["LV", "LT", "NZ", "TR", "RO", "AZ"]);
/** The most other names a city gets: more for one of half a million people or more. */
const MAX_ALSO = { big: 10, small: 6 };

/** Names someone might type for the city ("Tumakuru" for Tumkur), in plain letters. */
function otherNames(name: string, listed: string, population: number): string[] {
  const own = nameKey(name);
  const kept = new Map<string, string>();
  for (const other of listed.split(",")) {
    const key = nameKey(other);
    // Codes ("BLR"), marked-up transliterations and longer forms of a name kept already add nothing.
    if (!/^[A-Z][a-z]+(?:[ -][A-Za-z][a-z]+){0,2}$/.test(other) || other.length < 4) continue;
    if (key.startsWith(own) || [...kept.keys()].some((before) => key.startsWith(before))) continue;
    kept.set(key, other);
  }
  return [...kept.values()].slice(0, population >= 500_000 ? MAX_ALSO.big : MAX_ALSO.small);
}

const folder = process.argv[2];
if (!folder) {
  console.error("Usage: npx tsx scripts/build-place-options.ts <folder with the GeoNames files>");
  process.exit(1);
}
const lines = (file: string) =>
  readFileSync(path.join(folder, file), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t"));

const regionNames = new Map(
  lines("admin1CodesASCII.txt").map(([code = "", name = ""]) => [code, name]),
);
const regions: string[] = [""];
const regionIndex = new Map([["", 0]]);

const seen = new Set<string>();
const cities = lines("cities15000.txt")
  .map((columns) => ({
    name:
      (MARKS.test(columns[1] ?? "") && !SPELLED_WITH_MARKS.has(columns[8] ?? "")
        ? columns[2]
        : columns[1]) ?? "",
    also: columns[3] ?? "",
    kind: columns[7] ?? "",
    country: columns[8] ?? "",
    region: columns[10] ?? "",
    population: Number(columns[14]) || 0,
  }))
  .filter((city) => !NOT_A_CITY.has(city.kind) && COUNTRY_CODES.includes(city.country))
  .sort((a, b) => b.population - a.population)
  .flatMap((city) => {
    const region = regionNames.get(`${city.country}.${city.region}`) ?? "";
    const id = `${city.name}|${city.country}|${region}`;
    if (seen.has(id) || /[\t\n|]/.test(city.name)) return [];
    seen.add(id);
    if (!regionIndex.has(region)) {
      regionIndex.set(region, regions.length);
      regions.push(region);
    }
    const size = Math.max(1, Math.round(city.population / 1000));
    const state = city.country === "US" ? city.region : "";
    const also = otherNames(city.name, city.also, city.population).join(",");
    return [
      [city.name, city.country, regionIndex.get(region), size, state, also]
        .join("|")
        .replace(/\|+$/, ""),
    ];
  });

writeFileSync(
  path.join(OUT, "places-data.json"),
  `${JSON.stringify({ source: SOURCE, regions, cities: cities.join("\n") })}\n`,
);

const zones = new Map<string, { people: number; countries: Set<string>; cities: Set<string> }>();
const bySize = lines("cities15000.txt").sort((a, b) => Number(b[14]) - Number(a[14]));
for (const columns of bySize) {
  const [name = "", country = "", people = "", zone = ""] = [2, 8, 14, 17].map((i) => columns[i]);
  if (!zone || !COUNTRY_CODES.includes(country)) continue;
  const known = zones.get(zone) ?? { people: 0, countries: new Set(), cities: new Set() };
  known.people += Number(people);
  known.countries.add(country);
  if (known.cities.size < CITIES_PER_ZONE) known.cities.add(name);
  zones.set(zone, known);
}
const zoneLines = [...zones]
  .sort(([, a], [, b]) => b.people - a.people)
  .map(([zone, { countries, cities }]) => [zone, [...countries], [...cities]].join("|"));
writeFileSync(
  path.join(OUT, "zones-data.json"),
  `${JSON.stringify({ source: SOURCE, zones: zoneLines.join("\n") })}\n`,
);
console.log(`${cities.length} cities, ${regions.length - 1} regions, ${zones.size} time zones`);
