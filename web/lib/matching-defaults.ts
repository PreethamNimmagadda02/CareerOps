/**
 * Shared, framework-agnostic helpers for turning simple, user-friendly input
 * (job titles, locations) into the full `MatchingPrefs` shape the scan
 * matchers expect (src/lib/matching.ts). Pure functions only — no Node/DOM
 * APIs — so this module is safe to import from both server code (API routes,
 * `web/lib/resume-extract.ts`) and client components (the profile page).
 *
 * Two entry points:
 *   - `buildMatchingPrefs()` — the manual-entry path. The "Job Matching"
 *     profile section only exposes a handful of fields (target titles,
 *     locations, remote toggle, an "avoid" list); this expands them into the
 *     full 9-field `MatchingPrefs` record.
 *   - `deriveMatchingDefaults()` — the résumé auto-fill path. Same
 *     expansion, sourced from the LLM-extracted profile fields instead of a
 *     manual form.
 *
 * Both are intentionally permissive: `strong_titles` and `excluded_locations`
 * are never populated automatically (empty = no extra restriction), and
 * `avoid` keywords are mirrored into both `exclude_titles` (drops the job
 * before it's even considered "relevant") and `seniority_exclusions` (belt &
 * suspenders — also keeps it out of the high-signal shortlist).
 *
 * The one place they are not permissive is `withoutSelfCollisions`: an `avoid`
 * keyword that also appears in one of the candidate's own target titles is
 * dropped, because `exclude_titles` vetoes a match outright and the overlap
 * would otherwise silence the roles the candidate is actually looking for.
 *
 * Seniority is deliberately kept out of the discipline matching: `splitTitle`
 * strips level markers ("senior", "staff", …) from the domain phrase, so a
 * target of "Staff Data Engineer" matches plain "Data Engineer" postings.
 * Filtering by level is `exclude_titles` / `seniority_exclusions`' job, not the
 * domain's.
 */

import { countryFromName } from "../../src/lib/geo/countries";
import { foldText, unicodeWordPattern } from "../../src/lib/geo/fold";
import {
  countryEntry,
  isBareCode,
  placeEntries,
  unknownTown,
} from "../../src/lib/geo/place-entries";
import { placeInfo } from "../../src/lib/geo/places";
import { subdivisionIdForCode } from "../../src/lib/geo/subdivisions";
import type { MatchingPrefs } from "../../src/lib/profile-store";

/** Common trailing "role noun" words used to split a title into domain + noun. */
const ROLE_NOUN_WORDS = new Set([
  "engineer",
  "engineering",
  "developer",
  "architect",
  "scientist",
  "analyst",
  "manager",
  "designer",
  "specialist",
  "consultant",
  "administrator",
  "technician",
  "strategist",
  "lead",
  "director",
]);

/**
 * Seniority markers that can prefix a title. These describe the *level*, not
 * the discipline, so they must not leak into the domain phrase: left in,
 * "Staff Machine Learning Engineer" yields the domain "staff machine learning",
 * whose word-boundary regex then fails to match a plain "Machine Learning
 * Engineer" posting — the funnel silently matches almost nothing.
 *
 * Only stripped from the words *before* the trailing role noun, so a title
 * where the marker is itself the noun (e.g. "Tech Lead") keeps working.
 */
const SENIORITY_WORDS = new Set([
  "junior",
  "jr",
  "entry",
  "entry-level",
  "associate",
  "mid",
  "mid-level",
  "senior",
  "sr",
  "staff",
  "principal",
  "distinguished",
  "fellow",
  "lead",
]);

/**
 * Split a free-form job title into a domain phrase + a role noun, e.g.
 * "Machine Learning Engineer" → { domain: "machine learning", noun: "engineer" }.
 * Seniority prefixes are dropped from the domain, so "Senior Backend Engineer"
 * and "Backend Engineer" both yield the domain "backend".
 * Returns `{}` when the title doesn't end in a recognized role noun (e.g.
 * "Founder", "CTO") — such titles still count via `include_titles`, which is
 * also how noun-first and compound titles in other languages ("Ingeniero de
 * Software", "Softwareentwickler") match, as one whole phrase. Letters in any
 * script are kept and accents stay in the stored prefs; matching folds them.
 */
