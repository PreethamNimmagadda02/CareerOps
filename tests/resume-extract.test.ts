import { describe, expect, it } from "vitest";

import {
  deriveMatchingDefaults,
  normalizeCv,
  normalizeExtraction,
  normalizeProfile,
  SCHEMA_HINT,
} from "../web/lib/resume-extract.ts";
import { fillEmpty } from "../web/lib/resume-merge.ts";
import type { ExtractedProfile } from "../web/lib/resume-extract.ts";
import { eligibilityContext, judgeEligibility } from "../src/lib/eligibility.ts";
import type { Profile } from "../src/lib/profile-store.ts";

describe("fillEmpty — scalars", () => {
  it("keeps a non-empty target value over the source", () => {
    expect(fillEmpty("typed", "extracted")).toBe("typed");
  });

  it("fills an empty-string target from the source", () => {
    expect(fillEmpty("", "extracted")).toBe("extracted");
  });

  it("treats whitespace-only target as empty", () => {
    expect(fillEmpty("   ", "extracted")).toBe("extracted");
  });

  it("returns the target when source is null", () => {
    expect(fillEmpty("typed", null as unknown as string)).toBe("typed");
  });

  it("returns the source when target is null", () => {
    expect(fillEmpty(null as unknown as string, "extracted")).toBe("extracted");
  });
});

describe("fillEmpty — arrays", () => {
  it("keeps a non-empty target array verbatim (no element merge)", () => {
    expect(fillEmpty(["a"], ["b", "c"])).toEqual(["a"]);
  });

  it("uses the source array when the target array is empty", () => {
    expect(fillEmpty([], ["b", "c"])).toEqual(["b", "c"]);
  });
});

describe("fillEmpty — objects", () => {
  it("fills only the missing/empty leaf fields and preserves user data", () => {
    const target = { name: "Ada", email: "", phone: "" };
    const source = { name: "Someone Else", email: "ada@x.com", phone: "123" };
    expect(fillEmpty(target, source)).toEqual({
      name: "Ada",
      email: "ada@x.com",
      phone: "123",
    });
  });

  it("adds keys that exist only in the source", () => {
    const target = { name: "Ada" } as Record<string, unknown>;
    const source = { name: "X", github: "ada" };
    expect(fillEmpty(target, source)).toEqual({ name: "Ada", github: "ada" });
  });

  it("merges nested objects recursively", () => {
    const target = {
      candidate: { full_name: "Ada", email: "" },
      narrative: { headline: "", superpowers: [] as string[] },
    };
    const source = {
      candidate: { full_name: "Wrong", email: "ada@x.com" },
      narrative: { headline: "Engineer", superpowers: ["fast"] },
    };
    expect(fillEmpty(target, source)).toEqual({
      candidate: { full_name: "Ada", email: "ada@x.com" },
      narrative: { headline: "Engineer", superpowers: ["fast"] },
    });
  });

  it("fills a whole empty nested object from the source", () => {
    const target = { location: { country: "", city: "" } };
    const source = { location: { country: "UK", city: "London" } };
    expect(fillEmpty(target, source)).toEqual({
      location: { country: "UK", city: "London" },
    });
  });

  it("does not mutate the original target object", () => {
    const target = { name: "Ada", email: "" };
    const snapshot = { ...target };
    fillEmpty(target, { name: "X", email: "a@b.c" });
    expect(target).toEqual(snapshot);
  });
});

// ── deriveMatchingDefaults ───────────────────────────────────────────────────

type MatchingInput = Pick<ExtractedProfile, "target_roles" | "candidate" | "location">;

function makeInput(over: Partial<MatchingInput> = {}): MatchingInput {
  return {
    target_roles: { primary: [] },
    candidate: {
      full_name: "",
      email: "",
      phone: "",
      location: "",
      linkedin: "",
      portfolio_url: "",
    },
    location: { country: "", city: "", timezone: "", visa_status: "", onsite_availability: "" },
    ...over,
  };
}

