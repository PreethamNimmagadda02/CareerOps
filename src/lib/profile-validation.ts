/**
 * Candidate readiness validation.
 *
 * Shared by the evaluate CLI and the web pipeline pre-flight so both enforce
 * the same minimum data before an evaluation is allowed to run. An evaluation
 * compares the candidate against a job description, so it is meaningless when
 * the core profile/CV fields are blank.
 */

import type { CV } from "./cv-store.js";
import { nameKey } from "./geo/fold.js";
import { languageCode } from "./geo/languages.js";
import type { Profile } from "./profile-store.js";
import { cleanCountryCodes } from "./work-rights.js";

export interface ReadinessResult {
  ok: boolean;
  /** Human-readable list of what's missing, e.g. "Full name". */
  missing: string[];
}

const filled = (s: unknown): boolean => typeof s === "string" && s.trim().length > 0;

/**
 * The minimum profile + CV data required for a meaningful evaluation.
 * Returns `{ ok: false, missing: [...] }` listing every absent field.
 */
export function validateCandidateReadiness(
  profile: Profile | null,
  cv: CV | null,
): ReadinessResult {
  const missing: string[] = [];

  if (!profile) {
    missing.push("Your profile (not set up yet)");
  } else {
    if (!filled(profile.candidate?.full_name)) missing.push("Full name (Personal Info)");
    if (!filled(profile.narrative?.headline))
      missing.push("Professional headline (Career Profile)");
    if (!profile.target_roles?.primary?.length)
      missing.push("At least one target role (Career Profile)");
  }

  if (!cv) {
    missing.push("Your CV details (not set up yet)");
  } else {
    const hasSummary = filled(cv.summary);
    const hasExperience = (cv.experience?.length ?? 0) > 0;
    if (!hasSummary && !hasExperience) {
      missing.push("A professional summary or at least one work experience");
    }
    if (!cv.skills?.length) missing.push("At least one skill");
  }

  return { ok: missing.length === 0, missing };
}

/**
 * The minimum job-matching preferences required before a scan can run.
 * The scan matchers are driven entirely by the profile's "Job Matching"
 * section, so a scan without it would either match nothing or match jobs the
 * candidate cannot take. Requires both a role indicator (so non-target roles
 * are filtered out) and a location indicator (so geographic eligibility is
 * meaningful). Everything beyond that is an optional refinement.
 */
export function validateMatchingReadiness(profile: Profile | null): ReadinessResult {
  const missing: string[] = [];

  if (!profile) {
    missing.push("Your profile (not set up yet)");
    return { ok: false, missing };
  }

  const m = profile.matching;
  if (!m) {
    missing.push("Job matching preferences (Job Matching section of your profile)");
    return { ok: false, missing };
  }

  const hasRoleConfig =
    (m.role_domains?.length ?? 0) > 0 ||
    (m.role_nouns?.length ?? 0) > 0 ||
    (m.include_titles?.length ?? 0) > 0;
  if (!hasRoleConfig) {
    missing.push(
      "At least one role indicator (Job Matching section — discipline keywords, role nouns, or include titles)",
    );
  }

  const hasLocationConfig = (m.preferred_locations?.length ?? 0) > 0 || m.remote_ok !== false;
  if (!hasLocationConfig) {
    missing.push("At least one preferred location — or allow remote roles (Job Matching section)");
  }

  return { ok: missing.length === 0, missing };
}

const MAX_LANGUAGES = 20;
const MAX_LANGUAGE_NAME = 60;
const MAX_LANGUAGE_LEVEL = 40;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Trimmed and cut to `max` characters (never through the middle of one). */
const clip = (text: string, max: number): string => [...text.trim()].slice(0, max).join("").trim();

/**
 * Language entries safe to store: a string is a name, an object needs a string `name`; blanks
 * and anything else are dropped, as is a second entry for a language already listed (the same
 * `languageCode`, or for a name with none, the same folded name). The first one wins.
 */
function cleanLanguages(value: unknown[]): Array<{ name: string; level?: string }> {
  const seen = new Set<string>();
  const out: Array<{ name: string; level?: string }> = [];
  for (const item of value) {
    const entry = typeof item === "string" ? { name: item } : isRecord(item) ? item : null;
    if (!entry || typeof entry.name !== "string") continue;
    const name = clip(entry.name, MAX_LANGUAGE_NAME);
    const key = name ? (languageCode(name) ?? `name:${nameKey(name)}`) : "";
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const level = typeof entry.level === "string" ? clip(entry.level, MAX_LANGUAGE_LEVEL) : "";
    out.push(level ? { name, level } : { name });
    if (out.length === MAX_LANGUAGES) break;
  }
  return out;
}

/**
 * A copy of a profile patch with the work-rights fields made safe. location.work_countries
 * → cleanCountryCodes. candidate.languages → { name ≤ 60 chars, level? ≤ 40 } entries:
 * strings accepted as names, blanks dropped, one per languageCode (or folded name), at
 * most 20. A non-array value for either drops the key. Every other field is untouched.
 */
export function cleanProfilePatch(profile: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...profile };

  if (isRecord(profile.location) && "work_countries" in profile.location) {
    const { work_countries, ...rest } = profile.location;
    out.location = Array.isArray(work_countries)
      ? { ...rest, work_countries: cleanCountryCodes(work_countries) }
      : rest;
  }

  if (isRecord(profile.candidate) && "languages" in profile.candidate) {
    const { languages, ...rest } = profile.candidate;
    out.candidate = Array.isArray(languages)
      ? { ...rest, languages: cleanLanguages(languages) }
      : rest;
  }

  return out;
}
