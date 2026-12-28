/**
 * Putting what a résumé says with what is already saved. No server imports: the profile page uses
 * `hasDetails` in the browser.
 */

import type { ExtractionResult } from "./resume-extract";

/**
 * What a résumé may change:
 *  - "fill": only what is empty;
 *  - "replace": who they are (name, contact details, headline, summary) and the whole CV. The job
 *    preferences (titles, places, pay, where they can work) stay, as they set those themselves;
 *  - "restart": "replace", and the job titles and home too. For setup, where these came from the
 *    file picked before and not from the user.
 */
const RESUME_MODES = ["fill", "replace", "restart"] as const;
export type ResumeMode = (typeof RESUME_MODES)[number];

/** The mode a request's body asks for: "fill" when it names none, null when it isn't one. */
export function readResumeMode(body: unknown): ResumeMode | null {
  const mode = isRecord(body) ? body.mode : undefined;
  return mode === undefined ? "fill" : (RESUME_MODES.find((known) => known === mode) ?? null);
}

/** The CV's sections that are lists of entries. */
const CV_LISTS = [
  "skills",
  "experience",
  "education",
  "certifications",
  "projects",
  "languages",
] as const;

type Fields = Record<string, unknown>;

const isRecord = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const part = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined);

/** Whether anything a résumé could replace is saved: a name, a summary or a CV entry. */
export function hasDetails(profile: unknown, cv: unknown): boolean {
  const said = [
    part(part(profile, "candidate"), "full_name"),
    part(cv, "summary"),
    ...CV_LISTS.map((list) => part(cv, list)),
  ];
  return said.some((value) => !isEmptyVal(value));
}

/** Whether a résumé was read well enough to replace a CV with: it has at least one entry. */
export function hasCvEntries(cv: unknown): boolean {
  return CV_LISTS.some((list) => list !== "languages" && !isEmptyVal(part(cv, list)));
}

/** The saved profile and CV with what `read`, a résumé, says put in as `mode` allows. */
export function mergeResume(
  saved: { profile: object | null; cv: object | null },
  read: ExtractionResult,
  mode: ResumeMode,
): { profile: Fields; cv: Fields } {
  const profile = (saved.profile ?? {}) as Fields;
  const cv = (saved.cv ?? {}) as Fields;
  const fill = (kept: Fields) => {
    const filled = fillEmpty(kept, read.profile as unknown as Fields);
    // The two remote answers are one choice: a saved one is never half replaced by the résumé's.
    const { remote_ok, remote_only } = (isRecord(kept.matching) ? kept.matching : {}) as Fields;
    if (remote_ok === undefined || !isRecord(filled.matching)) return filled;
    const { remote_only: _read, ...matching } = filled.matching;
    return {
      ...filled,
      matching: remote_only === undefined ? matching : { ...matching, remote_only },
    };
  };
  if (mode === "fill") {
    return { profile: fill(profile), cv: fillEmpty(cv, read.cv as unknown as Fields) };
  }

  // The languages they work in are a job preference, which only looks like a contact detail.
  const { languages: _languages, ...contact } = read.profile.candidate;
  // One text, shown as the professional summary and saved in both places.
  const summary = read.cv.summary || read.profile.narrative.exit_story;
  let known = preferSource(profile, {
    candidate: contact,
    narrative: { headline: read.profile.narrative.headline, exit_story: summary },
  });

  if (mode === "restart") {
    const { target_roles, matching, location } = read.profile;
    const { country, city, timezone, visa_status } = location;
    known = preferSource(known, { location: { country, city, timezone, visa_status } });
    if (target_roles.primary.length > 0) known = { ...known, target_roles, matching };
  }

  // An empty list replaces too: a project left from the résumé before would mix two CVs.
  const lists = Object.fromEntries(CV_LISTS.map((list) => [list, read.cv[list]]));
  return { profile: fill(known), cv: { ...cv, ...lists, summary: summary || (cv.summary ?? "") } };
}

function isEmptyVal(v: unknown): boolean {
  if (v == null) return true;
  if (typeof v === "string") return v.trim() === "";
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "object") return Object.values(v).every(isEmptyVal);
  return false;
}

/** `target` with every value `source` has in place of its own; what `source` leaves empty stays. */
function preferSource(target: Fields, source: Fields): Fields {
  const out = { ...target };
  for (const [key, value] of Object.entries(source)) {
    if (isEmptyVal(value)) continue;
    out[key] =
      isRecord(value) && isRecord(target[key]) ? preferSource(target[key], value) : value;
  }
  return out;
}

/**
 * Deep-merge `source` into `target`, only filling values that are missing or
 * empty in `target`. Existing non-empty user data always wins.
 */
export function fillEmpty<T>(target: T, source: T): T {
  if (source == null) return target;
  if (target == null) return source;

  if (Array.isArray(target) || Array.isArray(source)) {
    const t = target as unknown as unknown[];
    return (Array.isArray(t) && t.length > 0 ? target : (source ?? target)) as T;
  }

  if (typeof target === "object" && typeof source === "object") {
    const out: Record<string, unknown> = { ...(target as Record<string, unknown>) };
    for (const k of Object.keys(source as Record<string, unknown>)) {
      const sv = (source as Record<string, unknown>)[k];
      out[k] = k in out ? fillEmpty(out[k], sv) : sv;
    }
    return out as T;
  }

  return (isEmptyVal(target) ? source : target) as T;
}
