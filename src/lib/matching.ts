import type { EngineeringMatch, Job, LocationMatch } from "../types.js";
import type { MatchingPrefs } from "./profile-store.js";

/**
 * All matchers in this module are driven entirely by the per-user
 * `MatchingPrefs` stored in the candidate's profile (DynamoDB). No candidate
 * detail is hardcoded here, so the same pipeline scales to any number of
 * users with different roles, seniorities, and locations.
 */

// ─── Keyword → regex helpers ─────────────────────────────────────────────────

/**
 * Maximum number of keywords that will be compiled into a single matcher
 * regex. Caps the cost of alternation evaluation so a misconfigured or abusive
 * profile cannot produce pathological matching. Extra entries are dropped (and
 * the scan continues with the first N). Keep this comfortably above any
 * reasonable single-user config.
 */
const MAX_KEYWORDS = 200;

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Compile a list of user-entered keywords/phrases into a single
 * case-insensitive word-boundary regex. Returns null when the list is empty
 * so callers can distinguish "not configured" from "no match".
 */
function compileKeywordRegex(words: string[]): RegExp | null {
  const cleaned = words
    .map((w) => w.trim())
    .filter(Boolean)
    .slice(0, MAX_KEYWORDS);
  if (cleaned.length === 0) return null;
  return new RegExp(`\\b(${cleaned.map(escapeRegex).join("|")})\\b`, "i");
}

/**
 * Compiled matchers, keyed by the keyword list's contents.
 *
 * A scan calls the matchers for every posting in the corpus with the same
 * handful of keyword lists, and building + escaping the regex was ~80% of the
 * sweep's CPU time (profiled at 60k postings). Keying on contents — not on the
 * array or prefs object — keeps this correct even if a caller builds a fresh
 * array per call or edits a list in place. The regexes carry no `g`/`y` flag,
 * so `test()` holds no state and one instance is safe to share.
 */
const regexCache = new Map<string, RegExp | null>();
const REGEX_CACHE_MAX = 256;

/**
 * Fast path for the common case — the same prefs arrays passed for every
 * posting: remember each array with a copy of what it held, and reuse its
 * regex while the contents still match (no string building per call).
 */
const regexByList = new WeakMap<string[], { snapshot: string[]; regex: RegExp | null }>();

