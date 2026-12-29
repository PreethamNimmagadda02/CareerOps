/**
 * Candidate readiness validation.
 *
 * Shared by the evaluate CLI and the web pipeline pre-flight so both enforce
 * the same minimum data before an evaluation is allowed to run. An evaluation
 * compares the candidate against a job description, so it is meaningless when
 * the core profile/CV fields are blank.
 */

import type { CV } from "./cv-store.js";
import { languageKey } from "./geo/languages.js";
import { isCurrencyCode } from "./geo/locale-data.js";
import { PAY_PERIODS, type PayPeriod } from "./money.js";
import type { Profile } from "./profile-store.js";
import { withoutRetiredSettings } from "./retired-settings.js";
import { cleanCountryCodes } from "./work-rights.js";
import { knownSetups, setupsOf } from "./work-setups.js";

export interface ReadinessResult {
  ok: boolean;
  /** Human-readable list of what's missing, e.g. "Full name". */
  missing: string[];
}

const filled = (s: unknown): boolean => typeof s === "string" && s.trim().length > 0;

/**
 * The job titles the user wants: the Job preferences list, or while that is empty, the ones their
 * résumé suggested. A profile filled in by hand has no `target_roles`.
 */
export function wantedTitles(profile: Profile): string[] {
  const chosen = profile.matching?.include_titles;
  if (chosen?.length) return chosen;
  return (profile.target_roles as Profile["target_roles"] | undefined)?.primary ?? [];
}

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
    if (wantedTitles(profile).length === 0)
      missing.push("At least one job title you want (Job preferences)");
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
 * The minimum job preferences required before a scan can run.
 * The scan matchers are driven entirely by the profile's "Job preferences"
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
    missing.push("Job titles and locations (Job preferences section of your profile)");
    return { ok: false, missing };
  }

  const hasRoleConfig =
    (m.role_domains?.length ?? 0) > 0 ||
    (m.role_nouns?.length ?? 0) > 0 ||
    (m.include_titles?.length ?? 0) > 0;
  if (!hasRoleConfig) {
    missing.push(
      "At least one role indicator (Job preferences section — discipline keywords, role nouns, or include titles)",
    );
  }

  const hasLocationConfig =
    (m.preferred_locations?.length ?? 0) > 0 || setupsOf(m).includes("remote");
  if (!hasLocationConfig) {
    missing.push(
      "At least one preferred location — or allow remote roles (Job preferences section)",
    );
  }

  return { ok: missing.length === 0, missing };
}

const MAX_LANGUAGES = 20;
const MAX_LANGUAGE_NAME = 60;
const MAX_LANGUAGE_LEVEL = 40;
/**
 * The free-text pay fields, each with its longest stored length in characters. A longer text is
 * cut without a word to the user, so the limits sit well above what people write there.
 */
const COMPENSATION_TEXTS = {
  target_range: 2000,
  currency: 60,
  location_flexibility: 1000,
} as const;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Trimmed and cut to `max` characters (never through the middle of one). */
const clip = (text: string, max: number): string => [...text.trim()].slice(0, max).join("").trim();

/**
 * Language entries safe to store, or to show the AI: a string is a name, an object needs a string
 * `name`; blanks and anything else are dropped, as is a second entry for a language already listed
 * (the same `languageKey`: the same `languageCode`, or for a name with none, the same folded name).
 * The first one wins. Anything but a list is no languages.
 */
export function cleanLanguages(value: unknown): Array<{ name: string; level?: string }> {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: Array<{ name: string; level?: string }> = [];
  for (const item of value as unknown[]) {
    const entry = typeof item === "string" ? { name: item } : isRecord(item) ? item : null;
    if (!entry || typeof entry.name !== "string") continue;
    const name = clip(entry.name, MAX_LANGUAGE_NAME);
    const key = name ? languageKey(name) : "";
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const level = typeof entry.level === "string" ? clip(entry.level, MAX_LANGUAGE_LEVEL) : "";
    out.push(level ? { name, level } : { name });
    if (out.length === MAX_LANGUAGES) break;
  }
  return out;
}

/**
 * Compensation safe to store: amounts are numbers from zero to MAX_SAFE_INTEGER, in order; the currency
 * code is a real one, in capitals; the period is in PAY_PERIODS; the texts are trimmed and clipped.
 * A value that isn't valid drops its key, and an unknown key is untouched.
 */
function cleanCompensation(value: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...value };

  for (const key of ["min_amount", "max_amount"]) {
    const amount = out[key];
    // The salary reader takes nothing above MAX_SAFE_INTEGER, so the editor couldn't read it back.
    const valid = typeof amount === "number" && amount >= 0 && amount <= Number.MAX_SAFE_INTEGER;
    if (!valid) delete out[key];
  }
  const { min_amount: min, max_amount: max } = out;
  if (typeof min === "number" && typeof max === "number" && min > max) {
    out.min_amount = max;
    out.max_amount = min;
  }

  const code =
    typeof out.currency_code === "string" ? out.currency_code.trim().toUpperCase() : undefined;
  if (isCurrencyCode(code)) out.currency_code = code;
  else delete out.currency_code;

  if (!PAY_PERIODS.includes(out.period as PayPeriod)) delete out.period;

  for (const [key, longest] of Object.entries(COMPENSATION_TEXTS)) {
    const text = out[key];
    if (typeof text === "string") out[key] = clip(text, longest);
    else delete out[key];
  }
  return out;
}

/**
 * A copy of a profile patch with the work-rights and salary fields made safe, and without the
 * settings the app no longer asks for (`withoutRetiredSettings`).
 * location.work_countries and location.sponsor_countries → cleanCountryCodes, and a country in both
 * stays in the first alone. candidate.languages → { name ≤ 60 chars, level? ≤ 40 }
 * entries: strings accepted as names, blanks dropped, one per languageCode (or folded name), at
 * most 20. A value that isn't a list drops any of the three. compensation → cleanCompensation, or dropped
 * when it isn't an object. matching.work_setups → the setups the app knows; a list of none is
 * dropped, since it would fit no job. Every other field is untouched.
 */
export function cleanProfilePatch(patch: Record<string, unknown>): Record<string, unknown> {
  const profile = withoutRetiredSettings(patch);
  const out: Record<string, unknown> = { ...profile };

  if (isRecord(profile.location)) {
    const { work_countries, sponsor_countries, ...rest } = profile.location;
    const yes = Array.isArray(work_countries) ? cleanCountryCodes(work_countries) : null;
    const no = Array.isArray(sponsor_countries) ? cleanCountryCodes(sponsor_countries) : null;
    out.location = {
      ...rest,
      ...(yes ? { work_countries: yes } : {}),
      ...(no ? { sponsor_countries: no.filter((code) => !yes?.includes(code)) } : {}),
    };
  }

  if (isRecord(profile.candidate) && "languages" in profile.candidate) {
    const { languages, ...rest } = profile.candidate;
    out.candidate = Array.isArray(languages)
      ? { ...rest, languages: cleanLanguages(languages) }
      : rest;
  }

  if (isRecord(profile.matching) && "work_setups" in profile.matching) {
    const { work_setups, ...rest } = profile.matching;
    const setups = knownSetups(work_setups);
    out.matching = setups.length > 0 ? { ...rest, work_setups: setups } : rest;
  }

  if (isRecord(profile.compensation)) out.compensation = cleanCompensation(profile.compensation);
  else delete out.compensation;

  return out;
}