function splitTitle(title: string): { domain?: string; noun?: string } {
  const words = title
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s-]/gu, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean);
  if (words.length === 0) return {};
  const last = words[words.length - 1];
  if (!ROLE_NOUN_WORDS.has(last)) return {};
  const domain = words
    .slice(0, -1)
    .filter((w) => !SENIORITY_WORDS.has(w))
    .join(" ")
    .trim();
  return { domain: domain || undefined, noun: last };
}

/**
 * The relocation places as entries to store. The clause splits "Austin, TX" at its comma, so a
 * two-letter code is read with the place before it.
 */
function relocationEntries(places: string[]): string[] {
  return places.flatMap((place, at) => {
    if (!isBareCode(place)) return [place];
    const before = places[at - 1];
    if (before === undefined || isBareCode(before)) return placeEntries(place);
    return placeEntries(`${before}, ${place}`).slice(1);
  });
}

/** The country an entry is the name of. A bare code is none's: "CA" may be California. */
function countryNamed(entry: string | undefined): string | null {
  return entry === undefined || isBareCode(entry) ? null : countryFromName(entry);
}

/**
 * True when the relocation places name the candidate's own country and no place in it: they'd
 * work anywhere there, so the home city must not narrow the search to itself. With a place in it
 * named too ("Seattle, United States"), the matcher looks in the places, home included.
 */
function wantsWholeCountry(moves: string[], homeCountry: string | null): boolean {
  if (homeCountry === null || !moves.some((move) => countryNamed(move) === homeCountry)) {
    return false;
  }
  return !moves.some(
    (move) =>
      countryNamed(move) === null &&
      (isBareCode(move) || placeInfo(move).namedCountries.includes(homeCountry)),
  );
}

/**
 * True for a code that is a state's in a country the relocation places name: beside "United
 * States", the "de" of "Ulm, DE" would read as Delaware and narrow the search to it.
 */
function narrows(entry: string, moves: string[]): boolean {
  return (
    isBareCode(entry) &&
    moves.some((move) => {
      const country = countryNamed(move);
      return (
        country !== null && subdivisionIdForCode(country, entry.trim().toUpperCase()) !== undefined
      );
    })
  );
}

/**
 * `entries` with the résumé's town written before its country, when no table knows the town and no
 * other entry is a place in that country: ["Ulm", "Germany"] → ["Ulm, Germany", "Germany"]. The
 * matcher then looks in Ulm, not in all of Germany.
 */
function withTownInCountry(entries: string[]): string[] {
  const [town] = entries;
  const country = entries.find((entry) => countryNamed(entry) !== null);
  if (town === undefined || country === undefined) return entries;
  const entry = `${town}, ${country}`;
  const code = countryFromName(country);
  const placed = entries.some(
    (each) => each !== country && placeInfo(each).namedCountries.includes(code ?? ""),
  );
  return placed || unknownTown(entry) === null ? entries : [entry, ...entries.slice(1)];
}

function uniqueLower(values: (string | undefined)[]): string[] {
  return [...new Set(values.map((v) => (v ?? "").trim().toLowerCase()).filter(Boolean))];
}

/**
 * Drop "avoid" keywords that also occur inside one of the candidate's own
 * target titles.
 *
 * `exclude_titles` is a veto in the matcher — `engineeringMatch` returns
 * `included && !excluded` (src/lib/matching.ts) — so an overlap is not a
 * partial de-prioritization, it silently zeroes out the candidate's own target
 * roles: a candidate targeting "Lead Data Engineer" who also avoids "lead"
 * would match nothing at all. Seniority inference (manual or LLM-derived) is
 * exactly where that overlap shows up, so the two lists are reconciled here
 * rather than trusted to whatever produced them.
 *
 * Matching folds both sides and uses the same Unicode word test the scan
 * matchers compile, so a term is only dropped when it would really fire on
 * that title: "développeur" collides with "Developpeur Backend".
 */
