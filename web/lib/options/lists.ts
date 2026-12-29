/**
 * The long lists behind the profile page's dropdowns, for the server only: together they are far
 * too big for a page. Each is the commonest entries of `common.ts` and `titles.ts`, then public
 * data (`scripts/build-profile-options.ts` says whose), read and indexed on its first search.
 */
import { languageOptions } from "../../../src/lib/geo/languages";
import certificates from "./certificates-data.json";
import {
  COMMON_CERTIFICATES,
  COMMON_COMPANIES,
  COMMON_FIELDS,
  COMMON_SKILLS,
  DEGREES,
  ISSUERS,
  SKILL_CATEGORIES,
  SKILL_GROUPS,
  WELL_KNOWN_EMPLOYERS,
} from "./common";
import companies from "./companies-data.json";
import fields from "./fields-data.json";
import { fitOf, MAX_SHOWN, searchKey, type Option } from "./match";
import schools from "./schools-data.json";
import type { SkillGroupId } from "./skill-headings";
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

// ── Skills by the group they are for ─────────────────────────────────────────

/** The languages most people list, ahead of the A–Z of all of them. */
const MAIN_LANGUAGES =
  "English|Spanish|French|German|Hindi|Chinese|Arabic|Portuguese|Japanese|Korean|Italian|Russian|Dutch|Turkish|Urdu|Bengali|Tamil|Telugu|Marathi|Polish|Indonesian|Vietnamese".split(
    "|",
  );

/** What each kind of group lists first (`SKILL_GROUPS`), a list per row; made on its first use. */
const groupLists = new Map<SkillGroupId, readonly (readonly Entry[])[]>();
function listsOf(id: SkillGroupId): readonly (readonly Entry[])[] {
  const before = groupLists.get(id);
  if (before) return before;
  const lists =
    id === "certificates"
      ? [open("certificates")]
      : id === "spoken"
        ? [leading(index(languageOptions().map(({ name }) => ({ value: name }))), MAIN_LANGUAGES)]
        : SKILL_GROUPS[id].map(skillsNamed);
  groupLists.set(id, lists);
  return lists;
}

/** The skills a row of `SKILL_GROUPS` stands for, in its order. */
function skillsNamed(row: string): Entry[] {
  const all = open("skills");
  const found = row.split("; ").flatMap((part) => {
    const isKind = part.startsWith("@");
    const key = searchKey(part);
    return all.filter((entry) => (isKind ? entry.detail === key : entry.name === key));
  });
  return [...new Set(found)];
}

/** The most kinds that the skills already in a group can say it is for. */
const MAX_LIKE = 3;

/** The kinds `items` are of, the one with the most first: Grafana and Helm are cloud tools. */
function kindsLike(items: readonly string[]): readonly (readonly Entry[])[] {
  const counts = new Map<string, number>();
  for (const key of new Set(items.map(searchKey))) {
    const entry = open("skills").find(({ name, also }) => name === key || also.includes(key));
    if (entry?.detail) counts.set(entry.detail, (counts.get(entry.detail) ?? 0) + 1);
  }
  return [...counts]
    .sort(([, a], [, b]) => b - a)
    .slice(0, MAX_LIKE)
    .map(([kind]) => skillsNamed(`@${kind}`));
}

/** Every kind of skill, one of each in turn, for a new group whose heading says nothing. */
function everyKind(): Entry[] {
  const kinds = [...new Set(COMMON_SKILLS.map(({ detail = "" }) => detail))];
  const lists = kinds.map((kind) => skillsNamed(`@${kind}`));
  const longest = Math.max(...lists.map(({ length }) => length));
  return Array.from({ length: longest }, (_, i) => lists.flatMap((list) => list[i] ?? [])).flat();
}

/** `lists` as one: an equal share of each to fill a dropdown, and then what is left of them. */
function shared(lists: readonly (readonly Entry[])[]): Entry[] {
  const share = Math.ceil(MAX_SHOWN / Math.max(1, lists.length));
  return [
    ...lists.flatMap((entries) => entries.slice(0, share)),
    ...lists.flatMap((entries) => entries.slice(share)),
  ];
}

/**
 * What `text` finds for a group of skills of the kinds `group` (`skill-headings.ts`), those of its
 * own first: blank, in "Databases", it lists the databases, and "s" finds SQLite before Swift.
 * With no `group`, because the heading doesn't say, the kinds are those of `items`, the skills
 * already in it; with none of those either, a blank text lists one of every kind in turn.
 */
export function searchSkills(
  text: string,
  group: readonly SkillGroupId[],
  items: readonly string[] = [],
): Option[] {
  const typed = searchKey(text);
  if (typed === "" && text.trim() !== "") return [];
  const lists = group.length > 0 ? group.flatMap(listsOf) : kindsLike(items);
  const own = new Set(lists.length > 0 ? shared(lists) : everyKind());
  // "French" the language is in the public list of skills too: once is enough.
  const names = new Set([...own].map(({ name }) => name));
  const rest = open("skills").filter(({ name }) => !names.has(name));
  return best([...own, ...rest], typed, (fit, entry) =>
    order(fit, entry.common, false, lists.length > 0 && own.has(entry)),
  );
}

// ── Searching ────────────────────────────────────────────────────────────────

/**
 * Where an entry goes, lowest first, by how its name fits (`fitOf`). An exact name wins. Then a
 * common entry comes before the others even for the start of a word, so "back" finds "Backend
 * Engineer" before "Back Line Cook". One at home comes a little earlier, and so does one of the
 * `own` kind, a common one ahead of all the rest.
 */
function order(fit: number, common: boolean, home: boolean, own = false): number {
  if (own && fit >= 2 && fit < 6) return (common ? 1.5 : 2.35) + (fit - 2) / 100;
  const place = fit < 2 ? fit : common && fit < 5 ? 2 + (fit - 2) / 10 : fit === 2 ? 2.4 : fit;
  return home || own ? place - 0.3 : place;
}

/** The entries `typed` finds, lowest `placeOf` first and otherwise in their own order. */
function best(
  entries: readonly Entry[],
  typed: string,
  placeOf: (fit: number, entry: Entry) => number,
): Option[] {
  return entries
    .flatMap((entry) => {
      const fit = typed === "" ? 0 : fitOf(entry, typed);
      return fit === null ? [] : [{ entry, place: placeOf(fit, entry) }];
    })
    .sort((a, b) => a.place - b.place)
    .slice(0, MAX_SHOWN)
    .map(({ entry }) => toOption(entry, typed));
}

/**
 * What `text` finds in one list, best first and otherwise the likeliest first; `country` is the
 * user's own. A blank text gives the list's first entries.
 */
export function searchList(name: ListName, text: string, country = ""): Option[] {
  const typed = searchKey(text);
  if (typed === "" && text.trim() !== "") return [];
  const home = searchKey(country);
  return best(open(name), typed, (fit, entry) =>
    order(fit, entry.common, home !== "" && ` ${entry.detail}`.endsWith(` ${home}`)),
  );
}