describe("deriveMatchingDefaults", () => {
  it("splits a simple title into a single-word domain + noun", () => {
    const m = deriveMatchingDefaults(
      makeInput({ target_roles: { primary: ["Backend Engineer"] } }),
    );
    expect(m.role_domains).toEqual(["backend"]);
    expect(m.role_nouns).toEqual(["engineer"]);
    expect(m.include_titles).toEqual(["backend engineer"]);
  });

  it("keeps a multi-word domain phrase intact", () => {
    const m = deriveMatchingDefaults(
      makeInput({ target_roles: { primary: ["Machine Learning Engineer"] } }),
    );
    expect(m.role_domains).toEqual(["machine learning"]);
    expect(m.role_nouns).toEqual(["engineer"]);
  });

  it("falls back to include_titles only when the title has no recognized trailing noun", () => {
    const m = deriveMatchingDefaults(makeInput({ target_roles: { primary: ["Founder"] } }));
    expect(m.role_domains).toEqual([]);
    expect(m.role_nouns).toEqual([]);
    expect(m.include_titles).toEqual(["founder"]);
  });

  it("mirrors target_roles.avoid into exclude_titles and seniority_exclusions", () => {
    const m = deriveMatchingDefaults(
      makeInput({
        target_roles: {
          primary: ["Backend Engineer"],
          avoid: ["Director", "Sales"],
        },
      }),
    );
    expect(m.exclude_titles).toEqual(["director", "sales"]);
    expect(m.seniority_exclusions).toEqual(["director", "sales"]);
  });

  it("carries a wide inferred title list into include_titles, domains, and nouns", () => {
    // `primary` holds naming variants and adjacent roles, not just held titles.
    const m = deriveMatchingDefaults(
      makeInput({
        target_roles: {
          primary: [
            "Data Engineer",
            "Analytics Engineer",
            "Platform Engineer",
            "Machine Learning Engineer",
          ],
        },
      }),
    );
    expect(m.include_titles).toEqual([
      "data engineer",
      "analytics engineer",
      "platform engineer",
      "machine learning engineer",
    ]);
    expect(m.role_domains.sort()).toEqual(["analytics", "data", "machine learning", "platform"]);
    expect(m.role_nouns).toEqual(["engineer"]);
  });

  it("drops an inferred avoid keyword that collides with a target title", () => {
    // The extraction prompt forbids this overlap, but the model is not a
    // guarantee — and an overlap would veto the candidate's own roles.
    const m = deriveMatchingDefaults(
      makeInput({
        target_roles: {
          primary: ["Staff Software Engineer", "Principal Engineer"],
          avoid: ["staff", "principal", "intern", "vp"],
        },
      }),
    );
    expect(m.exclude_titles).toEqual(["intern", "vp"]);
    expect(m.include_titles).toContain("staff software engineer");
  });

  it("derives preferred locations from candidate.location, city, and country", () => {
    const m = deriveMatchingDefaults(
      makeInput({
        candidate: {
          full_name: "",
          email: "",
          phone: "",
          location: "Bengaluru, Karnataka, India",
          linkedin: "",
          portfolio_url: "",
        },
        location: {
          country: "India",
          city: "Bengaluru",
          timezone: "",
          visa_status: "",
          onsite_availability: "",
        },
      }),
    );
    expect(m.preferred_locations).toEqual(["bengaluru", "karnataka", "india"]);
  });

  it("welcomes remote work unless the résumé says otherwise", () => {
    expect(deriveMatchingDefaults(makeInput()).work_setups).toEqual([
      "remote",
      "hybrid",
      "on_site",
    ]);
    const says = (location_flexibility: string) =>
      deriveMatchingDefaults({ compensation: { location_flexibility } });
    expect(says("Remote only").work_setups).toEqual(["remote"]);
    expect(says("No remote work").work_setups).toEqual(["hybrid", "on_site"]);
  });

  it("adds places the résumé names without a word about moving", () => {
    const { preferred_locations } = deriveMatchingDefaults({
      location: { country: "India", city: "Mumbai" },
      compensation: { location_flexibility: "Dubai or Abu Dhabi" },
    });
    expect(preferred_locations).toEqual(expect.arrayContaining(["mumbai", "dubai", "abu dhabi"]));
  });

  it("never invents exclusions or a seniority ceiling", () => {
    const m = deriveMatchingDefaults(
      makeInput({ target_roles: { primary: ["Senior Backend Engineer"] } }),
    );
    expect(m.exclude_titles).toEqual([]);
    expect(m.strong_titles).toEqual([]);
    expect(m.seniority_exclusions).toEqual([]);
    expect(m.eligible_locations).toEqual([]);
  });

  it("returns a fully-formed object with empty lists when there is no signal at all", () => {
    const m = deriveMatchingDefaults(makeInput());
    expect(m).toEqual({
      role_domains: [],
      role_nouns: [],
      include_titles: [],
      exclude_titles: [],
      strong_titles: [],
      seniority_exclusions: [],
      preferred_locations: [],
      work_setups: ["remote", "hybrid", "on_site"],
      eligible_locations: [],
    });
  });
});

