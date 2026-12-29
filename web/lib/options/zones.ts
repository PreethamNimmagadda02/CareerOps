/**
 * The time zones the profile page lists, found by their name, country or a big city in them
 * (`zones-data.json`, GeoNames, https://www.geonames.org, CC BY 4.0). For the server only.
 */
import { citiesNamed } from "../../../src/lib/geo/cities";
import { countryName } from "../../../src/lib/geo/countries";
import { fitOf, MAX_SHOWN, searchKey, type Keys, type Option } from "./match";
import data from "./zones-data.json";

interface Zone extends Keys {
  value: string;
  countries: string[];
}

/** What some browsers still call a zone, and short names people type. */
const OLD_NAMES: Readonly<Record<string, string>> = {
  "Asia/Kolkata": "Asia/Calcutta|IST",
  "Asia/Kathmandu": "Asia/Katmandu",
  "Asia/Yangon": "Asia/Rangoon",
  "Asia/Ho_Chi_Minh": "Asia/Saigon",
  "Europe/Kyiv": "Europe/Kiev",
};

let zones: readonly Zone[] | undefined;
function allZones(): readonly Zone[] {
  if (zones) return zones;
  const listed = data.zones.split("\n").map((line): Zone => {
    const [value = "", codes = "", cities = ""] = line.split("|");
    const countries = codes.split(",").map(countryName);
    const place = value.split("/").at(-1) ?? "";
    const old = OLD_NAMES[value]?.split("|") ?? [];
    // "Bangalore" finds the zone of Bengaluru.
    const known = cities
      .split(",")
      .flatMap((city) => [
        city,
        ...citiesNamed(city).flatMap((its) => (codes.includes(its.country) ? its.names : [])),
      ]);
    const also = [value, ...known, ...countries, ...old].map(searchKey);
    return { value, countries, name: searchKey(place), also, detail: "" };
  });
  const utc = { value: "UTC", countries: [], name: "utc", also: ["gmt"], detail: "" };
  return (zones = [...listed, utc]);
}

/** The zone's usual name and how far it is from GMT today: "India Standard Time, GMT+5:30". */
function detailOf(zone: string): string {
  const partOf = (timeZoneName: "longGeneric" | "shortOffset") =>
    new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName })
      .formatToParts(new Date())
      .find(({ type }) => type === "timeZoneName")?.value ?? "";
  const names = [partOf("longGeneric"), partOf("shortOffset")];
  return [...new Set(names)].filter((name) => name !== zone).join(", ");
}

/** The zones `text` finds, the most people first; those of `country`, the user's own, lead. */
export function findZones(text: string, country = ""): Option[] {
  const typed = searchKey(text);
  if (typed === "" && text.trim() !== "") return [];
  return allZones()
    .flatMap((zone) => {
      const fit = typed === "" ? 0 : fitOf(zone, typed);
      return fit === null
        ? []
        : [{ zone, place: fit * 2 + (zone.countries.includes(country) ? 0 : 1) }];
    })
    .sort((a, b) => a.place - b.place)
    .slice(0, MAX_SHOWN)
    .map(({ zone: { value } }) => ({ value, detail: detailOf(value) }));
}
