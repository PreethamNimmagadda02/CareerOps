import { describe, expect, it } from "vitest";

import type { Profile } from "../src/lib/profile-store.js";
import { workRights } from "../src/lib/work-rights.js";
import { salaryDraft, type SalaryDraft } from "../web/lib/salary.ts";
import { deriveMatchingDefaults } from "../web/lib/matching-defaults.ts";
import {
  matchingAfterEdit,
  onboardingWorkSave,
  profileWorkSave,
  type OnboardingWorkDraft,
  type ProfileWorkDraft,
  type StoredWork,
} from "../web/lib/work-save.ts";
import {
  type FieldEdit,
  savedWorkCountries,
  withCodes,
  workCountrySources,
} from "../web/lib/work-rights-options.ts";

const STORED = {
  candidate: { full_name: "A", languages: [{ name: "English" }] },
  compensation: {
    target_range: "€70k",
    currency: "",
    location_flexibility: "Remote; Open to relocating to Berlin",
  },
  location: {
    country: "Germany",
    city: "Bonn",
    timezone: "Europe/Berlin",
    visa_status: "Citizen",
    onsite_availability: "",
    work_countries: ["DE"],
  },
  matching: {
    preferred_locations: ["bonn"],
    role_nouns: ["engineer"],
    work_setups: ["remote", "hybrid", "on_site"],
  },
} satisfies StoredWork;

const salary = (edits: Partial<SalaryDraft> | null, stored: StoredWork = STORED) => ({
  value: { ...salaryDraft(stored.compensation, "DE", "EUR"), ...edits },
  changed: edits !== null,
});
const untouched = { value: [], changed: false, text: "" };

/** What the profile page holds when Job preferences opens for editing, with `edits` on top. */
const page = (edits: Partial<ProfileWorkDraft> = {}): ProfileWorkDraft => ({
  salary: salary(null),
  flexibility: STORED.compensation.location_flexibility,
  timezone: STORED.location.timezone,
  country: STORED.location.country,
  visaStatus: STORED.location.visa_status,
  countries: untouched,
  languages: untouched,
  ...edits,
});

/** What the onboarding card holds when it opens, with `edits` on top. */
const card = (edits: Partial<OnboardingWorkDraft> = {}): OnboardingWorkDraft => ({
  salary: salary(null),
  relocate: "Berlin",
  setups: ["remote", "hybrid", "on_site"],
  visaStatus: STORED.location.visa_status,
  countries: untouched,
  languages: untouched,
  ...edits,
});

const FORMS = {
  "the profile page": (edits: Partial<SalaryDraft> | null) =>
    profileWorkSave(STORED, page({ salary: salary(edits) })),
  "the onboarding card": (edits: Partial<SalaryDraft> | null) =>
    onboardingWorkSave(STORED, card({ salary: salary(edits) }), "Asia/Tokyo"),
};

describe.each(Object.entries(FORMS))("what %s saves", (_form, send) => {
  const pay = (edits: Partial<SalaryDraft> | null) => {
    const saved = send(edits);
    if (!saved.ok) throw new Error(saved.error);
    return saved.profile.compensation;
  };

  it("changes nothing when nothing was touched", () => {
    const saved = send(null);
    if (!saved.ok) throw new Error(saved.error);
    expect(saved.profile.compensation).toEqual(STORED.compensation);
    expect(saved.profile.location).toEqual(STORED.location);
    // Lists the user didn't change aren't sent.
    expect(saved.profile).not.toHaveProperty("candidate");
  });

  it("saves a changed amount, and drops the old text it replaces", () => {
    expect(pay({ from: "90,000" })).toEqual({
      ...STORED.compensation,
      target_range: "",
      currency: "EUR",
      min_amount: 90000,
      currency_code: "EUR",
      period: "year",
    });
  });

  it("clears the salary, the old text included", () => {
    expect(pay({ from: "", to: "" })).toEqual({
      ...STORED.compensation,
      target_range: "",
      currency: "EUR",
    });
  });

  it("saves a currency-only change", () => {
    expect(pay({ currency: "CHF" })).toEqual({
      ...STORED.compensation,
      target_range: "",
      currency: "CHF",
      min_amount: 70000,
      currency_code: "CHF",
      period: "year",
    });
  });

  it("says what to fix instead of saving", () => {
    expect(send({ from: "$120k" })).toEqual({
      ok: false,
      box: "from",
      error: "Put the currency in the Currency box, not with the amount.",
    });
  });
});

