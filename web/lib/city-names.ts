/**
 * The other names of a job's cities ("Munich" for a job in München), added to each dashboard row
 * so the search box can find it by any of them. For the server: it reads the place tables, which
 * are far too big for the dashboard's own bundle. Pure.
 */
import { CITIES, citiesNamed, CITY_CODES, type City } from "../../src/lib/geo/cities";
import { foldText, nameKey } from "../../src/lib/geo/fold";
import { placeInfo } from "../../src/lib/geo/places";
import type { CityNames } from "./types";

/** Whether another city's whole name begins this one ("Kobe" in "København"). */
function beginsWithAnotherCity(name: string, city: City): boolean {
  const key = nameKey(name);
  for (let end = 1; end < key.length; end++) {
    const others = citiesNamed(key.slice(0, end));
    if (others.length > 0 && !others.includes(city)) return true;
  }
  return false;
}

interface NameToSend {
  name: string;
  folded: string;
  whole: boolean;
}

let namesByCity: Map<string, readonly NameToSend[]> | undefined;

/** Every name of every city, by the city's key; made once, on first use. */
function cityTable(): Map<string, readonly NameToSend[]> {
  if (namesByCity) return namesByCity;
  namesByCity = new Map();
  for (const city of CITIES) {
    const byKey = new Map<string, NameToSend>();
    const add = (name: string, whole: boolean) => {
      const key = nameKey(name);
      if (!byKey.has(key)) byKey.set(key, { name, folded: foldText(name), whole });
    };
    for (const name of city.names) add(name, beginsWithAnotherCity(name, city));
    for (const [code, key] of Object.entries(CITY_CODES)) if (key === city.key) add(code, true);
    namesByCity.set(city.key, [...byKey.values()]);
  }
  return namesByCity;
}

/**
 * What the search box should also find the job by; undefined when its location says it all.
 * Only for a city the location settles: "Newcastle" alone could be in England or in Australia, so
 * it isn't given either one's other names.
 */
export function otherCityNames(location: string | null): CityNames | undefined {
  if (!location) return undefined;
  const info = placeInfo(location);
  const said = foldText(location);
  const names: string[] = [];
  const whole: string[] = [];
  for (const key of info.cities) {
    if (!info.namedCountries.includes(key.slice(key.lastIndexOf("|") + 1))) continue;
    for (const other of cityTable().get(key) ?? []) {
      if (!said.includes(other.folded)) (other.whole ? whole : names).push(other.name);
    }
  }
  if (names.length === 0 && whole.length === 0) return undefined;
  return whole.length > 0 ? { names, whole } : { names };
}
