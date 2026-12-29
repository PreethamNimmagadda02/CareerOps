import { describe, expect, it } from "vitest";

import {
  cleanProfilePatch,
  validateCandidateReadiness,
  validateMatchingReadiness,
} from "../src/lib/profile-validation.js";
import type { Profile, MatchingPrefs } from "../src/lib/profile-store.js";
import type { CV } from "../src/lib/cv-store.js";

function makeProfile(over: Partial<Profile> = {}): Profile {
  return {
    candidate: {
      full_name: "Ada Lovelace",
      email: "ada@example.com",
      phone: "+1 555 0100",
      location: "London",
      linkedin: "in/ada",
      portfolio_url: "ada.dev",
    },
    target_roles: { primary: ["Backend Engineer"] },
    narrative: {
      headline: "Backend engineer who ships",
      exit_story: "",
      superpowers: [],
      proof_points: [],
    },
    compensation: { target_range: "", currency: "", location_flexibility: "" },
    location: { country: "", city: "", timezone: "", visa_status: "" },
    ...over,
  };
}

function makeCV(over: Partial<CV> = {}): CV {
  return {
    summary: "Seasoned engineer.",
    skills: [{ category: "Languages", items: ["TypeScript"] }],
    experience: [
      {
        company: "Acme",
        role: "Engineer",
        location: "Remote",
        period: "2020-2024",
        highlights: ["Shipped"],
      },
    ],
    ...over,
  };
}

describe("validateCandidateReadiness", () => {
  it("passes when profile and CV have all required data", () => {
    const r = validateCandidateReadiness(makeProfile(), makeCV());
    expect(r.ok).toBe(true);
    expect(r.missing).toEqual([]);
  });

  it("reports both records when profile and CV are null", () => {
    const r = validateCandidateReadiness(null, null);
    expect(r.ok).toBe(false);
    expect(r.missing).toContain("Your profile (not set up yet)");
    expect(r.missing).toContain("Your CV details (not set up yet)");
  });

  // The Job preferences form saves only `matching`, so a profile filled in by hand has no
  // `target_roles` at all.
  it("takes the job titles from Job preferences, with or without the résumé's own", () => {
    const matching = { include_titles: ["account executive"] } as MatchingPrefs;
    const byHand = makeProfile({ matching });
    delete (byHand as Partial<Profile>).target_roles;
    expect(validateCandidateReadiness(byHand, makeCV())).toEqual({ ok: true, missing: [] });

    const noTitles = { ...byHand, matching: { ...matching, include_titles: [] } };
    expect(validateCandidateReadiness(noTitles, makeCV()).missing).toEqual([
      "At least one job title you want (Job preferences)",
    ]);
  });

  it("flags a missing full name", () => {
    const profile = makeProfile();
    profile.candidate.full_name = "";
    const r = validateCandidateReadiness(profile, makeCV());
    expect(r.ok).toBe(false);
    expect(r.missing).toContain("Full name (Personal Info)");
  });

  it("treats whitespace-only strings as empty", () => {
    const profile = makeProfile();
    profile.candidate.full_name = "   ";
    profile.narrative.headline = "\t\n";
    const r = validateCandidateReadiness(profile, makeCV());
    expect(r.missing).toContain("Full name (Personal Info)");
    expect(r.missing).toContain("Professional headline (Career Profile)");
  });

  it("flags an empty target_roles.primary list", () => {
    const profile = makeProfile({ target_roles: { primary: [] } });
    const r = validateCandidateReadiness(profile, makeCV());
    expect(r.missing).toContain("At least one job title you want (Job preferences)");
  });

  it("accepts a CV with a summary but no experience", () => {
    const cv = makeCV({ experience: [] });
    const r = validateCandidateReadiness(makeProfile(), cv);
    expect(r.ok).toBe(true);
  });

  it("accepts a CV with experience but no summary", () => {
    const cv = makeCV({ summary: "" });
    const r = validateCandidateReadiness(makeProfile(), cv);
    expect(r.ok).toBe(true);
  });

  it("flags a CV with neither summary nor experience", () => {
    const cv = makeCV({ summary: "   ", experience: [] });
    const r = validateCandidateReadiness(makeProfile(), cv);
    expect(r.ok).toBe(false);
    expect(r.missing).toContain("A professional summary or at least one work experience");
  });

  it("flags a CV with no skills", () => {
    const cv = makeCV({ skills: [] });
    const r = validateCandidateReadiness(makeProfile(), cv);
    expect(r.missing).toContain("At least one skill");
  });

  it("accumulates every missing field across profile and CV", () => {
    const profile = makeProfile({
      candidate: {
        full_name: "",
        email: "",
        phone: "",
        location: "",
        linkedin: "",
        portfolio_url: "",
      },
      target_roles: { primary: [] },
      narrative: { headline: "", exit_story: "" },
    });
    const cv = makeCV({ summary: "", experience: [], skills: [] });
    const r = validateCandidateReadiness(profile, cv);
    expect(r.ok).toBe(false);
    expect(r.missing).toEqual([
      "Full name (Personal Info)",
      "Professional headline (Career Profile)",
      "At least one job title you want (Job preferences)",
      "A professional summary or at least one work experience",
      "At least one skill",
    ]);
  });
});