describe("text left in a box", () => {
  type Lists = Partial<Pick<OnboardingWorkDraft, "countries" | "languages" | "visaStatus">>;
  const forms = {
    "the profile page": (lists: Lists, amounts: Partial<SalaryDraft> | null = null) =>
      profileWorkSave(STORED, page({ salary: salary(amounts), ...lists })),
    "the onboarding card": (lists: Lists, amounts: Partial<SalaryDraft> | null = null) =>
      onboardingWorkSave(STORED, card({ salary: salary(amounts), ...lists }), "Asia/Tokyo"),
  };
  const DE = { value: ["DE"], changed: false };
  const ENGLISH = { value: [{ name: "English" }], changed: false };

  describe.each(Object.entries(forms))("%s", (_form, send) => {
    const sent = (lists: Lists) => {
      const saved = send(lists);
      if (!saved.ok) throw new Error(saved.error);
      return saved.profile;
    };

    it("adds a country or a language that was typed but not added", () => {
      const profile = sent({
        countries: { ...DE, text: " canada " },
        languages: { ...ENGLISH, text: "French, German" },
      });
      expect(profile.location.work_countries).toEqual(["DE", "CA"]);
      expect(profile.candidate?.languages).toEqual([
        { name: "English" },
        { name: "French" },
        { name: "German" },
      ]);
    });

    it("sends no list for text that adds nothing", () => {
      const nothing = {
        countries: { ...DE, text: "Germany" },
        languages: { ...ENGLISH, text: " " },
      };
      expect(sent(nothing).location).toEqual(STORED.location);
      expect(sent(nothing)).not.toHaveProperty("candidate");
    });

    it("stores a country the user names though the visa status gives it too", () => {
      const both = sent({ visaStatus: "Indian citizen", countries: { ...DE, text: "India" } });
      expect(both.location.work_countries).toEqual(["DE", "IN"]);
    });

    it("saves nothing when the text names no country or language, and says which box", () => {
      expect(send({ countries: { ...DE, changed: true, text: "Narnia" } })).toEqual({
        ok: false,
        box: "countries",
        error: "We don't know that country. Pick one from the list.",
      });
      expect(send({ languages: { ...ENGLISH, text: "French, Klingon" } })).toEqual({
        ok: false,
        box: "languages",
        error: "We don't know Klingon. Try its English name.",
      });
    });
  });

  it("names the first problem down the page", () => {
    const lists = {
      countries: { ...DE, text: "Narnia" },
      languages: { ...ENGLISH, text: "Klingon" },
    };
    // Both forms ask for the countries, then the languages, then the salary.
    for (const send of Object.values(forms)) {
      expect(send(lists, { from: "lots" })).toMatchObject({ box: "countries" });
      expect(send({ languages: lists.languages }, { from: "lots" })).toMatchObject({
        box: "languages",
      });
    }
  });
});

describe("profileWorkSave", () => {
  it("sends every field of the section, and the lists the user changed", () => {
    const saved = profileWorkSave(
      { ...STORED, location: { ...STORED.location, onsite_availability: "Hybrid" } },
      page({
        salary: salary({ to: "80,000" }),
        flexibility: "Remote · Hybrid",
        timezone: "Europe/Paris",
        country: "France",
        visaStatus: "EU citizen",
        countries: { value: ["DE", "FR"], changed: true, text: "" },
        languages: { value: [{ name: "German", level: "C1" }], changed: true, text: "" },
      }),
    );
    expect(saved).toEqual({
      ok: true,
      profile: {
        compensation: {
          target_range: "",
          currency: "EUR",
          location_flexibility: "Remote · Hybrid",
          min_amount: 70000,
          max_amount: 80000,
          currency_code: "EUR",
          period: "year",
        },
        location: {
          country: "France",
          city: "Bonn",
          timezone: "Europe/Paris",
          visa_status: "EU citizen",
          onsite_availability: "",
          work_countries: ["DE", "FR"],
        },
        candidate: { full_name: "A", languages: [{ name: "German", level: "C1" }] },
      },
    });
  });

  it("saves a first profile", () => {
    const saved = profileWorkSave({}, page({ salary: salary(null, {}) }));
    expect(saved).toMatchObject({
      ok: true,
      profile: { compensation: { target_range: "" } },
    });
  });
});

