/**
 * Finds the copies of one job: an employer often posts the same job once per city, each with its
 * own link ("Software Engineer - Berlin", "Software Engineer - Paris"). The scan shows such copies
 * as one card that lists the places.
 *
 * Two postings are copies when the employer and the title are the same, once a place at the end of
 * the title is taken off, and their places differ. What isn't clearly a place stays part of the
 * title, so "Software Engineer, Mobile" and "Software Engineer, Payments" are two jobs. Two
 * postings with one title in one place are two openings, not copies.
 *
 * Pure: no database and no network.
 */
import { CITY_CODES, citiesNamed } from "./geo/cities.js";
import { countryFromName } from "./geo/countries.js";
import { type PlaceInfo, placeInfo } from "./geo/places.js";
import { regionMembers } from "./geo/regions.js";
import { subdivisionCountriesForCode, subdivisionsNamed } from "./geo/subdivisions.js";
import { normaliseGroupPart } from "./trust.js";

/** What the grouping reads of a posting or a tracked job. */
export interface CopyCandidate {
  company: string;
  title: string;
  location: string | null | undefined;
}

/** The job a posting is for, and where. */
export interface JobAndPlace {
  /** The same for every copy of the job. */
  job: string;
  /** Tells the copies apart: the same for two postings in one place. */
  place: string;
  /** The place as the posting writes it, for showing: "Berlin, Germany". */
  label: string;
}

/** Where a title can break before its place: " - ", " | ", ", " or " (". */
const BREAKS = /\s*[-–—|]\s+|\s+[-–—|]\s*|,\s*|\s*\(/gu;

/** Splits "Dallas, TX, USA" and "London / Paris" into their parts. */
const PARTS = /\s*[,;/|]\s*|\s+[-–—]\s+|\s+(?:or|and|&)\s+/u;

/** "TX", "NY", "UAE": two or three capitals, which stand for a word as often as for a place. */
const CAPITALS = /^\p{Lu}{2,3}$/u;

/** True for a state's code ("TX"), which counts only after a town. */
function isStateCode(part: string): boolean {
  return CAPITALS.test(part) && subdivisionCountriesForCode(part).length > 0;
}

/** True when the whole text is one place: a city, a state, a country or a region. */
function isPlaceName(part: string): boolean {
  if (CAPITALS.test(part)) {
    // Only the codes people write as names ("US", "UK", "SF"): "AI" is Anguilla's, "ARM" Armenia's.
    return Object.hasOwn(CITY_CODES, part) || countryFromName(part.toLowerCase()) !== null;
  }
  return (
    citiesNamed(part).length > 0 ||
    subdivisionsNamed(part).length > 0 ||
    countryFromName(part) !== null ||
    regionMembers(part) !== null
  );
}

/**
 * True when the text is a place and nothing else. A town the tables don't know counts when its
 * state and country follow ("Bakersfield, CA, USA"), or when the job's location names it too.
 */
function isPlaceOnly(text: string, location: string): boolean {
  const parts = text.split(PARTS).map((part) => part.trim());
  if (parts.length === 0 || parts.some((part) => part === "")) return false;
  const [town = "", ...rest] = parts;
  if (!rest.every((part) => isPlaceName(part) || isStateCode(part))) return false;
  if (isPlaceName(town)) return true;
  if (rest.length === 0 || !/^\p{Lu}/u.test(town)) return false;
  if (rest.length >= 2 && isStateCode(rest[0] as string)) return true;
  return ` ${normaliseGroupPart(location)} `.includes(` ${normaliseGroupPart(town)} `);
}

/** True when the location can be the title's place: it names none itself, or shares a city or a country. */
function agrees(title: PlaceInfo, location: PlaceInfo): boolean {
  if (location.namedCountries.length === 0 && location.cities.length === 0) return true;
  if (title.cities.length > 0 && location.cities.length > 0) {
    return title.cities.some((city) => location.cities.includes(city));
  }
  return title.countries.some((country) => location.countries.includes(country));
}

/** The title without the place at its end, and that place; the title as it is when it ends in none. */
function splitTitle(title: string, location: string): { name: string; place: string } {
  for (const found of title.matchAll(BREAKS)) {
    const name = title.slice(0, found.index).trim();
    let place = title.slice(found.index + found[0].length).trim();
    if (found[0].endsWith("(")) {
      if (!place.endsWith(")")) continue;
      place = place.slice(0, -1).trim();
    }
    if (name === "" || !isPlaceOnly(place, location)) continue;
    if (agrees(placeInfo(place), placeInfo(location))) return { name, place };
  }
  return { name: title, place: "" };
}

/** The job a posting is for and where, or null when it can't be told from others by its place. */
export function jobAndPlace(posting: CopyCandidate): JobAndPlace | null {
  const title = String(posting.title ?? "").trim();
  const location = String(posting.location ?? "").trim();
  const split = splitTitle(title, location);
  const name = normaliseGroupPart(split.name);
  const company = employerKey(posting.company);
  if (name === "" || company === "") return null;

  // The location names the place best; when it only says "Remote", the title's place does.
  const listed = placeInfo(location);
  const located = listed.namedCountries.length > 0 || listed.cities.length > 0;
  const label = located || split.place === "" ? location : split.place;
  const info = located ? listed : placeInfo(label);
  if (!located && split.place === "" && !listed.remote) return null;
  const place =
    info.cities.length > 0 ? [...info.cities].sort().join(" ") : normaliseGroupPart(label);
  return place === "" ? null : { job: `${company}|${name}`, place, label };
}

// ─── Telling descriptions apart ──────────────────────────────────────────────

/** The same for an employer however its name is written. */
export function employerKey(company: string): string {
  return normaliseGroupPart(String(company ?? ""));
}

/** This many different jobs of one employer never share a description word for word. */
const JOBS_SHARING_A_PAGE = 3;

/**
 * The texts, among these jobs' descriptions, that are no job's: the same words under several
 * different jobs of one employer are its careers page or a cookie notice, read because the job's
 * own page showed that instead. One job posted once per city is one job here.
 */
export function sharedTexts(jobs: Iterable<CopyCandidate & { text: string }>): Set<string> {
  const jobsWith = new Map<string, { text: string; names: Set<string> }>();
  for (const { text, ...job } of jobs) {
    const company = employerKey(job.company);
    const name = splitTitle(String(job.title ?? "").trim(), String(job.location ?? "").trim()).name;
    const key = `${company}|${text}`;
    const found = jobsWith.get(key) ?? { text, names: new Set<string>() };
    found.names.add(normaliseGroupPart(name));
    jobsWith.set(key, found);
  }
  return new Set(
    [...jobsWith.values()]
      .filter(({ names }) => names.size >= JOBS_SHARING_A_PAGE)
      .map(({ text }) => text),
  );
}

/**
 * How much of their wording two descriptions must share to be one job's. Copies differ in the
 * city, the pay range and local notices; two teams' jobs under one title share little beyond the
 * employer's own paragraphs.
 */
const SAME_JOB_OVERLAP = 0.5;

function wordsOf(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[\p{L}\p{M}\p{N}]{3,}/gu) ?? []);
}