const MATCHING_OK: MatchingPrefs = {
  role_domains: ["backend"],
  role_nouns: ["engineer"],
  include_titles: [],
  exclude_titles: [],
  strong_titles: [],
  seniority_exclusions: [],
  preferred_locations: ["berlin"],
  work_setups: ["remote", "hybrid", "on_site"],
  eligible_locations: [],
};

describe("validateMatchingReadiness", () => {
  it("passes when matching prefs have role + location config", () => {
    const r = validateMatchingReadiness(makeProfile({ matching: MATCHING_OK }));
    expect(r.ok).toBe(true);
    expect(r.missing).toEqual([]);
  });

  it("reports when the profile is null", () => {
    const r = validateMatchingReadiness(null);
    expect(r.ok).toBe(false);
    expect(r.missing).toContain("Your profile (not set up yet)");
  });

  it("reports when matching is missing", () => {
    const r = validateMatchingReadiness(makeProfile({ matching: undefined }));
    expect(r.ok).toBe(false);
    expect(r.missing).toContain(
      "Job titles and locations (Job preferences section of your profile)",
    );
  });

  it("reports when no role indicator is configured", () => {
    const r = validateMatchingReadiness(
      makeProfile({
        matching: {
          ...MATCHING_OK,
          role_domains: [],
          role_nouns: [],
          include_titles: [],
        },
      }),
    );
    expect(r.ok).toBe(false);
    expect(r.missing).toContain(
      "At least one role indicator (Job preferences section — discipline keywords, role nouns, or include titles)",
    );
  });

  it("accepts include_titles alone as a role indicator", () => {
    const r = validateMatchingReadiness(
      makeProfile({
        matching: {
          ...MATCHING_OK,
          role_domains: [],
          role_nouns: [],
          include_titles: ["ai engineer"],
        },
      }),
    );
    expect(r.ok).toBe(true);
  });

  it("reports when neither preferred locations nor remote are allowed", () => {
    const r = validateMatchingReadiness(
      makeProfile({
        matching: { ...MATCHING_OK, preferred_locations: [], work_setups: ["hybrid", "on_site"] },
      }),
    );
    expect(r.ok).toBe(false);
    expect(r.missing).toContain(
      "At least one preferred location — or allow remote roles (Job preferences section)",
    );
  });

  it("accepts remote work without preferred locations", () => {
    for (const work_setups of [undefined, ["remote"], ["remote", "hybrid"]] as const) {
      const matching = {
        ...MATCHING_OK,
        preferred_locations: [],
        work_setups: work_setups?.slice(),
      };
      expect(validateMatchingReadiness(makeProfile({ matching })).ok).toBe(true);
    }
  });

  it("accumulates both role and location errors when both are missing", () => {
    const r = validateMatchingReadiness(
      makeProfile({
        matching: {
          role_domains: [],
          role_nouns: [],
          include_titles: [],
          exclude_titles: [],
          strong_titles: [],
          seniority_exclusions: [],
          preferred_locations: [],
          work_setups: ["hybrid", "on_site"],
          eligible_locations: [],
        },
      }),
    );
    expect(r.ok).toBe(false);
    expect(r.missing.length).toBe(2);
  });
});