// ── normalizeProfile ─────────────────────────────────────────────────────────

describe("normalizeProfile — consistency & coercion", () => {
  it("returns a fully-formed object from empty/garbage input", () => {
    const p = normalizeProfile(null);
    expect(p.candidate.full_name).toBe("");
    expect(p.target_roles.primary).toEqual([]);
    expect(p.narrative.headline).toBe("");
    expect(p.compensation.currency).toBe("");
    expect(p.location.city).toBe("");
  });

  it("trims and collapses whitespace on scalar fields", () => {
    const p = normalizeProfile({ candidate: { full_name: "  Ada   Lovelace \n" } });
    expect(p.candidate.full_name).toBe("Ada Lovelace");
  });

  it("keeps only valid emails and lowercases them", () => {
    expect(normalizeProfile({ candidate: { email: "ADA@X.COM" } }).candidate.email).toBe(
      "ada@x.com",
    );
    expect(normalizeProfile({ candidate: { email: "not-an-email" } }).candidate.email).toBe("");
  });

  it("adds https:// to bare domains but leaves handles and full URLs alone", () => {
    const c = normalizeProfile({
      candidate: {
        linkedin: "linkedin.com/in/ada",
        portfolio_url: "https://ada.dev",
      },
    }).candidate;
    expect(c.linkedin).toBe("https://linkedin.com/in/ada");
    expect(c.portfolio_url).toBe("https://ada.dev");
    expect(normalizeProfile({ candidate: { linkedin: "@ada" } }).candidate.linkedin).toBe("ada");
  });

  it("shows the model what goes in the lists it works out, never empty ones it can copy back", () => {
    const shape = JSON.parse(SCHEMA_HINT);
    expect(shape.profile.target_roles.primary.length).toBeGreaterThan(0);
    expect(shape.profile.target_roles.avoid.length).toBeGreaterThan(0);
    expect(shape.profile.narrative.headline).not.toBe("");
    // Copied back as it is, the shape says nothing about the person.
    const copied = normalizeExtraction(shape);
    expect(copied).toEqual(normalizeExtraction({}));
    expect(JSON.stringify(copied)).not.toContain("<");
  });

  it("reads one home country from the address and the country beside it", () => {
    const country = (location: string, said: string) =>
      normalizeProfile({ candidate: { location }, location: { country: said } }).location.country;
    expect(country("Berlin, Germany", "India")).toBe("Germany");
    expect(country("Birmingham", "United States")).toBe("United States");
    expect(country("Pune", "")).toBe("India");
    expect(country("", "")).toBe("");
  });

  it("keeps text that only has angle brackets in it", () => {
    const p = normalizeProfile({ narrative: { headline: "C++ <templates> engineer" } });
    expect(p.narrative.headline).toBe("C++ <templates> engineer");
  });

  it("coerces target_roles.primary from a delimited string and dedupes", () => {
    const p = normalizeProfile({
      target_roles: { primary: "Backend Engineer, Backend Engineer; Platform Engineer" },
    });
    expect(p.target_roles.primary).toEqual(["Backend Engineer", "Platform Engineer"]);
  });

  it("coerces target_roles.avoid from a delimited string and dedupes", () => {
    const p = normalizeProfile({
      target_roles: { avoid: "Sales, Recruiter; Recruiter" },
    });
    expect(p.target_roles.avoid).toEqual(["Sales", "Recruiter"]);
  });

  it("defaults target_roles.avoid to an empty array when absent", () => {
    const p = normalizeProfile({ target_roles: { primary: ["Backend Engineer"] } });
    expect(p.target_roles.avoid).toEqual([]);
  });

  it("works the levels to avoid out from the dates, whatever the model says", () => {
    const { target_roles, matching } = normalizeExtraction(
      {
        profile: { target_roles: { primary: ["Data Engineer"], avoid: ["senior", "sales"] } },
        cv: {
          experience: [{ company: "A", role: "Data Engineer", period: "Jan 2020 - Dec 2025" }],
        },
      },
      new Date("2026-12-28"),
    ).profile;
    expect(target_roles.avoid).toEqual(expect.arrayContaining(["sales", "junior", "intern"]));
    expect(target_roles.avoid).not.toContain("senior");
    expect(matching?.exclude_titles).toEqual(expect.arrayContaining(["sales", "junior"]));
  });

  it("never lets the model's matching guess through — matching is always derived", () => {
    const p = normalizeExtraction({
      profile: {
        target_roles: { primary: ["Backend Engineer"] },
        matching: { include_titles: ["hacked"], work_setups: ["hybrid", "on_site"] },
      },
    }).profile;
    expect(p.matching?.include_titles).toEqual(["backend engineer"]);
    expect(p.matching?.work_setups).toEqual(["remote", "hybrid", "on_site"]);
  });
});