describe("onboardingWorkSave", () => {
  it("changes only the relocation clause, and searches the new places", () => {
    const saved = onboardingWorkSave(
      STORED,
      card({
        relocate: "Paris; Lyon",
        visaStatus: " EU citizen ",
        countries: { value: ["DE", "FR"], changed: true, text: "" },
        languages: { value: [{ name: "French" }], changed: true, text: "" },
      }),
      "Asia/Tokyo",
    );
    if (!saved.ok) throw new Error(saved.error);
    const { compensation, location, candidate, matching } = saved.profile;
    expect(compensation.location_flexibility).toContain("Remote");
    expect(compensation.location_flexibility).toContain("Paris, Lyon");
    expect(compensation.location_flexibility).not.toContain("Berlin");
    expect(location).toEqual({
      ...STORED.location,
      visa_status: "EU citizen",
      work_countries: ["DE", "FR"],
    });
    expect(candidate).toEqual({ full_name: "A", languages: [{ name: "French" }] });
    expect(matching).toMatchObject({
      role_nouns: ["engineer"],
      work_setups: ["remote", "hybrid", "on_site"],
    });
    const places = matching?.preferred_locations?.join(" ").toLowerCase();
    expect(places).toContain("paris");
    expect(places).not.toContain("berlin");
  });

  it("saves nothing while no work setup is ticked", () => {
    expect(onboardingWorkSave(STORED, card({ setups: [] }), "Asia/Tokyo")).toEqual({
      ok: false,
      box: "setups",
      error: "Pick at least one.",
    });
  });

  it("fills in the time zone only when none is stored, and sends no matching without any", () => {
    const zone = (timezone: string) => {
      const { matching: _matching, ...stored } = STORED;
      const saved = onboardingWorkSave(
        { ...stored, location: { ...STORED.location, timezone } },
        card(),
        "Asia/Tokyo",
      );
      if (!saved.ok) throw new Error(saved.error);
      expect(saved.profile).not.toHaveProperty("matching");
      return saved.profile.location.timezone;
    };
    expect(zone("Europe/Berlin")).toBe("Europe/Berlin");
    expect(zone(" ")).toBe("Asia/Tokyo");
  });
});