describe("cleanProfilePatch", () => {
  it("keeps the work setups it knows, and none that would leave no way to work", () => {
    const saved = (matching: object) => cleanProfilePatch({ matching }).matching;
    expect(saved({ work_setups: ["remote", 5, "office"] })).toEqual({ work_setups: ["remote"] });
    for (const work_setups of [[], ["office"], "remote", null]) {
      expect(saved({ role_nouns: ["cook"], work_setups })).toEqual({ role_nouns: ["cook"] });
    }
    // A tab opened before the setups were a list.
    expect(saved({ remote_ok: true, remote_only: true })).toEqual({ work_setups: ["remote"] });
  });

  it("keeps only real country codes, upper-cased and once each, and leaves the country alone", () => {
    const patch = cleanProfilePatch({
      location: { country: "India", work_countries: ["in", "XX", "IN", "gb"] },
    });
    expect(patch).toEqual({ location: { country: "India", work_countries: ["IN", "GB"] } });
  });

  it("keeps names as written, folds the same language into one, and drops what isn't a language entry", () => {
    const patch = cleanProfilePatch({
      candidate: {
        full_name: "A",
        languages: [
          "Deutsch",
          { name: " English ", level: "C2" },
          { name: "German" },
          { name: "" },
          5,
        ],
      },
    });
    expect(patch).toEqual({
      candidate: {
        full_name: "A",
        languages: [{ name: "Deutsch" }, { name: "English", level: "C2" }],
      },
    });
  });

  it("folds a language the table doesn't know by its name alone", () => {
    const patch = cleanProfilePatch({
      candidate: { languages: ["Klingon", { name: " KLINGON ", level: "Fluent" }, "Élfique"] },
    });
    expect(patch).toEqual({ candidate: { languages: [{ name: "Klingon" }, { name: "Élfique" }] } });
  });

  it("drops a blank level and clips a long name and level", () => {
    const patch = cleanProfilePatch({
      candidate: {
        languages: [
          { name: "French", level: "   " },
          { name: "x".repeat(80), level: "y".repeat(80) },
        ],
      },
    }) as { candidate: { languages: Array<{ name: string; level?: string }> } };
    expect(patch.candidate.languages[0]).toEqual({ name: "French" });
    expect(patch.candidate.languages[1]?.name).toBe("x".repeat(60));
    expect(patch.candidate.languages[1]?.level).toBe("y".repeat(40));
  });

  it("drops an empty level, so the entry is just a name", () => {
    const patch = cleanProfilePatch({
      candidate: {
        languages: [
          { name: "Hindi", level: "" },
          { name: "English", level: "Native" },
        ],
      },
    });
    expect(patch).toEqual({
      candidate: { languages: [{ name: "Hindi" }, { name: "English", level: "Native" }] },
    });
  });

  it("keeps at most 20 languages", () => {
    const names = Array.from({ length: 30 }, (_, i) => `Tongue ${String.fromCharCode(97 + i)}`);
    const patch = cleanProfilePatch({ candidate: { languages: names } }) as {
      candidate: { languages: unknown[] };
    };
    expect(patch.candidate.languages).toHaveLength(20);
  });

  it("cleans the countries that need a sponsor the same way, and a yes wins over a no", () => {
    const saved = (location: object) => cleanProfilePatch({ location }).location;
    expect(saved({ work_countries: ["in"], sponsor_countries: ["de", "XX", "DE", "IN"] })).toEqual({
      work_countries: ["IN"],
      sponsor_countries: ["DE"],
    });
    // An empty list is an answer too: the form was saved with no "No" in it.
    expect(saved({ sponsor_countries: [] })).toEqual({ sponsor_countries: [] });
    expect(saved({ country: "India", sponsor_countries: "DE" })).toEqual({ country: "India" });
  });

  it("drops work_countries when it isn't a list", () => {
    const patch = cleanProfilePatch({ location: { country: "India", work_countries: "IN" } });
    expect(patch).toEqual({ location: { country: "India" } });
    expect("work_countries" in (patch.location as object)).toBe(false);
  });

  it("drops languages when it isn't a list", () => {
    const patch = cleanProfilePatch({ candidate: { full_name: "A", languages: "English" } });
    expect(patch).toEqual({ candidate: { full_name: "A" } });
  });

  it("keeps an empty list, so a user can clear their countries", () => {
    expect(cleanProfilePatch({ location: { work_countries: [] } })).toEqual({
      location: { work_countries: [] },
    });
  });

  it("comes back deep-equal when the patch has neither field", () => {
    const patch = {
      candidate: { full_name: "A", email: "a@x.com" },
      location: { country: "India", visa_status: "Citizen" },
      target_roles: { primary: ["Engineer"] },
    };
    expect(cleanProfilePatch(patch)).toEqual(patch);
  });

  it("doesn't mutate its input", () => {
    const patch = {
      candidate: { languages: ["Deutsch", { name: " English ", level: "C2" }] },
      location: { work_countries: ["in", "XX"] },
    };
    const before = structuredClone(patch);
    cleanProfilePatch(patch);
    expect(patch).toEqual(before);
  });

  const cleanedPay = (compensation: unknown) => cleanProfilePatch({ compensation }).compensation;

  it("keeps a valid salary as it is", () => {
    const compensation = {
      target_range: "",
      currency: "INR",
      location_flexibility: "Remote",
      min_amount: 3000000,
      max_amount: 4000000.5,
      currency_code: "INR",
      period: "year",
    };
    expect(cleanedPay(compensation)).toEqual(compensation);
    expect(cleanedPay({ min_amount: 0 })).toEqual({ min_amount: 0 });
  });

  it("drops a salary amount that isn't a number of zero or more", () => {
    for (const bad of [-1, Number.NaN, Infinity, "180000", null, [5], {}]) {
      const cleaned = cleanedPay({ min_amount: bad, max_amount: 200, currency: "" });
      expect(cleaned, String(bad)).toEqual({ max_amount: 200, currency: "" });
      expect("min_amount" in (cleaned as object)).toBe(false);
    }
    expect(cleanedPay({ min_amount: 100, max_amount: -5 })).toEqual({ min_amount: 100 });
  });

  it("puts the salary amounts in order", () => {
    expect(cleanedPay({ min_amount: 200, max_amount: 100 })).toEqual({
      min_amount: 100,
      max_amount: 200,
    });
  });

  it("keeps only a real currency code, in capitals, and a known pay period", () => {
    expect(cleanedPay({ currency_code: " inr ", period: "month" })).toEqual({
      currency_code: "INR",
      period: "month",
    });
    for (const [currency_code, period] of [
      ["ZZZ", "week"],
      ["EURO", "Year"],
      ["", ""],
      [5, 5],
      [null, null],
    ]) {
      expect(cleanedPay({ currency_code, period, currency: "x" })).toEqual({ currency: "x" });
    }
  });

  it("trims and clips the pay texts, and drops one that isn't text", () => {
    expect(
      cleanedPay({
        target_range: `  ${"a".repeat(3000)}`,
        currency: "c".repeat(2000),
        location_flexibility: "d".repeat(2000),
      }),
    ).toEqual({
      // Long enough that a pay note of a few paragraphs, saved before amounts, is never cut.
      target_range: "a".repeat(2000),
      currency: "c".repeat(60),
      location_flexibility: "d".repeat(1000),
    });
    expect(
      cleanedPay({
        target_range: 5,
        currency: ["USD"],
        location_flexibility: {},
      }),
    ).toEqual({});
  });

  it("leaves unknown pay fields alone", () => {
    expect(cleanedPay({ equity: { percent: 1 }, period: "week" })).toEqual({
      equity: { percent: 1 },
    });
  });

  it("drops compensation that isn't an object", () => {
    for (const compensation of [null, [], ["x"], "x", 5, undefined]) {
      const cleaned = cleanProfilePatch({ compensation, location: {} });
      expect(cleaned).toEqual({ location: {} });
      expect("compensation" in cleaned, String(compensation)).toBe(false);
    }
  });

  it("drops an amount too large for the salary reader to read back", () => {
    const max = Number.MAX_SAFE_INTEGER;
    expect(cleanedPay({ min_amount: 1, max_amount: max })).toEqual({
      min_amount: 1,
      max_amount: max,
    });
    for (const amount of [max + 1, 1e308]) {
      expect(cleanedPay({ min_amount: 1, max_amount: amount })).toEqual({ min_amount: 1 });
    }
  });

  it("doesn't mutate the compensation it is given", () => {
    const patch = {
      compensation: { min_amount: 200, max_amount: 100, currency_code: "inr", target_range: " x " },
    };
    const before = structuredClone(patch);
    cleanProfilePatch(patch);
    expect(patch).toEqual(before);
  });

  it("leaves a section that isn't an object as it is", () => {
    expect(cleanProfilePatch({ location: null, candidate: "x" })).toEqual({
      location: null,
      candidate: "x",
    });
  });
});