// ── normalizeCv ──────────────────────────────────────────────────────────────

describe("normalizeCv — consistency & coercion", () => {
  it("returns all sections as arrays even from empty input", () => {
    const cv = normalizeCv(undefined);
    expect(cv).toEqual({
      summary: "",
      skills: [],
      experience: [],
      education: [],
      certifications: [],
      projects: [],
      languages: [],
    });
  });

  it("folds a flat string skills list into a single group and dedupes", () => {
    const cv = normalizeCv({ skills: ["Go", "Go", "TypeScript"] });
    expect(cv.skills).toEqual([{ category: "Skills", items: ["Go", "TypeScript"] }]);
  });

  it("keeps grouped skills and cleans their items", () => {
    const cv = normalizeCv({
      skills: [{ category: " Languages ", items: ["Go ", " Go", "Rust"] }],
    });
    expect(cv.skills).toEqual([{ category: "Languages", items: ["Go", "Rust"] }]);
  });

  it("coerces highlights from a bulleted string and drops empty experience rows", () => {
    const cv = normalizeCv({
      experience: [
        { company: "Acme", role: "Engineer", highlights: "Shipped X\u2022Led Y" },
        { company: "", role: "" },
      ],
    });
    expect(cv.experience).toHaveLength(1);
    expect(cv.experience[0].highlights).toEqual(["Shipped X", "Led Y"]);
  });

  it("extracts education, certifications, projects and languages, dropping empty entries", () => {
    const cv = normalizeCv({
      education: [
        { school: "MIT", degree: "BSc", field_of_study: "CS", year: "2018" },
        { institution: "" },
      ],
      certifications: [{ name: "AWS SA", authority: "Amazon", date: "2022" }, { name: "" }],
      projects: [{ title: "Widget", link: "widget.io", bullets: ["Fast"] }],
      languages: ["English", { name: "French", level: "Fluent" }],
    });
    expect(cv.education).toEqual([
      { institution: "MIT", degree: "BSc", field: "CS", period: "2018", details: "" },
    ]);
    expect(cv.certifications).toEqual([{ name: "AWS SA", issuer: "Amazon", year: "2022" }]);
    expect(cv.projects).toEqual([
      { name: "Widget", description: "", url: "https://widget.io", highlights: ["Fast"] },
    ]);
    expect(cv.languages).toEqual([
      { language: "English", proficiency: "" },
      { language: "French", proficiency: "Fluent" },
    ]);
  });
});

