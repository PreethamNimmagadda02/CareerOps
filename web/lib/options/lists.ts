/**
 * The long lists behind the profile page's dropdowns, for the server only: together they are far
 * too big for a page. Each is the commonest entries of `common.ts` and `titles.ts`, then public
 * data (`scripts/build-profile-options.ts` says whose), read and indexed on its first search.
 */
import certificates from "./certificates-data.json";
import {
  COMMON_CERTIFICATES,
  COMMON_COMPANIES,
  COMMON_FIELDS,
  COMMON_SKILLS,
  DEGREES,
  ISSUERS,
  SKILL_CATEGORIES,
  WELL_KNOWN_EMPLOYERS,
} from "./common";
import companies from "./companies-data.json";
import fields from "./fields-data.json";
import { fitOf, MAX_SHOWN, searchKey, type Option } from "./match";
import schools from "./schools-data.json";
import skills from "./skills-data.json";
import titles from "./titles-data.json";
import { COMMON_TITLES } from "./titles";

/** An entry as written, "Python|Programming", and the same as it is searched. */
interface Entry {
  line: string;
  name: string;
  detail: string;
  also: string[];
  /** Whether most people know it, so it comes before the rest of the list. */
  common: boolean;
}

/** How many of the schools and companies are that well known; both lists start with these. */
const FAMOUS = 800;

const LISTS = {
  titles: () => index(COMMON_TITLES, titles.items),
  skills: () => index(COMMON_SKILLS, skills.items),
  fields: () => index(COMMON_FIELDS, fields.items),
  // Schools can share a name: only the same one in the same town is a repeat.
  schools: () => index([], schools.items, FAMOUS, (entry) => `${entry.name}|${entry.detail}`),
  companies: () => leading(index(COMMON_COMPANIES, companies.items, FAMOUS), WELL_KNOWN_EMPLOYERS),
  certificates: () => index(COMMON_CERTIFICATES, certificates.items),
  issuers: () => index(ISSUERS),
  degrees: () => index(DEGREES),
  "skill-groups": () => index(SKILL_CATEGORIES),
};
export type ListName = keyof typeof LISTS;
export const isListName = (name: string): name is ListName => Object.hasOwn(LISTS, name);

function index(
  common: readonly Option[],
  items = "",
  famous = 0,
  idOf: (entry: Entry) => string = (entry) => entry.name,
): Entry[] {
  const seen = new Set<string>();
  const written = common.map(({ value, detail = "", also }) =>
    [value, detail, ...(also ? [also] : [])].join("|"),
  );
  return [...written, ...items.split("\n")].flatMap((line, i) => {
    const [name = "", detail = "", ...also] = line.split("|").map(searchKey);
    const entry = { line, name, detail, also, common: i < written.length + famous };
    const id = idOf(entry);
    if (name === "" || seen.has(id)) return [];
    seen.add(id);
    // "Natural Language Processing" is NLP too, so a public list's own "NLP" repeats it.
    const [short = ""] = also;
    if (i < written.length && short.length < 6) seen.add(short);
    return [entry];
  });
}

/** `entries` with the ones `names` lists moved to the front, in that order. */
function leading(entries: Entry[], names: readonly string[]): Entry[] {
  const place = new Map(names.map((name, i) => [searchKey(name), i]));
  const first = entries
    .filter(({ name }) => place.has(name))
    .sort((a, b) => (place.get(a.name) ?? 0) - (place.get(b.name) ?? 0));
  return [...first, ...entries.filter(({ name }) => !place.has(name))];
}

const opened = new Map<ListName, readonly Entry[]>();
function open(name: ListName): readonly Entry[] {
  const before = opened.get(name);
  if (before) return before;
  const entries = LISTS[name]();
  opened.set(name, entries);
  return entries;
}

function toOption({ line, also }: Entry, typed: string): Option {
  const [value = "", detail = ""] = line.split("|");
  const starts = typed !== "" && also.some((name) => name.startsWith(typed));
  return { value, ...(detail ? { detail } : {}), ...(starts ? { starts } : {}) };
}

/**
 * Where an entry goes, lowest first, by how its name fits (`fitOf`). An exact name wins. Then a
 * common entry comes before the others even for the start of a word, so "back" finds "Backend
 * Engineer" before "Back Line Cook"; and one at home comes a little earlier.
 */
function order(fit: number, common: boolean, home: boolean): number {
  const place = fit < 2 ? fit : common && fit < 5 ? 2 + (fit - 2) / 10 : fit === 2 ? 2.4 : fit;
  return home ? place - 0.3 : place;
}

/**
 * What `text` finds in one list, best first and otherwise the likeliest first; `country` is the
 * user's own. A blank text gives the list's first entries.
 */
export function searchList(name: ListName, text: string, country = ""): Option[] {
  const typed = searchKey(text);
  if (typed === "" && text.trim() !== "") return [];
  const home = searchKey(country);
  const found = open(name).flatMap((entry) => {
    const fit = typed === "" ? 0 : fitOf(entry, typed);
    if (fit === null) return [];
    const isHome = home !== "" && ` ${entry.detail}`.endsWith(` ${home}`);
    return [{ entry, place: order(fit, entry.common, isHome) }];
  });
  return found
    .sort((a, b) => a.place - b.place)
    .slice(0, MAX_SHOWN)
    .map(({ entry }) => toOption(entry, typed));
}