describe("the countries shown as chosen", () => {
  const nigeria = { country: "Nigeria", visa_status: "" };
  const german = { country: "Nigeria", visa_status: "German citizen" };
  const LOCATIONS = {
    "nothing but a home country": nigeria,
    "a citizenship": german,
    "a citizenship and a list": { ...german, work_countries: ["CA"] },
    "a list saved with what the visa status gives": { ...german, work_countries: ["DE", "CA"] },
    "a list that says nothing of home": { ...nigeria, work_countries: ["CA"] },
    "a visa tied to an employer": { country: "United States", visa_status: "H-1B" },
  };
  const VISA_EDITS = ["", "Indian citizen", "H-1B", "US citizen or green card"];
  const LIST_EDITS: Record<string, (codes: string[]) => string[]> = {
    "adds a country": (codes) => [...codes, "BR"],
    "clears the list": () => [],
  };
  const saves = (
    location: object,
    visaStatus: string,
    countries: FieldEdit<string[]> & { text?: string },
  ) => {
    const stored = { ...STORED, location: { ...STORED.location, work_countries: [], ...location } };
    const draft = { visaStatus, countries: { ...countries, text: countries.text ?? "" } };
    return [
      profileWorkSave(stored, page({ ...draft, country: stored.location.country })),
      onboardingWorkSave(stored, card(draft), "Asia/Tokyo"),
    ].map((saved) => {
      if (!saved.ok) throw new Error(saved.error);
      return { ...stored, ...saved.profile } as unknown as Profile;
    });
  };

  // What the field shows for a list being edited, beside the visa status and country as typed.
  const shown = (codes: string[], location: object) =>
    withCodes(codes, workCountrySources({ location } as unknown as Profile).visa);

  it.each(Object.entries(LOCATIONS))("are the ones used after a save: %s", (_, location) => {
    const list = savedWorkCountries({ location } as unknown as Profile);
    for (const visa of [location.visa_status, ...VISA_EDITS]) {
      const edits = [{ value: list, changed: false }];
      for (const edit of Object.values(LIST_EDITS))
        edits.push({ value: edit(list), changed: true });
      for (const countries of edits) {
        const onScreen = shown(countries.value, { ...location, visa_status: visa });
        for (const saved of saves(location, visa, countries)) {
          const { countries: used } = workRights(saved);
          expect([...used].sort(), `${visa} / ${countries.value}`).toEqual([...onScreen].sort());
        }
      }
    }
  });

  it("are the ones used after a save with a country still typed", () => {
    const countries = { value: ["CA"], changed: false, text: "India" };
    for (const saved of saves(german, "German citizen", countries)) {
      const used = [...workRights(saved).countries].sort();
      expect(used).toEqual([...shown(["CA", "IN"], german)].sort());
    }
  });

  it("stays unknown for someone who only gave a home country", () => {
    for (const saved of saves(nigeria, "", { value: [], changed: false })) {
      expect(workRights(saved)).toEqual({ countries: [], known: false });
    }
  });

  it("follows a changed visa status, though a country was added to the list before", () => {
    // Saving the German citizen's countries into the list would have kept them for good.
    const [saved] = saves(german, "German citizen", { value: ["CA"], changed: true });
    const [later] = saves(saved.location, "Indian citizen", { value: ["CA"], changed: false });
    expect([...workRights(later).countries].sort()).toEqual(["CA", "IN"]);
  });
});

describe("the job preferences after an edit during setup", () => {
  const résumé = {
    target_roles: { primary: ["Backend Engineer"], avoid: ["sales"] },
    candidate: { location: "Bonn, Germany" },
    location: { city: "Bonn", country: "Germany" },
    compensation: { location_flexibility: "" },
  } satisfies StoredWork;
  /** As the résumé filled them in, then changed by hand on the profile page. */
  const stored = {
    ...résumé,
    matching: {
      ...deriveMatchingDefaults(résumé),
      preferred_locations: ["germany", "osaka"], // "bonn" removed, "osaka" added
      exclude_titles: ["sales", "crypto"],
      work_setups: ["remote"],
    },
  } satisfies StoredWork;

  it("keeps remote only, and places and words set by hand, when a name or headline changes", () => {
    expect(matchingAfterEdit(stored, stored)).toEqual(stored.matching);
  });

  it("follows the titles and the city it was asked to change", () => {
    const after = matchingAfterEdit(stored, {
      ...stored,
      target_roles: { ...stored.target_roles, primary: ["Data Scientist"] },
      candidate: { location: "Köln, Germany" },
      location: { ...stored.location, city: "Köln" },
    });
    expect(after.include_titles).toEqual(["data scientist"]);
    expect(after.preferred_locations).toEqual(["germany", "osaka", "köln"]);
    expect(after.work_setups).toEqual(["remote"]);
  });

  it("drops an avoided word that is now part of a wanted title", () => {
    const after = matchingAfterEdit(stored, {
      ...stored,
      target_roles: { ...stored.target_roles, primary: ["Sales Engineer"] },
    });
    expect(after.exclude_titles).toEqual(["crypto"]);
  });

  it("works them out from the résumé when none are saved yet", () => {
    expect(matchingAfterEdit(résumé, résumé)).toEqual(deriveMatchingDefaults(résumé));
  });

  it("keeps places set by hand when the onboarding card is saved", () => {
    const saved = onboardingWorkSave(
      stored,
      card({ setups: ["hybrid", "on_site"], relocate: "Berlin" }),
      "Europe/Berlin",
    );
    if (!saved.ok) throw new Error(saved.error);
    expect(saved.profile.matching?.preferred_locations).toEqual(["germany", "osaka", "berlin"]);
    expect(saved.profile.matching?.work_setups).toEqual(["hybrid", "on_site"]);
  });
});