describe("work countries and languages from a résumé", () => {
  it("turns stated citizenship and residence into work countries", () => {
    const p = normalizeProfile({
      location: { citizenship: ["Indian"], permanent_residence: ["Canada"] },
    });
    expect(p.location.work_countries).toEqual(["CA", "IN"]);
  });

  it.each<[string, "citizenship" | "permanent_residence", string[]]>([
    ["Indian citizen", "citizenship", ["IN"]],
    ["Canadian PR", "permanent_residence", ["CA"]],
    ["Green card", "permanent_residence", ["US"]],
    ["US citizen", "citizenship", ["US"]],
    ["Indian", "citizenship", ["IN"]],
    ["Canada", "permanent_residence", ["CA"]],
    ["Martian", "citizenship", []],
    ["Martian citizen", "citizenship", []],
  ])("reads %j under %s as %j", (entry, field, expected) => {
    const p = normalizeProfile({ location: { [field]: [entry] } });
    expect(p.location.work_countries).toEqual(expected);
  });

  it('reads "EU passport" as the countries a citizen of the EU can work in', () => {
    const { work_countries } = normalizeProfile({
      location: { citizenship: ["EU passport"] },
    }).location;
    expect(work_countries).toEqual(expect.arrayContaining(["DE", "FR", "IE", "NL"]));
    expect(work_countries).not.toContain("GB");
    expect(work_countries).toEqual([...work_countries].sort());
  });

  it("reads the prompt's own example phrases together, once each", () => {
    const { work_countries } = normalizeProfile({
      location: {
        citizenship: ["Indian citizen", "India"],
        permanent_residence: ["Canadian PR", "Green card"],
      },
    }).location;
    expect(work_countries).toEqual(["CA", "IN", "US"]);
  });

  it("leaves work countries empty when the résumé says nothing or something unreadable", () => {
    expect(normalizeProfile({}).location.work_countries).toEqual([]);
    expect(
      normalizeProfile({ location: { citizenship: ["Martian"] } }).location.work_countries,
    ).toEqual([]);
  });

  it("copies the résumé's languages into the profile", () => {
    const { profile } = normalizeExtraction({
      cv: { languages: [{ language: "Hindi", proficiency: "Native" }, "English"] },
    });
    expect(profile.candidate.languages).toEqual([
      { name: "Hindi", level: "Native" },
      { name: "English", level: "" },
    ]);
  });

  it("has no languages when the résumé lists none", () => {
    expect(normalizeExtraction({}).profile.candidate.languages).toEqual([]);
    expect(normalizeProfile({}).candidate.languages).toEqual([]);
  });

  it("keeps work countries the user already saved", () => {
    const merged = fillEmpty(
      { location: { work_countries: ["GB"] } },
      { location: { work_countries: ["IN"] } },
    );
    expect(merged.location.work_countries).toEqual(["GB"]);
  });

  it("fills work countries the user hasn't set", () => {
    const merged = fillEmpty(
      { location: { work_countries: [] as string[] } },
      { location: { work_countries: ["IN"] } },
    );
    expect(merged.location.work_countries).toEqual(["IN"]);
  });

  it("asks the model for citizenship and residence", () => {
    expect(SCHEMA_HINT).toContain('"citizenship": []');
    expect(SCHEMA_HINT).toContain('"permanent_residence": []');
  });
});

