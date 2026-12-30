import { describe, expect, it } from "vitest";

import { deriveMatchingDefaults } from "../web/lib/matching-defaults.ts";
import { setAnswer, tickCountries } from "../web/lib/right-to-work.ts";
import { salaryDraft, type SalaryDraft } from "../web/lib/salary.ts";
import {
  matchingAfterEdit,
  onboardingWorkSave,
  openWhere,
  type OnboardingWorkDraft,
  profileWorkSave,
  type ProfileWorkDraft,
  type StoredWork,
  type WhereDraft,
  withSearch,
} from "../web/lib/work-save.ts";

const STORED = {
  candidate: { full_name: "A", languages: [{ name: "English" }] },
  compensation: {
    target_range: "€70k",
    currency: "",
    location_flexibility: "Can travel; Open to relocating to Berlin",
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

/** The questions about where they'll work as they open, with `edits` on top. */
const where = (edits: Partial<WhereDraft> = {}, stored: StoredWork = STORED): WhereDraft => ({
  ...openWhere(stored),
  ...edits,
});

/** What the profile page holds when Job preferences opens for editing, with `edits` on top. */
const page = (edits: Partial<ProfileWorkDraft> = {}): ProfileWorkDraft => ({
  salary: salary(null),
  timezone: STORED.location.timezone,
  languages: untouched,
  where: where(),
  ...edits,
});

/** What the onboarding card holds when it opens, with `edits` on top. */
const card = (edits: Partial<OnboardingWorkDraft> = {}): OnboardingWorkDraft => ({
  salary: salary(null),
  languages: untouched,
  where: where(),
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
  type Edits = {
    where?: Partial<WhereDraft>;
    languages?: ProfileWorkDraft["languages"];
    salary?: Partial<SalaryDraft>;
  };
  const both = (edits: Edits) => ({
    salary: salary(edits.salary ?? null),
    languages: edits.languages ?? untouched,
    where: where(edits.where),
  });
  const forms = {
    "the profile page": (edits: Edits) => profileWorkSave(STORED, page(both(edits))),
    "the onboarding card": (edits: Edits) =>
      onboardingWorkSave(STORED, card(both(edits)), "Asia/Tokyo"),
  };
  const ENGLISH = { value: [{ name: "English" }], changed: false };

  describe.each(Object.entries(forms))("%s", (_form, send) => {
    const sent = (edits: Edits) => {
      const saved = send(edits);
      if (!saved.ok) throw new Error(saved.error);
      return saved.profile;
    };

    it("adds a language that was typed but not added", () => {
      const profile = sent({ languages: { ...ENGLISH, text: "French, German" } });
      expect(profile.candidate?.languages).toEqual([
        { name: "English" },
        { name: "French" },
        { name: "German" },
      ]);
      expect(sent({ languages: { ...ENGLISH, text: " " } })).not.toHaveProperty("candidate");
    });

    it("adds the EU typed in Another country, though nothing else was edited", () => {
      const { location } = sent({ where: { answerText: " EU " } });
      expect(location.work_countries).toHaveLength(31);
      expect(location.sponsor_countries).toEqual([]);
    });

    it("ticks a country typed in a region's box, and says which box can't be read", () => {
      const europe = { places: { value: ["bonn", "europe"], text: "" } };
      const none = { yes: ["DE"], no: [], added: [] };
      const typed = (text: string) => ({
        where: { ...europe, answers: none, regionText: { europe: text, asia: "Narnia" } },
      });
      expect(sent(typed("France")).location.work_countries).toEqual(["DE", "FR"]);
      expect(send(typed("Canada"))).toEqual({
        ok: false,
        box: "countries",
        region: "europe",
        error: "Canada isn't in this list.",
      });
    });

    it("asks for the answer of a country typed or added without one", () => {
      const stopped = (error: string) => ({ ok: false, box: "countries", error });
      // Its row isn't there yet, so the message names the button that brings it.
      expect(send({ where: { answerText: "Canada" } })).toEqual(
        stopped("Press Add, then answer Yes or No for Canada."),
      );
      const added = { ...where().answers, added: ["CA"] };
      expect(send({ where: { answers: added, changed: true } })).toEqual(
        stopped("Answer Yes or No for Canada, or remove it."),
      );
      // One the form asks about by itself may stay blank.
      const berlin = { places: { value: ["bonn"], text: "" }, answerText: "Germany" };
      expect(send({ where: berlin })).toMatchObject({ ok: true });
    });

    it("saves nothing when a box can't be saved, and says which", () => {
      const stops = (edits: Edits, box: string, error: string) =>
        expect(send(edits)).toEqual({ ok: false, box, error });
      stops({ where: { setups: [] } }, "setups", "Pick at least one.");
      stops(
        { where: { places: { value: [], text: "94107" } } },
        "locations",
        "Enter a city or country.",
      );
      stops(
        { where: { answerText: "Narnia" } },
        "countries",
        "We don't know that country. Pick one from the list.",
      );
      stops(
        { languages: { ...ENGLISH, text: "French, Klingon" } },
        "languages",
        "We don't know Klingon. Try its English name.",
      );
    });

    it("takes a note of 1,000 characters, and no more", () => {
      const note = "é".repeat(1000);
      expect(sent({ where: { note, changed: true } }).compensation.location_flexibility).toBe(note);
      expect(send({ where: { note: `${note}!`, changed: true } })).toEqual({
        ok: false,
        box: "note",
        error: "Keep this under 1,000 characters.",
      });
    });

    it("names the first problem down the page", () => {
      const wrong: Partial<WhereDraft>[] = [
        { setups: [] },
        { places: { value: [], text: "94107" } },
        { answerText: "Narnia" },
        { note: "x".repeat(1001), changed: true },
      ];
      const boxes = ["setups", "locations", "countries", "note", "languages", "from"];
      const rest = { languages: { ...ENGLISH, text: "Klingon" }, salary: { from: "lots" } };
      boxes.forEach((box, at) => {
        const left = Object.assign({}, ...wrong.slice(at)) as Partial<WhereDraft>;
        const { languages, ...pay } = rest;
        const edits = at < 5 ? { where: left, languages, ...pay } : pay;
        expect(send(edits)).toMatchObject({ ok: false, box });
      });
    });
  });
});

describe("the questions about where they'll work, saved", () => {
  const sent = (edits: Partial<WhereDraft>, stored: StoredWork = STORED) => {
    const saved = profileWorkSave(stored, page({ where: where(edits, stored) }));
    if (!saved.ok) throw new Error(saved.error);
    return saved.profile;
  };

  it("open with what is stored", () => {
    expect(openWhere(STORED)).toEqual({
      setups: ["remote", "hybrid", "on_site"],
      country: "Germany",
      places: { value: ["bonn"], text: "" },
      // A German citizen's 31 countries.
      answers: { yes: expect.arrayContaining(["DE", "FR", "CH"]), no: [], added: [] },
      answerText: "",
      regionText: {},
      // Berlin isn't among the places, so only these words say it.
      note: "Can travel; Open to relocating to Berlin · Citizen",
      changed: false,
    });
    expect(openWhere(null)).toEqual({
      setups: ["remote", "hybrid", "on_site"],
      country: "",
      places: { value: [], text: "" },
      answers: { yes: [], no: [], added: [] },
      answerText: "",
      regionText: {},
      note: "",
      changed: false,
    });
  });

  it("write every answer and the note together, and clear the fields these replace", () => {
    const stored = { ...STORED, location: { ...STORED.location, onsite_availability: "Tuesdays" } };
    const opened = where({}, stored);
    const answers = setAnswer(opened.answers, "US", "no");
    const { location, compensation } = sent({ answers, changed: true }, stored);
    expect(location).toEqual({
      ...STORED.location,
      visa_status: "",
      onsite_availability: "",
      work_countries: expect.arrayContaining(opened.answers.yes),
      sponsor_countries: ["US"],
    });
    expect(compensation.location_flexibility).toBe(
      "Can travel; Open to relocating to Berlin · Citizen · Tuesdays",
    );
    // Opened again, it is the same.
    const again = openWhere({ ...stored, location, compensation });
    expect(again.note).toBe(opened.note);
    expect([...again.answers.yes].sort()).toEqual([...opened.answers.yes].sort());
  });

  it("save the home country with the answer to it", () => {
    const answers = { yes: ["FR"], no: [], added: [] };
    const { location } = sent({ country: "France", answers, changed: true });
    expect(location).toMatchObject({ country: "France", work_countries: ["FR"] });
  });

  it("answer for a place still in its box", () => {
    const places = { value: ["bonn"], text: "Paris" };
    const answers = { yes: ["DE"], no: ["FR"], added: [] };
    expect(sent({ places, answers, changed: true }).location.sponsor_countries).toEqual(["FR"]);
    // Typed and nothing else: the US has no answer yet, so it is in neither list.
    const { location } = sent({ places: { value: ["bonn"], text: "New York" } });
    expect(location.sponsor_countries).toEqual([]);
    expect(location.work_countries).not.toContain("US");
  });

  describe("with no row answered", () => {
    const blank = {
      ...STORED,
      location: { ...STORED.location, visa_status: "Ask me", work_countries: [] },
    };

    it("keep the visa status deciding, and save the note", () => {
      const { location, compensation } = sent(
        { note: "Ask me · Can travel", changed: true },
        blank,
      );
      expect(location).toEqual(blank.location);
      expect(location).not.toHaveProperty("sponsor_countries");
      expect(compensation.location_flexibility).toBe("Ask me · Can travel");
    });

    it("drop the visa status with its words, since only the note shows it", () => {
      expect(sent({ note: "Can travel", changed: true }, blank).location.visa_status).toBe("");
    });

    it("save no answers for someone who took theirs away", () => {
      const canada = { ...STORED.location, visa_status: "", work_countries: ["CA"] };
      const stored = { ...STORED, location: { ...canada, country: "" }, matching: {} };
      const none = { yes: [], no: [], added: [] };
      expect(sent({ answers: none, changed: true }, stored).location).toMatchObject({
        work_countries: [],
        sponsor_countries: [],
      });
    });
  });

  it("keep a need for a visa inside a picked region when only the note changed", () => {
    const uk = {
      ...STORED,
      location: { country: "India", visa_status: "Need sponsorship in the UK" },
      matching: { ...STORED.matching, preferred_locations: ["europe"] },
    };
    expect(sent({ note: "Can travel", changed: true }, uk).location).toMatchObject({
      work_countries: [],
      sponsor_countries: ["GB"],
    });
  });

  it("leave no old words on work setups for the scorer once another is ticked", () => {
    const only = {
      ...STORED,
      compensation: { ...STORED.compensation, location_flexibility: "Remote only; can travel" },
      matching: { ...STORED.matching, work_setups: ["remote" as const] },
    };
    expect(sent({}, only).compensation.location_flexibility).toBe("Remote only; can travel");
    const { compensation, location } = sent({ setups: ["remote", "hybrid"] }, only);
    expect(compensation.location_flexibility).toBe("can travel");
    expect(location).toEqual(STORED.location);
  });

  it("move a visa status from where older profiles hold it", () => {
    const { visa_status, ...location } = STORED.location;
    const older = { ...STORED, location, matching: { ...STORED.matching, visa_status } };
    expect(sent({}, older).location.visa_status).toBe("Citizen");
  });
});

describe("profileWorkSave", () => {
  it("sends every field of the section, and the languages when they changed", () => {
    const saved = profileWorkSave(
      STORED,
      page({
        salary: salary({ to: "80,000" }),
        timezone: "Europe/Paris",
        languages: { value: [{ name: "German", level: "C1" }], changed: true, text: "" },
        where: where({
          country: "France",
          answers: { yes: ["FR"], no: ["DE"], added: [] },
          note: "Trains only",
          changed: true,
        }),
      }),
    );
    expect(saved).toEqual({
      ok: true,
      profile: {
        compensation: {
          target_range: "",
          currency: "EUR",
          location_flexibility: "Trains only",
          min_amount: 70000,
          max_amount: 80000,
          currency_code: "EUR",
          period: "year",
        },
        location: {
          country: "France",
          city: "Bonn",
          timezone: "Europe/Paris",
          visa_status: "",
          onsite_availability: "",
          work_countries: ["FR"],
          sponsor_countries: ["DE"],
        },
        candidate: { full_name: "A", languages: [{ name: "German", level: "C1" }] },
      },
    });
  });

  it("saves a first profile", () => {
    const saved = profileWorkSave({}, page({ salary: salary(null, {}), where: where({}, {}) }));
    expect(saved).toMatchObject({
      ok: true,
      profile: { compensation: { target_range: "", location_flexibility: "" } },
    });
  });
});

describe("onboardingWorkSave", () => {
  const sent = (stored: StoredWork, edits: Partial<OnboardingWorkDraft>) => {
    const saved = onboardingWorkSave(stored, card(edits), "Asia/Tokyo");
    if (!saved.ok) throw new Error(saved.error);
    return saved.profile;
  };

  it("searches the places and setups picked, and keeps the rest of the job search", () => {
    const { matching } = sent(STORED, {
      where: where({
        setups: ["hybrid"],
        places: { value: ["bonn", "Paris"], text: " Lyon " },
        changed: true,
      }),
    });
    expect(matching).toEqual({
      role_nouns: ["engineer"],
      work_setups: ["hybrid"],
      preferred_locations: ["bonn", "paris", "lyon"],
    });
  });

  it("keeps a place to move to, though its words just left the note", () => {
    const résumé = {
      target_roles: { primary: ["Backend Engineer"] },
      location: { ...STORED.location, visa_status: "", work_countries: undefined },
      compensation: {
        ...STORED.compensation,
        location_flexibility: "Remote only; Open to relocating to Berlin",
      },
    } satisfies StoredWork;
    const opened = openWhere(withSearch(résumé));
    expect(opened).toMatchObject({ setups: ["remote"], note: "" });
    expect(opened.places.value).toContain("berlin");
    const answers = tickCountries(opened.answers, ["DE"], true);
    const profile = sent(résumé, { where: { ...opened, answers, changed: true } });
    expect(profile.compensation.location_flexibility).toBe("");
    expect(profile.location.work_countries).toEqual(["DE"]);
    expect(profile.matching).toEqual(deriveMatchingDefaults(résumé));
  });

  it("drops the visa status older profiles hold in the job search", () => {
    const older = { ...STORED, matching: { ...STORED.matching, visa_status: "Citizen" } };
    expect(sent(older, { where: where({}, older) }).matching).not.toHaveProperty("visa_status");
  });

  it("fills in the time zone only when none is stored", () => {
    const zone = (timezone: string) =>
      sent({ ...STORED, location: { ...STORED.location, timezone } }, {}).location.timezone;
    expect(zone("Europe/Berlin")).toBe("Europe/Berlin");
    expect(zone(" ")).toBe("Asia/Tokyo");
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
    const opened = openWhere(stored);
    const saved = onboardingWorkSave(
      stored,
      card({ where: { ...opened, setups: ["hybrid", "on_site"] } }),
      "Europe/Berlin",
    );
    if (!saved.ok) throw new Error(saved.error);
    expect(saved.profile.matching?.preferred_locations).toEqual(["germany", "osaka"]);
    expect(saved.profile.matching?.work_setups).toEqual(["hybrid", "on_site"]);
  });
});
