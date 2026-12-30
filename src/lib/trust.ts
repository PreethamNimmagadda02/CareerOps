// Pure listing-trust helpers. Imports only the pure `./dates.js` and pure data from `./world-words.js`,
// because the web client imports this module too.

import { calendarDaysAgo, formatDay } from "./dates.js";
import { OPEN_ENDED_JD_PHRASES, OPEN_ENDED_TITLE_PHRASES } from "./world-words.js";

const TECH_NAMES: Array<[RegExp, string]> = [
  [/\bc\+\+/g, " cplusplus "],
  [/\bc#/g, " csharp "],
  [/\.net\b/g, " dotnet "],
];

const REQUISITION_IDS = [
  /\b(?:req(?:uisition)?|job|jr|r)(?:\s*(?:id|no|number))?\s*[#:.-]?\s*\d{3,}\b/gu, // R-12345, REQ-1234, Req #4567, JR123456, Job ID: 98765
  /#\s*\d{3,}\b/gu, // #10234
  /\b\d{5,}\b/gu, // bare 5+ digit ids (keeps years like 2027)
];

/**
 * Normalises one job-title or location part so reposts compare equal.
 * Changing it needs a migration that sets "groupKey" = '' so the next trust
 * pass re-keys every row: closed rows are never upserted again.
 */
export function normaliseGroupPart(text: string): string {
  let s = text.normalize("NFKC").toLowerCase();
  for (const [pattern, replacement] of TECH_NAMES) {
    s = s.replace(pattern, replacement);
  }
  for (const pattern of REQUISITION_IDS) {
    s = s.replace(pattern, " ");
  }
  return s.replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

/**
 * What a board says about working there, as `boardLocation` writes it after a place. Left out of
 * the key: a job is the same job once its board starts stating it, or changes its mind.
 */
const SETUP_MARK = / \((?:Hybrid|On-site)\)/g;

/** Builds the repost group key, or "" when the normalised title is empty. */
export function groupKeyFor(job: { company: string; title: string; location: string }): string {
  const title = normaliseGroupPart(String(job.title ?? ""));
  if (!title) return "";
  const place = String(job.location ?? "").replace(SETUP_MARK, "");
  return `${String(job.company ?? "").trim()}|${title}|${normaliseGroupPart(place)}`;
}

export type TrustLevel = "high" | "medium" | "low";

export function isTrustLevel(value: unknown): value is TrustLevel {
  return value === "high" || value === "medium" || value === "low";
}

export interface TrustSignals {
  /** Whole days since the earliest date in the posting's repost run. */
  ageDays: number;
  /** URLs in the run dated at least REPOST_MIN_GAP_DAYS after its earliest date; 0 when groupKey is "". */
  reposts: number;
  /** The title matches OPEN_ENDED_TITLE_PATTERN or the cached job description OPEN_ENDED_JD_PATTERN. */
  openEnded: boolean;
  /** 0..1, share of the company's active postings older than COMPANY_STALE_AGE_DAYS. */
  companyStaleShare: number;
}

export interface TrustAssessment {
  level: TrustLevel;
  reasons: string[];
}

export const TRUST_AGE_MEDIUM_DAYS = 60;
export const TRUST_AGE_LOW_DAYS = 120;
export const TRUST_REPOSTS_LOW = 3;
export const REPOST_MIN_GAP_DAYS = 14;
/** A listing that goes up more than 30 days after every earlier listing of the same job was last seen starts afresh: a re-hire, not a repost. */
export const REPOST_RUN_GAP_DAYS = 30;
export const COMPANY_STALE_AGE_DAYS = 90;
export const COMPANY_STALE_SHARE = 0.5;

/**
 * Joins regex sources by "|", each space → "\\s+" (any run of whitespace). Sources use
 * groups, alternation, "?" and escaped parentheses only, so the result is valid in JS and
 * Postgres ARE. Used case-insensitively in both.
 */
const wordingPattern = (sources: readonly string[]): string =>
  sources.map((p) => p.replace(/ /g, "\\s+")).join("|");

/** A posting title that asks for applicants for future openings. */
export const OPEN_ENDED_TITLE_PATTERN = wordingPattern([
  "talent pool",
  "talent community",
  "future opportunit(y|ies)",
  "general (application|interest)",
  "evergreen (role|position|requisition|req|posting|opening)",
  "\\(evergreen\\)",
  "pipeline role",
]);

/**
 * Job-description wording about the posting itself. The title phrases are left out here:
 * in descriptions they are mostly boilerplate (job-board footers, equal-opportunity text).
 */
export const OPEN_ENDED_JD_PATTERN = wordingPattern([
  "evergreen (role|position|requisition|req|posting|opening)",
  "(not|rather than) (for )?(an? )?(immediate|current|specific) (hire|opening|vacancy|role|position)",
]);

/**
 * Accented Latin letters, upper and lower case, that `foldText` maps to one plain letter: À…ÿ, Ą ą Ć ć Č č
 * Ę ę Ě ě Ł ł Ń ń Ň ň Ś ś Š š Ş ş Ź ź Ż ż Ž ž Ğ ğ İ ı Ř ř Ů ů Ő ő Ű ű, Ø ø. Not ß, æ or œ, which fold to two
 * letters. Postgres `translate(text, SQL_FOLD_FROM, SQL_FOLD_TO)` then folds text the way the open-ended
 * wording in other languages is written.
 */
export const SQL_FOLD_FROM =
  "ÀÁÂÃÄÅÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝàáâãäåçèéêëìíîïðñòóôõöøùúûüýÿ" +
  "ĄąĆćČčĘęĚěŁłŃńŇňŚśŠšŞşŹźŻżŽžĞğİıŘřŮůŐőŰű";

/** Same length as `SQL_FOLD_FROM`: `SQL_FOLD_TO[i]` is `foldText(SQL_FOLD_FROM[i])`. */
export const SQL_FOLD_TO =
  "aaaaaaceeeeiiiidnoooooouuuuyaaaaaaceeeeiiiidnoooooouuuuyy" +
  "aacccceeeellnnnnsssssszzzzzzggiirruuoouu";

/**
 * Matches a text that has a letter `SQL_FOLD_FROM` folds. Folding goes through that whole list for
 * every character, which on all descriptions takes most of the rating pass; one without such a
 * letter reads the same unfolded.
 */
export const SQL_FOLDED_LETTER = `[${SQL_FOLD_FROM}]`;

/** Title wording in other languages, run on text that `translate()` has folded. Case-insensitive. */
export const OPEN_ENDED_TITLE_WORLD_PATTERN = wordingPattern(OPEN_ENDED_TITLE_PHRASES);

/** Job-description wording in other languages, run on text that `translate()` has folded. Case-insensitive. */
export const OPEN_ENDED_JD_WORLD_PATTERN = wordingPattern(OPEN_ENDED_JD_PHRASES);

const DAY_MS = 86_400_000;

/** Whole days from `since` to `now`, never negative (a future date counts as today). */
export function ageInDays(since: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - since.getTime()) / DAY_MS));
}

