/**
 * What the two forms that ask for work preferences send when saved: the profile page's Work section
 * and the onboarding card. Pure, so tests can run a save without a browser. Each returns the
 * `profile` part of the PATCH body, or the message to show instead of saving.
 */
import type { Compensation, LocationPrefs, MatchingPrefs } from "../../src/lib/profile-store";
import { deriveMatchingDefaults, withRelocationPlaces } from "./matching-defaults";
import { compensationToSave, type SalaryDraft } from "./salary";
import { workPrefsPatch, type FieldEdit, type WorkLanguage } from "./work-rights-options";

/** The stored profile as the forms hold it: every field may be missing. */
export interface StoredWork {
  candidate?: { location?: string; languages?: WorkLanguage[]; [key: string]: unknown };
  target_roles?: { primary?: string[]; archetypes?: Array<{ name: string }>; avoid?: string[] };
  compensation?: Partial<Compensation>;
  location?: Partial<LocationPrefs>;
  matching?: Partial<MatchingPrefs>;
}

/** The fields both forms have. */
interface WorkDraft {
  salary: FieldEdit<SalaryDraft>;
  visaStatus: string;
  countries: FieldEdit<string[]>;
  languages: FieldEdit<WorkLanguage[]>;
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
  | { ok: false; error: string };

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
  const lists = workPrefsPatch(draft.countries, draft.languages);
  return {
    ok: true,
    profile: {
      compensation: salary.compensation,
      // The city lives in Personal Info's "Location" field. The country is
      // asked here, next to the visa status: together they decide whether
      // a remote role limited to some countries rules the candidate out.
      // Onsite availability is now folded into the flexibility text
      // above, so clear the old separate field.
      location: {
        ...stored.location,
        timezone: draft.timezone,
        country: draft.country,
        visa_status: draft.visaStatus,
        onsite_availability: "",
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
  const lists = workPrefsPatch(draft.countries, draft.languages);
  const location = {
    ...stored.location,
    visa_status: draft.visaStatus.trim(),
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