function sameList(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function keywordRegex(words: string[] | undefined): RegExp | null {
  if (!words || words.length === 0) return null;
  const seen = regexByList.get(words);
  if (seen && sameList(seen.snapshot, words)) return seen.regex;

  // U+0000 can't appear in typed keywords, so distinct lists never collide.
  const key = words.join("\u0000");
  let compiled = regexCache.get(key);
  if (compiled === undefined) {
    compiled = compileKeywordRegex(words);
    // Bounded: many users' lists in one long-lived process can't grow it forever.
    if (regexCache.size >= REGEX_CACHE_MAX) regexCache.clear();
    regexCache.set(key, compiled);
  }
  regexByList.set(words, { snapshot: words.slice(), regex: compiled });
  return compiled;
}

/** Generic remote-work markers — not candidate-specific. */
const REMOTE_RE = /\b(remote|remote-first|work from home|wfh|distributed)\b/i;

/** Markers that explicitly call out a remote role as having no geographic restriction. */
const WORLDWIDE_RE = /\b(worldwide|anywhere|global|international)\b/i;

/** A parenthesized qualifier that only says "remote", as in "United States (Remote)". */
const REMOTE_ONLY_RE = /^\s*(?:fully\s+|100%\s+)?(?:remote(?:[\s-]first)?|work from home|wfh)\s*$/i;

/**
 * Names one country goes by in job locations. Boards write "Remote - US",
 * "Remote - USA" and "United States (Remote)" for the same restriction, and a
 * candidate's own country may be spelled either way.
 */
const COUNTRY_NAME_GROUPS: readonly (readonly string[])[] = [
  ["united states", "united states of america", "usa", "us"],
  ["united kingdom", "uk", "great britain", "britain"],
  ["united arab emirates", "uae"],
  ["netherlands", "the netherlands", "holland"],
];

const aliasesByList = new WeakMap<string[], { snapshot: string[]; expanded: string[] }>();
/** One shared empty list, so a missing list still hits the per-list caches. */
const NO_LOCATIONS: string[] = [];

/**
 * A location list plus every other name of each country in it ("united
 * states" → also "usa", "us", …). Cached per list, so the regex cache below
 * keeps hitting.
 */
function withCountryAliases(list: string[]): string[] {
  const seen = aliasesByList.get(list);
  if (seen && sameList(seen.snapshot, list)) return seen.expanded;
  const names = new Set(list.map((s) => s.trim().toLowerCase()));
  for (const group of COUNTRY_NAME_GROUPS) {
    if (group.some((name) => names.has(name))) for (const name of group) names.add(name);
  }
  const expanded = [...names];
  aliasesByList.set(list, { snapshot: list.slice(), expanded });
  return expanded;
}

/**
 * Split a raw qualifier fragment ("US / India", "US only", "EMEA") into
 * cleaned, lowercase country/region tokens.
 */
function splitQualifier(raw: string): string[] {
  return raw
    .replace(/\bonly\b/gi, "")
    .split(/[/,&]|\band\b/i)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Determine whether a remote-labeled location string restricts the role to
 * specific countries/regions (e.g. "Remote (US / India)", "Remote - US only",
 * "US Remote"), and if so, extract those tokens.
 *
 * Returns `null` if the string isn't remote at all, `[]` if it's remote with
 * no restriction (worldwide — e.g. bare "Remote" or "Remote, Worldwide"), or
 * a non-empty array of country/region tokens the role is restricted to.
 */
function remoteRestriction(raw: string): string[] | null {
  if (!REMOTE_RE.test(raw)) return null;
  // Boards often write "United States – Remote" with an en/em dash; the
  // patterns below only know "-", so normalize first.
  const text = raw.replace(/[\u2010-\u2015]/g, "-");
  if (WORLDWIDE_RE.test(text)) return [];

  // "Remote (US / India)" — qualifier in parentheses. "United States (Remote)"
  // — the parentheses only mark it remote; the place before them restricts it.
  const paren = text.match(/\(([^)]+)\)/);
  if (paren && REMOTE_ONLY_RE.test(paren[1] ?? "")) {
    return splitQualifier(text.slice(0, paren.index));
  }
  if (paren) return splitQualifier(paren[1]);

  // "Remote - US only" / "Remote, US" / "Remote: US"
  const after = text.match(/\bremote\b[\s-]*[,:-]\s*([a-z][a-z\s/&]*)/i);
  if (after) return splitQualifier(after[1]);

  // "US Remote" / "US - Remote" / "US-Remote" — qualifier precedes "remote",
  // separated by whitespace, a dash, or both.
  const before = text.match(/^([a-z][a-z\s/&]*?)\s*-?\s*remote\b/i);
  if (before) return splitQualifier(before[1]);

  // "Remote US" / "Remote India" — qualifier follows with no delimiter.
  const direct = text.match(/\bremote\b\s+([a-z][a-z\s/&]*)/i);
  if (direct) return splitQualifier(direct[1]);

  // Bare "Remote" with no qualifier at all — worldwide.
  return [];
}

/**
 * Fill in defaults for a possibly partial `matching` record so the matchers
 * can rely on every field being present. Empty include-lists mean "no
 * restriction"; empty exclude-lists mean "exclude nothing".
 */
export function normalizeMatchingPrefs(prefs: Partial<MatchingPrefs> | undefined): MatchingPrefs {
  return {
    role_domains: prefs?.role_domains ?? [],
    role_nouns: prefs?.role_nouns ?? [],
    include_titles: prefs?.include_titles ?? [],
    exclude_titles: prefs?.exclude_titles ?? [],
    strong_titles: prefs?.strong_titles ?? [],
    seniority_exclusions: prefs?.seniority_exclusions ?? [],
    preferred_locations: prefs?.preferred_locations ?? [],
    remote_ok: prefs?.remote_ok ?? true,
    visa_status: prefs?.visa_status,
    eligible_locations: prefs?.eligible_locations ?? [],
  };
}

// ─── Matchers ────────────────────────────────────────────────────────────────

/**
 * Classify whether a title is within the user's target discipline (and not an
 * excluded role). A title is in-scope when it either combines a domain keyword
 * with a role noun (e.g. "backend" + "engineer") or matches one of the
 * explicit include phrases.
 *
 * When the user configured no role indicators at all (no domains, nouns, or
 * include titles) nothing is considered in-scope. That case is also blocked
 * upstream by `validateMatchingReadiness`, which requires at least one role
 * indicator before a scan can run — so a misconfigured profile fails loudly
 * rather than silently widening the funnel.
 */
export function engineeringMatch(title: string, prefs: MatchingPrefs): EngineeringMatch {
  const domainRe = keywordRegex(prefs.role_domains);
  const nounRe = keywordRegex(prefs.role_nouns);
  const includeRe = keywordRegex(prefs.include_titles);

  const domainAndNoun =
    domainRe && nounRe
      ? domainRe.test(title) && nounRe.test(title)
      : (domainRe?.test(title) ?? nounRe?.test(title) ?? false);
  const included = domainAndNoun || (includeRe?.test(title) ?? false);

  const excluded = keywordRegex(prefs.exclude_titles)?.test(title) ?? false;
  return { engineering: included && !excluded, excluded };
}

/**
 * Determine location eligibility from a location string, based on the user's
 * preferred locations, remote preference, and (for country-restricted remote
 * roles) the countries the user is eligible to work in without a visa.
 *
 * Remote roles come in two flavors:
 *   - Worldwide remote (e.g. "Remote", "Remote, Worldwide") — always eligible
 *     when the user allows remote roles, since no work visa is required.
 *   - Country-restricted remote (e.g. "Remote (US)", "Remote - India only")
 *     — only eligible when one of the restricted countries is one of the
 *     user's preferred or eligible-to-work-in locations, since otherwise the
 *     user would need a work visa for that country.
 */
export function locationMatch(location: string | undefined, prefs: MatchingPrefs): LocationMatch {
  const text = String(location || "");
  const preferredRe = keywordRegex(prefs.preferred_locations);
  const preferred = preferredRe?.test(text) ?? false;
  const remote = REMOTE_RE.test(text);

  const restriction = remoteRestriction(text);
  const restrictedCountries = restriction ?? [];
  // "Can work there" = a preferred OR an eligible location. Testing the two
  // lists' regexes separately gives the same answer as one regex over both
  // lists, without building a new combined list for every posting. The
  // restriction names a country however the board spells it ("US", "USA",
  // "United States"), so compare against every name of the user's countries.
  const preferredCountryRe = keywordRegex(withCountryAliases(prefs.preferred_locations));
  const eligibleCountryRe = keywordRegex(
    withCountryAliases(prefs.eligible_locations ?? NO_LOCATIONS),
  );
  // Worldwide remote (no restriction) needs no visa; country-restricted
  // remote only counts if the user can legally work in one of those countries.
  const restrictionOk =
    restrictedCountries.length === 0 ||
    restrictedCountries.some(
      (c) => (preferredCountryRe?.test(c) ?? false) || (eligibleCountryRe?.test(c) ?? false),
    );

  const remoteEligible = prefs.remote_ok && remote && restrictionOk;
  const eligible = preferred || remoteEligible;
  return { eligible, preferred, remote };
}

/**
 * A job is "high signal" when it is an in-scope role with a strong title,
 * no excluded keywords, an eligible location, and not above the user's
 * seniority ceiling. All thresholds come from the user's profile.
 */
export function isHighSignal(job: Job, prefs: MatchingPrefs): boolean {
  const strongRe = keywordRegex(prefs.strong_titles);
  const strongTitle = strongRe ? strongRe.test(job.title) : true;

  const weakTitle = keywordRegex(prefs.exclude_titles)?.test(job.title) ?? false;

  const friendlyLocation = locationMatch(job.location, prefs).eligible;

  const tooSenior = keywordRegex(prefs.seniority_exclusions)?.test(job.title) ?? false;

  return (
    engineeringMatch(job.title, prefs).engineering &&
    strongTitle &&
    !weakTitle &&
    friendlyLocation &&
    !tooSenior
  );
}