/** True for a reason produced by the age rule. */
export function isAgeReason(reason: string): boolean {
  return reason.startsWith("Listed for ");
}

function ageReason(ageDays: number): string {
  if (ageDays >= 730) return `Listed for ${Math.floor(ageDays / 365)} years`;
  if (ageDays >= 365) return "Listed for over a year";
  return `Listed for ${Math.floor(ageDays / 30)} months`;
}

/** Rates a listing high, medium or low. Company staleness never changes the level. */
export function assessTrust(signals: TrustSignals): TrustAssessment {
  const { ageDays, reposts, openEnded, companyStaleShare } = signals;
  const aged = ageDays > TRUST_AGE_MEDIUM_DAYS;
  const reposted = reposts >= 1;
  const low =
    reposts >= TRUST_REPOSTS_LOW || (ageDays > TRUST_AGE_LOW_DAYS && (reposted || openEnded));
  const medium = aged || reposted || openEnded;
  const level: TrustLevel = low ? "low" : medium ? "medium" : "high";
  if (level === "high") return { level, reasons: [] };

  const reasons: string[] = [];
  if (aged) reasons.push(ageReason(ageDays));
  if (reposted) reasons.push(reposts === 1 ? "Posted again once" : `Posted again ${reposts} times`);
  if (openEnded) reasons.push("Asks for applicants for future openings");
  if (companyStaleShare > COMPANY_STALE_SHARE) {
    reasons.push("Most of this company's listings are over 3 months old");
  }
  return { level, reasons };
}