describe("final review I3: the language the résumé is written in", () => {
  it("asks the model which language the résumé itself is written in", () => {
    expect(SCHEMA_HINT).toContain('"resume_language": ""');
    expect(() => JSON.parse(SCHEMA_HINT)).not.toThrow();
  });

  it("adds it to the profile's languages when the résumé's list lacks it", () => {
    const { profile, cv } = normalizeExtraction({
      resume_language: "English",
      cv: { languages: [{ language: "Spanish", proficiency: "Conversational" }] },
    });
    expect(profile.candidate.languages).toEqual([
      { name: "Spanish", level: "Conversational" },
      { name: "English", level: "" },
    ]);
    // The CV's own list stays what the résumé says.
    expect(cv.languages).toEqual([{ language: "Spanish", proficiency: "Conversational" }]);
  });

  it("names a language given by its code in English", () => {
    const { profile } = normalizeExtraction({
      resume_language: "de",
      cv: { languages: ["English"] },
    });
    expect(profile.candidate.languages).toEqual([
      { name: "English", level: "" },
      { name: "German", level: "" },
    ]);
  });

  it.each([
    ["English", [{ language: "English", proficiency: "Native" }]],
    ["english", ["ENGLISH (fluent)"]],
    ["EN", ["English"]],
    ["English", ["Hindi, English"]],
    ["English", ["Hindi & English"]],
  ])("adds nothing when %j is already listed in %j", (written, languages) => {
    const { profile } = normalizeExtraction({ resume_language: written, cv: { languages } });
    expect(profile.candidate.languages).toHaveLength(languages.length);
  });

  it.each(["", "Martian", "  ", 42, null])("adds nothing for %j", (written) => {
    const { profile } = normalizeExtraction({
      resume_language: written,
      cv: { languages: ["Spanish"] },
    });
    expect(profile.candidate.languages).toEqual([{ name: "Spanish", level: "" }]);
  });

  it("adds it when the résumé lists no languages at all", () => {
    const { profile, cv } = normalizeExtraction({ resume_language: "English" });
    expect(profile.candidate.languages).toEqual([{ name: "English", level: "" }]);
    expect(cv.languages).toEqual([]);
    expect(
      normalizeExtraction({ resume_language: "German", cv: { languages: [] } }).profile.candidate
        .languages,
    ).toEqual([{ name: "German", level: "" }]);
  });

  it("adds each language when the model names more than one (re-review minor 6)", () => {
    const { profile } = normalizeExtraction({
      resume_language: "English and Spanish",
      cv: { languages: [{ language: "Spanish", proficiency: "Native" }] },
    });
    expect(profile.candidate.languages).toEqual([
      { name: "Spanish", level: "Native" },
      { name: "English", level: "" },
    ]);
    expect(
      normalizeExtraction({ resume_language: "English / Spanish, english" }).profile.candidate
        .languages,
    ).toEqual([
      { name: "English", level: "" },
      { name: "Spanish", level: "" },
    ]);
  });

  it("a US citizen whose English résumé lists only Spanish passes an English-only job", () => {
    const { profile } = normalizeExtraction({
      resume_language: "English",
      cv: { languages: [{ language: "Spanish", proficiency: "Conversational" }] },
    });
    const saved = {
      location: { country: "United States", visa_status: "US citizen" },
      candidate: { languages: profile.candidate.languages },
    } as unknown as Profile;
    const quote = "Excellent written and spoken English";
    const verdict = judgeEligibility(
      {
        sponsorship: { value: "no", quote: "We can't sponsor visas" },
        workAuthorization: { value: [], quote: null },
        minYears: { value: null, quote: null },
        clearance: { value: false, quote: null },
        remoteScope: { value: "not_remote", quote: null },
        languages: { value: ["English"], quote },
      },
      eligibilityContext(saved),
      "Austin, TX",
    );
    expect(verdict).toEqual({ status: "ok", reasons: [] });
  });
});