function withoutSelfCollisions(avoid: string[], titles: string[]): string[] {
  if (avoid.length === 0 || titles.length === 0) return avoid;
  const foldedTitles = titles.map(foldText);
  return avoid.filter((term) => {
    const re = unicodeWordPattern([term]);
    return !foldedTitles.some((title) => re.test(title));
  });
}

/**
 * Build a full `MatchingPrefs` record from already-clean, discrete inputs —
 * the shape the simplified "Job Matching" profile form collects.
 */
export function buildMatchingPrefs(input: {
  /** Job titles the candidate wants (drives role_domains, role_nouns, include_titles). */
  titles: string[];
  /** Keywords/titles to avoid entirely (e.g. "sales", "senior", "recruiter"). */
  avoid?: string[];
  /** Locations the candidate can work from. */
  locations: string[];
  /** Whether remote roles are acceptable. */
  remoteOk: boolean;
  /** Countries the candidate is eligible to work in without a visa (optional). */
  eligibleLocations?: string[];
}): MatchingPrefs {
  const cleanTitles = uniqueLower(input.titles);
  const domains = new Set<string>();
  const nouns = new Set<string>();
  for (const title of cleanTitles) {
    const { domain, noun } = splitTitle(title);
    if (domain) domains.add(domain);
    if (noun) nouns.add(noun);
  }
  const cleanAvoid = withoutSelfCollisions(uniqueLower(input.avoid ?? []), cleanTitles);

  return {
    role_domains: [...domains],
    role_nouns: [...nouns],
    include_titles: cleanTitles,
    exclude_titles: cleanAvoid,
    strong_titles: [],
    seniority_exclusions: cleanAvoid,
    preferred_locations: uniqueLower(input.locations),
    remote_ok: input.remoteOk,
    eligible_locations: uniqueLower(input.eligibleLocations ?? []),
  };
}

/**
 * How relocation places are written into `compensation.location_flexibility`
 * — the wording the résumé reader is told to use (resume-extract.ts), so the
 * onboarding card and the extraction read and write one format.
 */
export const RELOCATE_PREFIX = "Open to relocating to";

/** The relocation clause, colon optional, up to the next ";" or line break. */
const RELOCATE_RE = /\b(?:open|willing) to relocat(?:ing|e|ion)\b(?:\s+to\b)?\s*:?\s*([^;\n]*)/i;

/**
 * Where the relocation clause sits in `text`: it starts at `start`, its list
 * of places ends at `listEnd`, and any condition after the list ("… with visa
 * sponsorship") runs to `end`.
 */
function findRelocation(
  text: string,
): { start: number; listEnd: number; end: number; places: string[] } | null {
  const match = RELOCATE_RE.exec(text);
  if (!match) return null;
  const tail = match[1] ?? "";
  // The list ends with its sentence, before any condition ("… with visa sponsorship").
  const sentence = tail.split(/\.(?:\s|$)/)[0] ?? "";
  const list = sentence.split(/\s+(?:with|if|given|provided|subject to)\s+/i)[0] ?? "";
  const places = list
    .split(/\s*(?:,|\/|&|\bor\b|\band\b)\s*/i)
    .map((s) => s.trim())
    .filter((s) => s.length > 1 && !/^(?:anywhere|abroad)$/i.test(s));
  const tailStart = match.index + match[0].length - tail.length;
  return {
    start: match.index,
    listEnd: tailStart + list.length,
    end: tailStart + sentence.length,
    places,
  };
}

