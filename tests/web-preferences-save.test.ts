import { describe, expect, it } from "vitest";

import { buildMatchingPrefs } from "../web/lib/matching-defaults.ts";
import {
  openRolesAndPlaces,
  type PreferencesDraft,
  preferencesSave,
  removedJobsNote,
} from "../web/lib/preferences-save.ts";
import { sectionForHash, SECTION_NAV } from "../web/lib/profile-sections.ts";
import { salaryDraft } from "../web/lib/salary.ts";
import type { StoredWork } from "../web/lib/work-save.ts";

const STORED = {
  candidate: { full_name: "A", languages: [{ name: "English" }] },
  compensation: { target_range: "€70k", currency: "", location_flexibility: "Remote-first" },
  location: {
    country: "Germany",
    city: "Bonn",
    timezone: "Europe/Berlin",
    visa_status: "Citizen",
    onsite_availability: "",
    work_countries: ["DE"],
  },
  // Lists a rebuild from the titles alone would not give back.
  matching: {
    role_domains: ["data", "analytics"],
    role_nouns: ["engineer"],
    include_titles: ["data engineer"],
    exclude_titles: ["sales"],
    strong_titles: ["data engineer"],
    seniority_exclusions: ["principal"],
    preferred_locations: ["berlin"],
    work_setups: ["hybrid", "on_site"],
    eligible_locations: ["germany"],
  },
} satisfies StoredWork;

type Edits = {
  roles?: Partial<PreferencesDraft["roles"]>;
  work?: Partial<PreferencesDraft["work"]>;
};

/** What the tab holds when it opens for editing, with `edits` on top. */
const page = (edits: Edits = {}, stored: StoredWork = STORED): PreferencesDraft => ({
  roles: { ...openRolesAndPlaces(stored.matching), ...edits.roles },
  work: {
    salary: { value: salaryDraft(stored.compensation, "DE", "EUR"), changed: false },
    flexibility: stored.compensation?.location_flexibility ?? "",
    timezone: stored.location?.timezone ?? "Asia/Tokyo",
    country: stored.location?.country ?? "",
    visaStatus: stored.location?.visa_status ?? "",
    countries: { value: ["DE"], changed: false, text: "" },
    languages: { value: [{ name: "English" }], changed: false, text: "" },
    ...edits.work,
  },
});

const saved = (edits: Edits, stored: StoredWork = STORED) => {
  const result = preferencesSave(stored, page(edits, stored));
  if (!result.ok) throw new Error(result.error);
  return result.profile;
};

describe("openRolesAndPlaces", () => {
  it("shows both avoid lists as one, each word once", () => {
    expect(
      openRolesAndPlaces({
        ...STORED.matching,
        exclude_titles: ["sales", "senior"],
        seniority_exclusions: ["senior", "staff"],
      }),
    ).toEqual({
      titles: ["data engineer"],
      avoid: ["sales", "senior", "staff"],
      setups: ["hybrid", "on_site"],
      locations: { value: ["berlin"], text: "" },
    });
  });

  it("starts empty, with remote work allowed, for someone who set none", () => {
    expect(openRolesAndPlaces(undefined)).toEqual({
      titles: [],
      avoid: [],
      setups: ["remote", "hybrid", "on_site"],
      locations: { value: [], text: "" },
    });
  });
});

describe("preferencesSave", () => {
  it("leaves the job search as it is when only the rest changed", () => {
    const profile = saved({ work: { visaStatus: "EU citizen" } });
    expect(profile.location.visa_status).toBe("EU citizen");
    // Sending it would rebuild the lists from the titles, and change which jobs match.
    expect(profile).not.toHaveProperty("matching");
    // Nor does a blank left in the box count as a change.
    const blank = { locations: { value: ["berlin"], text: "  " } };
    expect(saved({ roles: blank })).not.toHaveProperty("matching");
  });

  it("creates no job search for someone who has none and set none", () => {
    expect(saved({ work: { visaStatus: "Citizen" } }, {})).not.toHaveProperty("matching");
  });

  it.each<[string, Edits["roles"], Partial<Parameters<typeof buildMatchingPrefs>[0]>]>([
    [
      "a title",
      { titles: ["Data Engineer", "ML Engineer"] },
      { titles: ["Data Engineer", "ML Engineer"] },
    ],
    ["a role to avoid", { avoid: ["sales"] }, { avoid: ["sales"] }],
    ["the work setup", { setups: ["remote", "hybrid"] }, { setups: ["remote", "hybrid"] }],
    [
      "a place",
      { locations: { value: ["berlin", "Paris"], text: "" } },
      { locations: ["berlin", "Paris"] },
    ],
    [
      "a place typed but not added",
      { locations: { value: ["berlin"], text: "Paris" } },
      { locations: ["berlin", "Paris"] },
    ],
  ])("sends the job search when %s changed, with the rest", (_what, roles, built) => {
    const profile = saved({ roles, work: { country: "France" } });
    expect(profile.matching).toEqual(
      buildMatchingPrefs({
        titles: ["data engineer"],
        avoid: ["sales", "principal"],
        setups: ["hybrid", "on_site"],
        locations: ["berlin"],
        // Kept, though no box shows them any more.
        eligibleLocations: ["germany"],
        ...built,
      }),
    );
    expect(profile.location.country).toBe("France");
    expect(profile.compensation).toEqual(STORED.compensation);
  });

  it("saves nothing while no work setup is ticked", () => {
    expect(preferencesSave(STORED, page({ roles: { setups: [] } }))).toEqual({
      ok: false,
      box: "setups",
      error: "Pick at least one.",
    });
  });

  it("saves nothing while a box is wrong, and names the first one down the page", () => {
    const roles = { titles: ["Nurse"], locations: { value: [], text: "94107" } };
    const countries = { value: ["DE"], changed: false, text: "Narnia" };
    const languages = { value: [], changed: false, text: "Klingon" };
    const salary = {
      value: { ...salaryDraft(STORED.compensation, "DE", "EUR"), from: "lots" },
      changed: true,
    };
    const stops = (edits: Edits) => preferencesSave(STORED, page(edits));
    expect(stops({ roles, work: { countries, languages, salary } })).toEqual({
      ok: false,
      box: "locations",
      error: "Enter a city or country.",
    });
    expect(stops({ work: { countries, languages, salary } })).toMatchObject({ box: "countries" });
    expect(stops({ work: { languages, salary } })).toMatchObject({ box: "languages" });
    expect(stops({ work: { salary } })).toMatchObject({ ok: false, box: "from" });
  });
});

describe("links to a section", () => {
  it("opens every section by its own link", () => {
    for (const { id } of SECTION_NAV) expect(sectionForHash(`#${id}`)).toBe(id);
  });

  it("opens Job preferences for a link to either section it replaced", () => {
    expect(sectionForHash("#section-matching")).toBe("section-preferences");
    expect(sectionForHash("#section-work")).toBe("section-preferences");
  });

  it("opens nothing for any other link", () => {
    for (const hash of ["", "#", "#section-nope", "#constructor"]) {
      expect(sectionForHash(hash), hash).toBeNull();
    }
  });
});

describe("what the Saved message adds when jobs were removed", () => {
  it("says how many scanned jobs went", () => {
    expect(removedJobsNote(1)).toBe(" Removed 1 scanned job that no longer fits.");
    expect(removedJobsNote(165)).toBe(" Removed 165 scanned jobs that no longer fit.");
  });

  it("adds nothing when none went, or the answer carries no count", () => {
    for (const none of [0, -1, 1.5, undefined, null, "3", Number.NaN]) {
      expect(removedJobsNote(none), String(none)).toBe("");
    }
  });
});