/** One active posting as the trust pass reads it from SQL. */
export interface TrustRow {
  id: string;
  company: string;
  /** The earliest LEAST(postedAt, firstSeenAt) in the posting's repost run; its own when groupKey is "". */
  listedSince: Date;
  /** URLs in the run dated at least REPOST_MIN_GAP_DAYS after listedSince; 0 when groupKey is "". */
  reposts: number;
  openEnded: boolean;
  /** As stored. */
  trustLevel: string | null;
  /** As stored. */
  trustReasons: unknown;
}

export interface TrustUpdate {
  id: string;
  level: TrustLevel;
  reasons: string[];
}

/**
 * Rates each row and returns only the ones whose level or reasons differ from
 * what is stored. `companyStaleShare` maps a company to its share (0..1) of
 * active postings older than COMPANY_STALE_AGE_DAYS; a missing company counts as 0.
 */
export function planTrustUpdates(
  rows: TrustRow[],
  companyStaleShare: Map<string, number>,
  now: Date,
): TrustUpdate[] {
  const updates: TrustUpdate[] = [];
  for (const row of rows) {
    const { level, reasons } = assessTrust({
      ageDays: ageInDays(row.listedSince, now),
      reposts: row.reposts,
      openEnded: row.openEnded,
      companyStaleShare: companyStaleShare.get(row.company) ?? 0,
    });
    if (level === row.trustLevel && JSON.stringify(reasons) === JSON.stringify(row.trustReasons)) {
      continue;
    }
    updates.push({ id: row.id, level, reasons });
  }
  return updates;
}

/** The date itself, or null when it is missing or invalid: an invalid date is no date. */
const validDate = (date: Date | null): Date | null =>
  date !== null && !Number.isNaN(date.getTime()) ? date : null;

/**
 * "Posted 3 days ago", "First seen yesterday", "Posted 6 Nov 2026"; null when there is no
 * date (an invalid date counts as none). Days are calendar days in `timeZone` (UTC when
 * missing or unknown), so a listing posted late yesterday for the user reads "yesterday"
 * even when under 24 hours old. A publish date more than a day after we first saw the
 * listing was re-stamped by the board, so the first-seen date is used instead.
 */
export function listingAgeLabel(
  postedAt: Date | null,
  firstSeenAt: Date | null,
  now: Date,
  timeZone?: string | null,
): string | null {
  if (validDate(now) === null) return null;
  const postedOn = validDate(postedAt);
  const firstSeenOn = validDate(firstSeenAt);
  const posted =
    postedOn !== null &&
    (firstSeenOn === null || postedOn.getTime() <= firstSeenOn.getTime() + DAY_MS);
  const since = posted ? postedOn : firstSeenOn;
  if (!since) return null;
  const verb = posted ? "Posted" : "First seen";
  const days = calendarDaysAgo(since, now, timeZone);
  if (days === 0) return `${verb} today`;
  if (days === 1) return `${verb} yesterday`;
  if (days < 30) return `${verb} ${days} days ago`;
  return `${verb} ${formatDay(since, timeZone)}`;
}