/**
 * The places a candidate would move to, read from free-text
 * `compensation.location_flexibility`: "Open to relocating to Berlin, London;
 * needs visa sponsorship" → ["Berlin", "London"]. Also reads the colon form
 * and "Berlin or London with visa sponsorship".
 */
export function relocationPlaces(flexibility: string | undefined): string[] {
  return findRelocation(flexibility ?? "")?.places ?? [];
}

/**
 * `flexibility` with its relocation clause set to `places` (or removed when
 * there are none), leaving any other text in it untouched. A condition on the
 * clause ("… with visa sponsorship") stays with it.
 */
export function withRelocationPlaces(flexibility: string | undefined, places: string[]): string {
  const text = (flexibility ?? "").trim();
  const found = findRelocation(text);
  const condition = found ? text.slice(found.listEnd, found.end) : "";
  const clause = places.length ? `${RELOCATE_PREFIX} ${places.join(", ")}${condition}` : "";
  if (!found) return [text, clause].filter(Boolean).join("; ");
  const before = text.slice(0, found.start).replace(/[\s;,.]+$/, "");
  const after = text.slice(found.end).replace(/^[\s;,.]+/, "");
  return [before, clause, after].filter(Boolean).join("; ");
}

/**
 * Résumé auto-fill path: derive the same `MatchingPrefs` defaults from
 * free-text fields the LLM extraction already produces reliably (target
 * roles/archetypes, candidate location, structured location, and the places
 * they'd relocate to). Locations here may be comma-separated free text
 * ("Bengaluru, Karnataka, India"), unlike `buildMatchingPrefs`'s
 * already-discrete chip values. Relocation places count as preferred
 * locations, so a scan finds roles there — and re-deriving after any profile
 * edit keeps them. A two-letter code is stored as the state or country it
 * stands for (`placeEntries`): "Austin, TX" → "austin", "texas". Relocating to
 * one's own country opens all of it, so the home city and state are left out.
 *
 * `target_roles.primary` is deliberately a wide list — the extraction prompt
 * asks for naming variants and adjacent roles, not just the titles the
 * candidate has held. Note that domains and nouns recombine freely in
 * `engineeringMatch` (it tests "any domain" AND "any noun", not the original
 * pairings), so titles like "Backend Engineer" + "Data Scientist" also admit
 * "Data Engineer". That cross-product is the intended widening; the funnel it
 * feeds (`relevant`) is broader than the shortlist by design.
 */
export function deriveMatchingDefaults(profile: {
  target_roles?: { primary?: string[]; archetypes?: Array<{ name: string }>; avoid?: string[] };
  candidate?: { location?: string };
  location?: { city?: string; country?: string };
  compensation?: { location_flexibility?: string };
}): MatchingPrefs {
  const titles = [
    ...(profile.target_roles?.primary ?? []),
    ...(profile.target_roles?.archetypes ?? []).map((a) => a.name),
  ];
  const avoid = profile.target_roles?.avoid ?? [];
  const country = countryEntry(profile.location?.country?.trim());
  const home = [
    ...placeEntries(profile.candidate?.location, country),
    ...placeEntries(profile.location?.city, country),
    ...placeEntries(country),
  ];
  const moves = relocationEntries(relocationPlaces(profile.compensation?.location_flexibility));
  const homeCountry =
    countryNamed(country) ??
    home.map(countryNamed).find((code) => code !== null) ??
    // A code left open leaves the country open too: "Ulm, DE" may be in Germany or Delaware.
    (home.some(isBareCode)
      ? null
      : placeInfo(profile.candidate?.location ?? "").namedCountries[0]) ??
    null;
  const places = wantsWholeCountry(moves, homeCountry)
    ? home.filter((entry) => countryNamed(entry) !== null)
    : withTownInCountry(home.filter((entry) => homeCountry !== null || !narrows(entry, moves)));
  const locations = [...places, ...moves];
  return buildMatchingPrefs({ titles, avoid, locations, remoteOk: true });
}
