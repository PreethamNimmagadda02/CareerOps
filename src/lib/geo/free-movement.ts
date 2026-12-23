/**
 * Groups of countries whose citizens may live and work in each other's countries without a visa.
 * Pure and synchronous: web client components import this file. Only literal data exists at import.
 */
import { COUNTRY_CODES } from "./countries.js";

export interface FreeMovementArea {
  name: string;
  /** ISO alpha-2 codes, A–Z. */
  members: readonly string[];
}

/**
 * The EEA + Switzerland (the 27 EU members, Iceland, Liechtenstein and Norway, plus Switzerland),
 * the Common Travel Area (GB, IE) and Trans-Tasman (AU, NZ). Ireland is in two areas, so an Irish
 * citizen reaches the EEA, Switzerland and the UK.
 */
export const FREE_MOVEMENT_AREAS: readonly FreeMovementArea[] = Object.freeze([
  Object.freeze({
    name: "EEA and Switzerland",
    // prettier-ignore
    members: Object.freeze([
      "AT", "BE", "BG", "CH", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GR", "HR", "HU",
      "IE", "IS", "IT", "LI", "LT", "LU", "LV", "MT", "NL", "NO", "PL", "PT", "RO", "SE", "SI",
      "SK",
    ]),
  }),
  Object.freeze({ name: "Common Travel Area", members: Object.freeze(["GB", "IE"]) }),
  Object.freeze({ name: "Trans-Tasman", members: Object.freeze(["AU", "NZ"]) }),
]);

/** The code plus every country sharing an area with it, A–Z, a new array; [] for an unknown code. Case-insensitive. */
export function freeMovementCountries(code: string): string[] {
  const upper = code.toUpperCase();
  if (!COUNTRY_CODES.includes(upper)) return [];
  const countries = new Set([upper]);
  for (const area of FREE_MOVEMENT_AREAS) {
    if (!area.members.includes(upper)) continue;
    for (const member of area.members) countries.add(member);
  }
  return [...countries].sort();
}

/**
 * Territories with their own ISO code whose sovereign's citizens may work there: territory →
 * sovereign. Left out on purpose: Jersey, Guernsey and the Isle of Man (their own work rules),
 * American Samoa (its own entry rules), Aruba, Curaçao and Sint Maarten (their own rules), and the
 * French overseas collectivities.
 */
// prettier-ignore
export const TERRITORY_SOVEREIGN: Readonly<Record<string, string>> = Object.freeze({
  PR: "US", GU: "US", VI: "US", MP: "US",
  FO: "DK", GL: "DK",
  RE: "FR", GP: "FR", MQ: "FR", GF: "FR", YT: "FR", MF: "FR",
  AX: "FI",
});

/** The sovereign country of a territory with its own code, or null. Case-insensitive. */
export function sovereignOf(code: string): string | null {
  const upper = code.toUpperCase();
  return Object.hasOwn(TERRITORY_SOVEREIGN, upper) ? (TERRITORY_SOVEREIGN[upper] ?? null) : null;
}
