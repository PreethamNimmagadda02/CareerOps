/**
 * What the two forms that ask for work preferences send when saved: the profile page's Work section
 * and the onboarding card. Pure, so tests can run a save without a browser. Each returns the
 * `profile` part of the PATCH body, or the first box down the form to fix and the message to show
 * with it. A country or language typed but not added is added first, as "Add" would.
 */
import type {
  Compensation,
  LocationPrefs,
  MatchingPrefs,
  Profile,
} from "../../src/lib/profile-store";
import { deriveMatchingDefaults, withRelocationPlaces } from "./matching-defaults";
import { compensationToSave, type SalaryBox, type SalaryDraft } from "./salary";
import {
  addCountry,
  addLanguage,
  workCountrySources,
  workPrefsPatch,
  type FieldEdit,
  type WorkLanguage,
} from "./work-rights-options";

/** The stored profile as the forms hold it: every field may be missing. */
export interface StoredWork {
  candidate?: { location?: string; languages?: WorkLanguage[]; [key: string]: unknown };
  target_roles?: { primary?: string[]; archetypes?: Array<{ name: string }>; avoid?: string[] };
  compensation?: Partial<Compensation>;
  location?: Partial<LocationPrefs>;
  matching?: Partial<MatchingPrefs>;
}

/** A chip box: its list, and what is typed in it but not added. */
interface ChipEdit<T> extends FieldEdit<T> {
  text: string;
}

/** The fields both forms have. */
interface WorkDraft {
  salary: FieldEdit<SalaryDraft>;
  visaStatus: string;
  countries: ChipEdit<string[]>;
  languages: ChipEdit<WorkLanguage[]>;
}

export interface ProfileWorkDraft extends WorkDraft {
  /** The "Salary note". */
  note: string;
  minimum: string;
  flexibility: string;
  timezone: string;
  country: string;
}

export interface OnboardingWorkDraft extends WorkDraft {
  /** Places to move to, as typed. */
  relocate: string;
}

/** What stops a save: the box to fix, and the message to show with it. */
export interface WorkProblem {
  ok: false;
  box: SalaryBox | "countries" | "languages";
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

/**
 * The lists to save (`workPrefsPatch`), each with the text left in its box added. `location` is
 * the one being saved: a country its visa status gives isn't added to the list.
 */
function listsToSave(
  stored: StoredWork,
  location: Partial<LocationPrefs>,
  draft: Pick<WorkDraft, "countries" | "languages">,
): { ok: true; lists: ReturnType<typeof workPrefsPatch> } | WorkProblem {
  const { visa } = workCountrySources({ ...stored, location } as unknown as Profile);
  const countries = addCountry(draft.countries.value, draft.countries.text, visa);
  if (countries.error !== null) return { ok: false, box: "countries", error: countries.error };
  const languages = addLanguage(draft.languages.value, draft.languages.text);
  if (languages.error !== null) return { ok: false, box: "languages", error: languages.error };
  const edited = <T>({ value, changed }: FieldEdit<T>, next: T): FieldEdit<T> => ({
    value: next,
    changed: changed || next !== value,
  });
  return {
    ok: true,
    lists: workPrefsPatch(
      edited(draft.countries, countries.codes),
      edited(draft.languages, languages.languages),
    ),
  };
}

/** Split "Berlin, Amsterdam; London" into clean place names. */
function splitPlaces(v: string): string[] {
  return v
    .split(/[,;\n]/)
    .map((x) => x.trim())
    .filter(Boolean);
}

/** The profile page's Work section. */
export function profileWorkSave(stored: StoredWork, draft: ProfileWorkDraft): WorkSave {
  const salary = compensationToSave(draft.salary, stored.compensation, {
    ...stored.compensation,
    target_range: draft.note,
    minimum: draft.minimum,
    location_flexibility: draft.flexibility,
  });
  if (!salary.ok) return salary;
  // The city lives in Personal Info's "Location" field. The country is
  // asked here, next to the visa status: together they decide whether
  // a remote role limited to some countries rules the candidate out.
  // Onsite availability is now folded into the flexibility text
  // above, so clear the old separate field.
  const location = {
    ...stored.location,
    timezone: draft.timezone,
    country: draft.country,
    visa_status: draft.visaStatus,
    onsite_availability: "",
  };
  const typed = listsToSave(stored, location, draft);
  if (!typed.ok) return typed;
  const { lists } = typed;
  return {
    ok: true,
    profile: {
      compensation: salary.compensation,
      location: {
        ...location,
        ...(lists.work_countries ? { work_countries: lists.work_countries } : {}),
      },
      ...(lists.languages
        ? { candidate: { ...stored.candidate, languages: lists.languages } }
        : {}),
    },
  };
}

/**
 * The onboarding card. It has no field for the salary note, so the note always counts as not
 * edited. `timeZone` is the browser's, for a profile with none.
 */
export function onboardingWorkSave(
  stored: StoredWork,
  draft: OnboardingWorkDraft,
  timeZone: string,
): WorkSave {
  const place = { ...stored.location, visa_status: draft.visaStatus.trim() };
  const typed = listsToSave(stored, place, draft);
  if (!typed.ok) return typed;
  const { lists } = typed;
  const salary = compensationToSave(draft.salary, stored.compensation, {
    ...stored.compensation,
    target_range: stored.compensation?.target_range ?? "",
    // Only the relocation clause changes; any other text there stays.
    location_flexibility: withRelocationPlaces(
      stored.compensation?.location_flexibility,
      splitPlaces(draft.relocate),
    ),
  });
  if (!salary.ok) return salary;
  const { compensation } = salary;
  const location = {
    ...place,
    ...(String(stored.location?.timezone ?? "").trim() ? {} : { timezone: timeZone }),
    ...(lists.work_countries ? { work_countries: lists.work_countries } : {}),
  };
  // Relocation places are scan locations too. Re-derive the locations the
  // way the résumé fields do, so a removed place stops being searched.
  const { preferred_locations } = deriveMatchingDefaults({ ...stored, location, compensation });
  return {
    ok: true,
    profile: {
      location,
      compensation,
      ...(lists.languages
        ? { candidate: { ...stored.candidate, languages: lists.languages } }
        : {}),
      ...(stored.matching ? { matching: { ...stored.matching, preferred_locations } } : {}),
    },
  };
}
