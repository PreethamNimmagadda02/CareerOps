/**
 * What the two forms that ask for work preferences send when saved: the profile page's Job
 * preferences section (`preferences-save.ts` adds its roles and places) and the onboarding card.
 * Pure, so tests can run a save without a browser. Each returns the `profile` part of the PATCH
 * body, or the first box down the form to fix and the message to show with it. Text typed in a box
 * but not added is added first, as "Add" would.
 */
import type { Compensation, LocationPrefs, MatchingPrefs } from "../../src/lib/profile-store";
import { visaText } from "../../src/lib/work-rights";
import { setupsOf, WORK_SETUPS, type WorkSetup } from "../../src/lib/work-setups";
import { NOTE_MAX, openNote } from "./location-note";
import { deriveMatchingDefaults, uniqueLower, withoutCovered } from "./matching-defaults";
import { placeError, SETUPS_ERROR } from "./matching-save";
import {
  addCountryRow,
  answerRows,
  type Answers,
  answersToSave,
  openAnswers,
  tickTyped,
} from "./right-to-work";
import { compensationToSave, type SalaryBox, type SalaryDraft } from "./salary";
import { addLanguage, type FieldEdit, type WorkLanguage } from "./work-rights-options";

/** The stored profile as the forms hold it: every field may be missing. */
export interface StoredWork {
  candidate?: { location?: string; languages?: WorkLanguage[]; [key: string]: unknown };
  target_roles?: { primary?: string[]; avoid?: string[] };
  compensation?: Partial<Compensation>;
  location?: Partial<LocationPrefs>;
  matching?: Partial<MatchingPrefs>;
}

/** The questions about where the user works, as both forms hold them. */
export interface WhereDraft {
  /** The ways they want to work, as ticked. */
  setups: WorkSetup[];
  /** Where they live. */
  country: string;
  places: { value: string[]; text: string };
  answers: Answers;
  /** Typed in "Another country" but not added. */
  answerText: string;
  /** Typed in a region's box but not ticked, by the region's name. */
  regionText: Record<string, string>;
  note: string;
  /** Country, places, answers or note edited; the setups don't count. */
  changed: boolean;
}

/** The questions as they open for editing. */
export function openWhere(profile: StoredWork | null): WhereDraft {
  return {
    setups: setupsOf(profile?.matching),
    country: profile?.location?.country ?? "",
    places: { value: profile?.matching?.preferred_locations ?? [], text: "" },
    answers: openAnswers(profile),
    answerText: "",
    regionText: {},
    note: openNote(profile ?? {}),
    changed: false,
  };
}

export interface OnboardingWorkDraft {
  salary: FieldEdit<SalaryDraft>;
  /** The list, and what is typed in its box but not added. */
  languages: FieldEdit<WorkLanguage[]> & { text: string };
  where: WhereDraft;
}

export interface ProfileWorkDraft extends OnboardingWorkDraft {
  timezone: string;
}

/** What stops a save: the box to fix, and the message to show with it. */
export interface WorkProblem {
  ok: false;
  box: SalaryBox | "setups" | "locations" | "countries" | "note" | "languages";
  /** The region whose box it is, for "countries"; "Another country" when missing. */
  region?: string;
  error: string;
}

export type WorkSave =
  | {
      ok: true;
      profile: {
        compensation: Partial<Compensation>;
        location: Partial<LocationPrefs>;
        candidate?: StoredWork["candidate"];
        matching?: Partial<MatchingPrefs>;
      };
    }
  | WorkProblem;

/** The places picked, the one still in the box included. */
export const pickedIn = ({ places }: WhereDraft): string[] =>
  uniqueLower([...places.value, places.text]);

/**
 * The location fields to save, and the text for `location_flexibility`. An edit to any question
 * but the setups writes them all together: both lists of answers and the note, which takes over
 * from the visa status and the on-site text.
 */