/** Whether two descriptions read as one job's. One that isn't known never keeps copies apart. */
export function sameDescription(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return true;
  const one = wordsOf(a);
  const other = wordsOf(b);
  if (one.size === 0 || other.size === 0) return true;
  let shared = 0;
  for (const word of one) if (other.has(word)) shared += 1;
  return shared / (one.size + other.size - shared) >= SAME_JOB_OVERLAP;
}

// ─── Which cards the copies make ─────────────────────────────────────────────

/** Another place a tracked job is open in, with that posting's own link. Stored on the card. */
export interface OtherPlace {
  url: string;
  place: string;
}

/** The stored `otherPlaces` list, without anything that isn't a place with a web link. */
export function readOtherPlaces(value: unknown): OtherPlace[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    const { url, place } = (entry ?? {}) as Partial<Record<keyof OtherPlace, unknown>>;
    return typeof url === "string" && /^https?:\/\//i.test(url) && typeof place === "string"
      ? [{ url, place }]
      : [];
  });
}

export interface CopyPosting extends CopyCandidate {
  url: string;
}

/** A card the user already has. */
export interface TrackedJob extends CopyPosting {
  id: string;
  /** Still being weighed up: not applied to and not closed out. Only such a card takes new places. */
  considering: boolean;
  /** The user hasn't touched it, so it may be folded into another card or moved to another link. */
  removable: boolean;
  scored: boolean;
  /** Its own posting has closed. */
  gone: boolean;
  others: OtherPlace[];
}

export interface CardPlan<P extends CopyPosting> {
  /** New cards, each with the other places the job is open in. */
  create: { posting: P; others: OtherPlace[] }[];
  /** Cards whose list changed, or whose posting closed and whose link moves to a place still open. */
  update: {
    id: string;
    moveTo?: { url: string; title: string; location: string };
    others: OtherPlace[];
  }[];
  /** Cards folded into another one, which now lists them. */
  remove: string[];
}

interface Card<P> {
  row: TrackedJob | null;
  posting: P | null;
  moveTo?: { url: string; title: string; location: string };
  url: string;
  label: string;
  takes: boolean;
  /** The `JobAndPlace.place` of each posting on the card. */
  places: Set<string>;
  others: OtherPlace[];
}

/**
 * Decide the cards for one user's jobs: one per job, listing its other places.
 *
 * - `postings` are the matches the user doesn't track. One already listed on a card is left there.
 * - A card in the user's own city stands for the job before any other (`rank`, lowest first), then
 *   a scored one, then the oldest.
 * - The user's own work is never undone: a card they touched is never removed or moved, and one they
 *   applied to or closed out keeps the places it lists but takes no new ones, so a new city still
 *   shows up as a new match.
 * - Running it again on its own result changes nothing.
 */
