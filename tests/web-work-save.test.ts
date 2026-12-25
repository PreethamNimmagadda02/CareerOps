import { describe, expect, it } from "vitest";

import { salaryDraft, type SalaryDraft } from "../web/lib/salary.ts";
import {
  onboardingWorkSave,
  profileWorkSave,
  type OnboardingWorkDraft,
  type ProfileWorkDraft,
  type StoredWork,
} from "../web/lib/work-save.ts";

const STORED = {
  candidate: { full_name: "A", languages: [{ name: "English" }] },
  compensation: {
    target_range: "€70k",
    currency: "",
    minimum: "€60k",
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
  matching: { preferred_locations: ["bonn"], role_nouns: ["engineer"], remote_ok: true },
} satisfies StoredWork;

const salary = (edits: Partial<SalaryDraft> | null, stored: StoredWork = STORED) => ({
  value: { ...salaryDraft(stored.compensation, "DE", "EUR"), ...edits },
  changed: edits !== null,
});
const untouched = { value: [], changed: false };

/** What the profile page holds when its Work section opens, with `edits` on top. */
const page = (edits: Partial<ProfileWorkDraft> = {}): ProfileWorkDraft => ({
  salary: salary(null),
  note: STORED.compensation.target_range,
  minimum: STORED.compensation.minimum,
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
      error: "Put the currency in the Currency box, not with the amount.",
    });
  });
});

describe("profileWorkSave", () => {
  it("sends every field of the section, and the lists the user changed", () => {
    const saved = profileWorkSave(
      { ...STORED, location: { ...STORED.location, onsite_availability: "Hybrid" } },
      page({
        note: "plus equity",
        minimum: "€65k",
        flexibility: "Remote · Hybrid",
        timezone: "Europe/Paris",
        country: "France",
        visaStatus: "EU citizen",
        countries: { value: ["DE", "FR"], changed: true },
        languages: { value: [{ name: "German", level: "C1" }], changed: true },
      }),
    );
    expect(saved).toEqual({
      ok: true,
      profile: {
        compensation: {
          target_range: "plus equity",
          currency: "EUR",
          minimum: "€65k",
          location_flexibility: "Remote · Hybrid",
          min_amount: 70000,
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
    const saved = profileWorkSave({}, page({ salary: salary(null, {}), note: "", minimum: "" }));
    expect(saved).toMatchObject({
      ok: true,
      profile: { compensation: { target_range: "", minimum: "" } },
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
        countries: { value: ["DE", "FR"], changed: true },
        languages: { value: [{ name: "French" }], changed: true },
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
    expect(matching).toMatchObject({ role_nouns: ["engineer"], remote_ok: true });
    const places = matching?.preferred_locations?.join(" ").toLowerCase();
    expect(places).toContain("paris");
    expect(places).not.toContain("berlin");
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