function whereToSave(
  stored: StoredWork,
  where: WhereDraft,
): { ok: true; location: Partial<LocationPrefs>; flexibility: string } | WorkProblem {
  if (where.setups.length === 0) return { ok: false, box: "setups", error: SETUPS_ERROR };
  const badPlace = placeError(where.places.text);
  if (badPlace !== null) return { ok: false, box: "locations", error: badPlace };
  const at = { country: where.country, places: pickedIn(where) };
  let { answers } = where;
  for (const row of answerRows(answers, at)) {
    if (row.kind !== "region") continue;
    const ticked = tickTyped(answers, row.members, where.regionText[row.name] ?? "");
    if (ticked.error !== null) {
      return { ok: false, box: "countries", region: row.name, error: ticked.error };
    }
    ({ answers } = ticked);
  }
  const added = addCountryRow(answers, where.answerText);
  if (added.error !== null) return { ok: false, box: "countries", error: added.error };
  ({ answers } = added);
  const rows = answerRows(answers, at);
  // Saved without an answer it would vanish, and count as a no.
  const open = rows.find((row) => row.kind === "country" && row.removable && row.answer === null);
  if (open?.kind === "country") {
    const error = where.answers.added.includes(open.code)
      ? `Answer Yes or No for ${open.label}, or remove it.`
      : `Press Add, then answer Yes or No for ${open.label}.`;
    return { ok: false, box: "countries", error };
  }

  const flexibility = stored.compensation?.location_flexibility ?? "";
  const visa_status = visaText(stored);
  const leftTyped = answers !== where.answers || where.places.text.trim() !== "";
  if (!where.changed && !leftTyped) {
    const before = setupsOf(stored.matching);
    const sameSetups = WORK_SETUPS.every((s) => before.includes(s) === where.setups.includes(s));
    return {
      ok: true,
      location: { ...stored.location, visa_status },
      // The scorer reads this text too, and "Remote only" may no longer be true.
      flexibility: sameSetups
        ? flexibility
        : withoutCovered(flexibility, stored.matching?.preferred_locations ?? []),
    };
  }

  const note = where.note.trim();
  if (note.length > NOTE_MAX) {
    return { ok: false, box: "note", error: "Keep this under 1,000 characters." };
  }
  const opened = openAnswers(stored);
  const hadAnswers = opened.yes.length + opened.no.length > 0;
  const lists =
    answersToSave(rows) ?? (hadAnswers ? { work_countries: [], sponsor_countries: [] } : null);
  return {
    ok: true,
    location: {
      ...stored.location,
      country: where.country,
      onsite_availability: "",
      // With no answer the visa status still decides, as long as the note shows it.
      visa_status: lists === null && note.includes(visa_status) ? visa_status : "",
      ...lists,
    },
    flexibility: note,
  };
}

/** What both forms save, but for the time zone and the job search. */
function commonSave(stored: StoredWork, draft: OnboardingWorkDraft): WorkSave {
  const where = whereToSave(stored, draft.where);
  if (!where.ok) return where;
  const languages = addLanguage(draft.languages.value, draft.languages.text);
  if (languages.error !== null) return { ok: false, box: "languages", error: languages.error };
  const salary = compensationToSave(draft.salary, {
    ...stored.compensation,
    target_range: stored.compensation?.target_range ?? "",
    location_flexibility: where.flexibility,
  });
  if (!salary.ok) return salary;
  // An untouched list isn't sent: one pre-filled from the CV was never confirmed.
  const changed = draft.languages.changed || languages.languages !== draft.languages.value;
  return {
    ok: true,
    profile: {
      compensation: salary.compensation,
      location: where.location,
      ...(changed ? { candidate: { ...stored.candidate, languages: languages.languages } } : {}),
    },
  };
}

/** The profile page's Job preferences section, but for its job search. */
export function profileWorkSave(stored: StoredWork, draft: ProfileWorkDraft): WorkSave {
  const saved = commonSave(stored, draft);
  if (!saved.ok) return saved;
  const location = { ...saved.profile.location, timezone: draft.timezone };
  return { ok: true, profile: { ...saved.profile, location } };
}

/** `saved` with what an edit took off the worked-out list dropped, and what it put on added. */
function carried(saved: string[] | undefined, before: string[], after: string[]): string[] {
  const kept = (saved ?? []).filter((item) => !before.includes(item) || after.includes(item));
  return [...new Set([...kept, ...after.filter((item) => !before.includes(item))])];
}

/**
 * The job preferences once a setup form changes titles or places: `next` is the profile as edited,
 * `stored` as it was. Both are worked out from the profile (`deriveMatchingDefaults`), and only
 * what differs is carried over, so a choice made elsewhere stays: the work setups, or a place or a
 * word to avoid added on the profile page.
 */
export function matchingAfterEdit(stored: StoredWork, next: StoredWork): MatchingPrefs {
  const after = deriveMatchingDefaults(next);
  const saved = stored.matching;
  if (!saved) return after;
  const before = deriveMatchingDefaults(stored);
  const list = (key: "exclude_titles" | "seniority_exclusions" | "preferred_locations") =>
    carried(saved[key], before[key], after[key]);
  return {
    ...after,
    ...saved,
    role_domains: after.role_domains,
    role_nouns: after.role_nouns,
    include_titles: after.include_titles,
    exclude_titles: list("exclude_titles"),
    seniority_exclusions: list("seniority_exclusions"),
    preferred_locations: list("preferred_locations"),
  };
}

/** The profile with a job search to open and save, worked out from the résumé when none is saved. */
export function withSearch(stored: StoredWork): StoredWork & { matching: Partial<MatchingPrefs> } {
  return { ...stored, matching: stored.matching ?? deriveMatchingDefaults(stored) };
}

/** The onboarding card. `timeZone` is the browser's, for a profile with none. */
export function onboardingWorkSave(
  stored: StoredWork,
  draft: OnboardingWorkDraft,
  timeZone: string,
): WorkSave {
  const before = withSearch(stored);
  const saved = commonSave(before, draft);
  if (!saved.ok) return saved;
  const { location } = saved.profile;
  const { visa_status: _moved, ...search } = before.matching;
  return {
    ok: true,
    profile: {
      ...saved.profile,
      location: String(location.timezone ?? "").trim()
        ? location
        : { ...location, timezone: timeZone },
      matching: {
        ...search,
        preferred_locations: pickedIn(draft.where),
        work_setups: draft.where.setups,
      },
    },
  };
}
