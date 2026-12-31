/**
 * Each user's profile, in Postgres (`UserProfile`): one JSON record per user, deleted with the user.
 */

import { db } from "./db.js";
import type { PayPeriod } from "./money.js";
import { withHome } from "./home-country.js";
import { withoutRetiredSettings } from "./retired-settings.js";
import { fromRow, saveUserJson } from "./user-json.js";
import type { WorkSetup } from "./work-setups.js";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface CandidateIdentity {
  full_name: string;
  email: string;
  phone: string;
  location: string;
  linkedin: string;
  /** Their website, portfolio or GitHub page. */
  portfolio_url: string;
  /** Languages the user speaks, each with an optional level ("Fluent", "B2"). */
  languages?: { name: string; level?: string }[];
}

export interface TargetRoles {
  /**
   * The titles the résumé suggested. Once `MatchingPrefs.include_titles` lists any, a profile is
   * read with those here (`withoutRetiredSettings`), so the user edits one list.
   */
  primary: string[];
  /**
   * Job titles/keywords inferred as a poor fit at résumé-extraction time.
   *
   * This is the raw inference, kept for provenance and to seed
   * `deriveMatchingDefaults`. It is NOT the live list: `buildMatchingPrefs`
   * filters it (dropping keywords that collide with the candidate's own
   * titles) into `MatchingPrefs.exclude_titles`, and that is what the scan
   * honours and what the "Avoid these roles" field in the Job preferences UI
   * reads and writes. Re-deriving matching from this field would discard any
   * edit the user made there, so read `matching.exclude_titles` when you want
   * to know what is actually being excluded.
   */
  avoid?: string[];
}

export interface Narrative {
  headline: string;
  exit_story: string;
}

export interface Compensation {
  /** The target as free text, from the résumé or an older profile; "" once amounts are stored. */
  target_range: string;
  currency: string;
  location_flexibility: string;
  /** Target pay in `currency_code` per `period`. Optional: older profiles have only the text. */
  min_amount?: number;
  max_amount?: number;
  currency_code?: string;
  period?: PayPeriod;
}

export interface LocationPrefs {
  /** Where the user lives. Nothing asks for it: it follows `candidate.location` (`withHome`). */
  country: string;
  city: string;
  timezone: string;
  visa_status: string;
  onsite_availability?: string;
  /** ISO codes of the countries where the user can work without sponsorship; when set, it wins over `visa_status`. */
  work_countries?: string[];
  /**
   * ISO codes of the countries where the user said they need a sponsor. Once this is saved, even
   * empty, it and `work_countries` are the user's answers and decide alone (`workRights`).
   */
  sponsor_countries?: string[];
}

/**
 * Per-user job preferences consumed by the scan matchers
 * (src/lib/matching.ts). Every list is a set of plain keywords/phrases that
 * are compiled into case-insensitive word-boundary regexes at scan time, so
 * each user's scan is driven entirely by their own profile — nothing is
 * hardcoded for a single candidate.
 *
 * Empty "include"-style lists mean "no restriction"; empty "exclude"-style
 * lists mean "exclude nothing".
 */
export interface MatchingPrefs {
  /** User's visa status (e.g., "citizen", "needs sponsorship"). */
  visa_status?: string;
  /** Discipline keywords that mark a title as in-scope (e.g. "software", "backend", "ml"). */
  role_domains: string[];
  /** Role nouns combined with the domains (e.g. "engineer", "developer", "architect"). */
  role_nouns: string[];
  /** Full title phrases that always count as in-scope (e.g. "solutions engineer"). */
  include_titles: string[];
  /** Keywords that disqualify a title regardless of other matches (e.g. "sales", "recruiter"). */
  exclude_titles: string[];
  /** Title keywords that mark a role as a strong match for the high-signal shortlist. */
  strong_titles: string[];
  /** Seniority keywords to reject (e.g. "senior", "staff"). Empty = no seniority ceiling. */
  seniority_exclusions: string[];
  /** Location keywords where the candidate can work (cities, regions, countries). */
  preferred_locations: string[];
  /** How the user wants to work; missing, every way is welcome. Read it with `setupsOf`. */
  work_setups?: WorkSetup[];
  /**
   * Countries where the candidate is eligible to work. No longer asked: `work_countries` and the
   * visa status say it. A list saved before then counts only while those name no country
   * (`matchingPrefsFor` in user-match.ts).
   */
  eligible_locations?: string[];
  /**
   * ISO codes of the languages the user speaks, for titles that ask for one. Never stored: worked
   * out from the profile each time (`matchingPrefsFor`).
   */
  languages?: string[];
}

export interface Profile {
  candidate: CandidateIdentity;
  target_roles: TargetRoles;
  narrative: Narrative;
  compensation: Compensation;
  location: LocationPrefs;
  matching?: MatchingPrefs;
  updatedAt?: string;
}

// ─── Reading and saving ──────────────────────────────────────────────────────

/**
 * The profile the app works with: the stored one without the settings it no longer asks for, and
 * with the home country its Location names (`withHome`).
 * Returns null if they have none yet.
 */
export async function getProfile(userId: string): Promise<Profile | null> {
  const stored = await getStoredProfile(userId);
  return stored && withHome(withoutRetiredSettings(stored));
}

/**
 * The profile for a user exactly as stored, retired settings too: for the data export, which
 * must hold everything we do. Returns null if they have none yet.
 */
export async function getStoredProfile(userId: string): Promise<Profile | null> {
  return fromRow(await db.userProfile.findUnique({ where: { userId } })) as Profile | null;
}

/** Write the full profile for a user. Overwrites any existing record. */
export async function putProfile(userId: string, profile: Profile): Promise<void> {
  await saveUserJson("UserProfile", userId, profile, "replace");
}

/** Set individual top-level fields of the profile and leave the others as they are. */
export async function patchProfile(
  userId: string,
  fields: Partial<Omit<Profile, "updatedAt">>,
): Promise<void> {
  await saveUserJson("UserProfile", userId, fields, "merge");
}