export function planCards<P extends CopyPosting>(input: {
  /** Oldest first. */
  tracked: readonly TrackedJob[];
  postings: readonly P[];
  /** The open postings, by link: of every tracked and listed job, at least. */
  open: ReadonlyMap<string, CopyCandidate>;
  /** How well a place suits the user: lower is better. */
  rank: (place: string) => number;
  /** Whether two postings' descriptions read as one job's, by link. */
  sameText: (a: string, b: string) => boolean;
}): CardPlan<P> {
  const { open, rank, sameText } = input;
  const byPlace = (a: { label: string; url: string }, b: { label: string; url: string }): number =>
    rank(a.label) - rank(b.label) || a.label.localeCompare(b.label) || a.url.localeCompare(b.url);
  const placeOf = (url: string): string | undefined => {
    const posting = open.get(url);
    return posting && jobAndPlace(posting)?.place;
  };
  const sorted = (others: readonly OtherPlace[]): OtherPlace[] =>
    others
      .map(({ url, place }) => ({ url, label: place }))
      .sort(byPlace)
      .map(({ url, label }) => ({ url, place: label }));

  // Every link that is already on a card, as its own or in its list: each belongs to one card.
  const onCard = new Set(input.tracked.map((job) => job.url));
  const cards = new Map<string, Card<P>[]>();
  const plan: CardPlan<P> = { create: [], update: [], remove: [] };
  const add = (job: string, card: Card<P>): void => {
    cards.set(job, [...(cards.get(job) ?? []), card]);
  };

  // The place as its open posting writes it now, for a list written when it said less.
  const asPosted = ({ url, place }: OtherPlace): OtherPlace => {
    const posting = open.get(url);
    return { url, place: (posting && jobAndPlace(posting)?.label) ?? place };
  };

  // The cards as they stand, without the listed places that have closed or have their own card.
  for (const row of input.tracked) {
    let others = sorted(
      row.others.filter((o) => open.has(o.url) && !onCard.has(o.url)).map(asPosted),
    );
    let current: CopyPosting = row;
    let moveTo: Card<P>["moveTo"];
    if (row.gone && row.removable) {
      const [next, ...rest] = others;
      const posting = next && open.get(next.url);
      if (!next || !posting) continue; // nothing left of it: the prune removes it
      moveTo = { url: next.url, title: posting.title, location: posting.location ?? "" };
      current = { ...posting, url: next.url };
      others = rest;
    }
    onCard.add(current.url);
    for (const other of others) onCard.add(other.url);
    const where = jobAndPlace(current);
    const places = [where?.place, ...others.map((o) => placeOf(o.url))];
    add(where?.job ?? `row ${row.id}`, {
      row,
      posting: null,
      moveTo,
      url: current.url,
      label: where?.label ?? "",
      takes: row.considering && (moveTo !== undefined || !row.gone),
      places: new Set(places.filter((place) => place !== undefined)),
      others,
    });
  }

  // Fold the user's own cards for one job into the best of them.
  for (const [job, all] of cards) {
    const kept = all.filter((card) => !card.takes);
    const best = all
      .filter((card) => card.takes)
      .sort(
        (a, b) =>
          Number(a.row?.removable) - Number(b.row?.removable) ||
          rank(a.label) - rank(b.label) ||
          Number(b.row?.scored) - Number(a.row?.scored),
      );
    for (const card of best) {
      const own = jobAndPlace(card.moveTo ? { ...card.row!, ...card.moveTo } : card.row!);
      const held = !own || kept.some((other) => other.places.has(own.place));
      const target =
        held || !card.row?.removable
          ? undefined
          : kept.find((other) => other.takes && sameText(other.url, card.url));
      if (!target || !card.row) {
        kept.push(card);
        continue;
      }
      target.others = sorted([
        ...target.others,
        { url: card.url, place: card.label },
        ...card.others,
      ]);
      for (const place of card.places) target.places.add(place);
      plan.remove.push(card.row.id);
    }
    cards.set(job, kept);
  }

  // Then the new matches: onto a card that can take them, or a card of their own.
  const fresh = input.postings
    .filter((posting) => !onCard.has(posting.url))
    .map((posting) => ({ posting, url: posting.url, where: jobAndPlace(posting) }))
    .map((entry) => ({ ...entry, label: entry.where?.label ?? "" }))
    .sort(byPlace);
  for (const { posting, url, where, label } of fresh) {
    const siblings = where ? (cards.get(where.job) ?? []) : [];
    const held = !where || siblings.some((card) => card.places.has(where.place));
    const target = held ? undefined : siblings.find((c) => c.takes && sameText(c.url, url));
    if (target && where) {
      target.others = sorted([...target.others, { url, place: label }]);
      target.places.add(where.place);
    } else {
      const places = new Set(where ? [where.place] : []);
      add(where?.job ?? `posting ${url}`, {
        row: null,
        posting,
        url,
        label,
        takes: true,
        places,
        others: [],
      });
    }
  }

  for (const { row, posting, moveTo, others } of [...cards.values()].flat()) {
    if (posting) plan.create.push({ posting, others });
    else if (row && (moveTo || !sameList(others, row.others))) {
      plan.update.push({ id: row.id, ...(moveTo ? { moveTo } : {}), others });
    }
  }
  return plan;
}

function sameList(a: readonly OtherPlace[], b: readonly OtherPlace[]): boolean {
  return a.length === b.length && a.every((o, i) => o.url === b[i]?.url && o.place === b[i]?.place);
}
