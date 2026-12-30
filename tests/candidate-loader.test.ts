import { describe, expect, it, vi, beforeEach } from "vitest";

import { cvToMarkdown, profileToYaml, loadCandidateContext } from "../src/lib/candidate-loader.js";
import { getCV, type CV } from "../src/lib/cv-store.js";
import { getProfile, type Profile } from "../src/lib/profile-store.js";

vi.mock("../src/lib/cv-store.js", () => ({ getCV: vi.fn() }));
vi.mock("../src/lib/profile-store.js", () => ({ getProfile: vi.fn() }));
vi.mock("../src/lib/logger.js", () => ({
  log: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

const getCVMock = getCV as unknown as ReturnType<typeof vi.fn>;
const getProfileMock = getProfile as unknown as ReturnType<typeof vi.fn>;

const cv: CV = {
  summary: "Seasoned engineer.",
  skills: [{ category: "Languages", items: ["TypeScript", "Go"] }],
  experience: [
    {
      company: "Acme",
      role: "Senior Engineer",
      location: "Remote",
      period: "2020-2024",
      highlights: ["Shipped X", "Scaled Y"],
    },
  ],
};

const profile: Profile = {
  candidate: {
    full_name: "Ada Lovelace",
    email: "ada@example.com",
    phone: "+1 555 0100",
    location: "London",
    linkedin: "in/ada",
    portfolio_url: "ada.dev",
  },
  target_roles: {
    primary: ["Backend Engineer"],
  },
  narrative: {
    headline: "Backend engineer who ships",
    exit_story: "Looking for impact",
  },
  compensation: {
    target_range: "£100k",
    currency: "GBP",
    location_flexibility: "remote",
  },
  location: {
    country: "UK",
    city: "London",
    timezone: "GMT",
    visa_status: "citizen",
    onsite_availability: "hybrid",
  },
};

beforeEach(() => vi.clearAllMocks());

describe("profileToYaml for a profile filled in by hand", () => {
  // The Job preferences form saves only `matching`: no `target_roles`.
  it("gives the scoring AI the titles from Job preferences", () => {
    const { target_roles: _none, ...byHand } = profile;
    const matching = { include_titles: ["account executive"] } as Profile["matching"];
    expect(profileToYaml({ ...byHand, matching } as Profile)).toContain(
      '  primary:\n    - "account executive"',
    );
  });
});

describe("cvToMarkdown", () => {
  it("renders all sections with the candidate name heading", () => {
    const md = cvToMarkdown(cv, "Ada Lovelace");
    expect(md).toContain("# Ada Lovelace");
    expect(md).toContain("## Professional Summary");
    expect(md).toContain("Seasoned engineer.");
    expect(md).toContain("* **Languages:** TypeScript, Go");
    expect(md).toContain("### Acme");
    expect(md).toContain("**Senior Engineer** | Remote");
    expect(md).toContain("* Shipped X");
  });

  it("omits empty sections and the name heading when not provided", () => {
    const md = cvToMarkdown({
      summary: "",
      skills: [],
      experience: [],
    });
    expect(md).not.toContain("#");
    expect(md).not.toContain("Professional Summary");
  });
});

describe("profileToYaml", () => {
  it("serializes the profile", () => {
    const yaml = profileToYaml(profile);
    expect(yaml).toContain('full_name: "Ada Lovelace"');
    expect(yaml).toContain("target_roles:");
    expect(yaml).toContain('    - "Backend Engineer"');
    expect(yaml).toContain('headline: "Backend engineer who ships"');
    expect(yaml).toContain('onsite_availability: "hybrid"');
  });

  it("omits the optional onsite_availability when absent", () => {
    const slim: Profile = {
      ...profile,
      location: { ...profile.location, onsite_availability: undefined },
    };
    const yaml = profileToYaml(slim);
    expect(yaml).not.toContain("onsite_availability:");
  });

  it("writes the structured salary for the AI", () => {
    const yaml = profileToYaml({
      ...profile,
      compensation: {
        ...profile.compensation,
        min_amount: 3000000,
        max_amount: 4000000,
        currency_code: "INR",
        period: "year",
      },
    });
    expect(yaml).toContain("  min_amount: 3000000");
    expect(yaml).toContain("  max_amount: 4000000");
    expect(yaml).toContain('  currency_code: "INR"');
    expect(yaml).toContain('  period: "year"');
  });

  /** The lines of the compensation block, without its heading. */
  const payLines = (compensation: unknown) =>
    profileToYaml({ ...profile, compensation } as Profile)
      .split("\ncompensation:\n")[1]
      ?.split("\n\n")[0]
      ?.split("\n");

  it("tells the AI that stored amounts are the target, whatever text is left beside them", () => {
    for (const target_range of ["€70k + equity", "", 90000, null, undefined, ["€70k"]]) {
      const stored = {
        target_range,
        currency: "EUR",
        location_flexibility: "Remote",
        min_amount: 90000,
        currency_code: "EUR",
        period: "year",
      };
      expect(payLines(stored)).toEqual([
        "  # The target salary is min_amount to max_amount.",
        "  min_amount: 90000",
        '  currency_code: "EUR"',
        '  period: "year"',
        '  currency: "EUR"',
        '  location_flexibility: "Remote"',
      ]);
    }
  });

  it("writes the target as text when no amounts are stored", () => {
    expect(
      payLines({
        target_range: "$180k–$220k",
        currency: "USD",
        location_flexibility: "Remote",
      }),
    ).toEqual([
      '  target_range: "$180k–$220k"',
      '  currency: "USD"',
      '  location_flexibility: "Remote"',
    ]);
  });

  it("writes empty pay lines, not an error, when the stored compensation is null", () => {
    for (const compensation of [null, undefined]) {
      expect(payLines(compensation)).toEqual([
        '  target_range: ""',
        '  currency: ""',
        '  location_flexibility: ""',
      ]);
    }
  });

  it("writes a damaged currency or period nowhere, and injects no line", () => {
    const withCompensation = (extra: object) =>
      profileToYaml({
        ...profile,
        compensation: { ...profile.compensation, ...extra },
      } as Profile);

    // A code or period carrying a newline can't start a line of its own.
    const injected = withCompensation({
      min_amount: 1000,
      currency_code: '"\nfoo: bar',
      period: 'year"\nvisa_status: "citizen',
    });
    expect(injected).not.toContain("foo");
    expect(injected).not.toContain("currency_code");
    expect(injected).not.toContain("period:");
    expect(injected.split("\n").filter((l) => l.startsWith("visa_status"))).toEqual([]);
    expect(injected).toContain("  min_amount: 1000");

    // The rest of a damaged salary is dropped the same way the app drops it.
    const damaged = withCompensation({
      min_amount: -5,
      max_amount: Number.POSITIVE_INFINITY,
      currency_code: "inr",
      period: "weekly",
    });
    for (const key of ["min_amount", "max_amount", "currency_code", "period:"]) {
      expect(damaged).not.toContain(key);
    }
    expect(withCompensation({ min_amount: Number.NaN, max_amount: "5" })).not.toContain(
      "min_amount",
    );

    // One damaged field doesn't cost the valid ones.
    const partly = withCompensation({ max_amount: 90000, currency_code: "USD", period: "week" });
    expect(partly).toContain("  max_amount: 90000");
    expect(partly).toContain('  currency_code: "USD"');
    expect(partly).not.toContain("period:");
  });

  it("writes no structured lines for an older profile", () => {
    const yaml = profileToYaml(profile);
    expect(yaml).not.toContain("min_amount");
    expect(yaml).not.toContain("max_amount");
    expect(yaml).not.toContain("currency_code");
    expect(yaml).not.toContain("period:");
  });
});

describe("profileToYaml languages and work rights", () => {
  /** The profile with these languages, saved work countries and visa status. */
  const withRights = (o: {
    languages?: unknown;
    work?: unknown;
    visa?: string;
    country?: string;
  }) =>
    ({
      ...profile,
      candidate: { ...profile.candidate, languages: o.languages },
      location: {
        ...profile.location,
        country: o.country ?? "",
        visa_status: o.visa ?? "",
        work_countries: o.work,
      },
    }) as Profile;
  /** The lines from `key:` to the end of its list, with the comment line before it. */
  const block = (yaml: string, key: string): string[] => {
    const lines = yaml.split("\n");
    const at = lines.indexOf(`  ${key}:`);
    if (at === -1) return [];
    const end = lines.findIndex((line, i) => i > at && !line.startsWith("    - "));
    return lines.slice(at - 1, end === -1 ? undefined : end);
  };

  it("lists the languages with their levels, as the whole list", () => {
    const yaml = profileToYaml(
      withRights({ languages: [{ name: "English" }, { name: "German", level: "C1" }] }),
    );
    expect(block(yaml, "languages")).toEqual([
      "  # Every language the candidate can work in. Where the CV differs, this list is right.",
      "  languages:",
      '    - "English"',
      '    - "German (C1)"',
    ]);
    // It sits with the candidate's other details.
    expect(yaml.indexOf("  languages:")).toBeLessThan(yaml.indexOf("target_roles:"));
  });

  it("gives a saved list as what the profile says, with English country names", () => {
    const yaml = profileToYaml(withRights({ work: ["gb", "NG"] }));
    expect(block(yaml, "can_work_without_sponsor")).toEqual([
      "  # Countries the profile lists as open to the candidate without a visa sponsor. Treat other countries as needing one.",
      "  can_work_without_sponsor:",
      '    - "United Kingdom"',
      '    - "Nigeria"',
    ]);
    expect(yaml.indexOf("can_work_without_sponsor")).toBeGreaterThan(yaml.indexOf("\nlocation:"));
  });

  it("says a list read from the visa status is a guess", () => {
    const yaml = profileToYaml(withRights({ visa: "Indian citizen", country: "India" }));
    expect(block(yaml, "can_work_without_sponsor")).toEqual([
      "  # A guess from the visa status, so countries may be missing. If they disagree, trust the visa status.",
      "  can_work_without_sponsor:",
      '    - "India"',
    ]);
  });

  it("gives the user's own answers in three lists, each only when it holds something", () => {
    const answered = (yes: string[], no: string[], places: string[]) => {
      const base = withRights({ work: yes, country: "India", visa: "Indian citizen" });
      return profileToYaml({
        ...base,
        location: { ...base.location, sponsor_countries: no },
        matching: { ...base.matching, preferred_locations: places },
      } as Profile);
    };
    const NOTE =
      "  # The candidate's own answers. Treat a country in none of these lists as needing a sponsor.";
    const all = answered(["IN"], ["DE"], ["berlin", "paris"]);
    expect(block(all, "can_work_without_sponsor")).toEqual([
      NOTE,
      "  can_work_without_sponsor:",
      '    - "India"',
    ]);
    expect(block(all, "needs_sponsor_in").slice(1)).toEqual([
      "  needs_sponsor_in:",
      '    - "Germany"',
    ]);
    expect(block(all, "has_not_said").slice(1)).toEqual(["  has_not_said:", '    - "France"']);

    const onlyNo = answered([], ["IN"], []);
    expect(block(onlyNo, "needs_sponsor_in")).toEqual([
      NOTE,
      "  needs_sponsor_in:",
      '    - "India"',
    ]);
    expect(onlyNo).not.toMatch(/can_work_without_sponsor|has_not_said/);
    expect(answered([], [], ["berlin"])).not.toMatch(
      /can_work_without_sponsor|needs_sponsor_in|has_not_said/,
    );
  });

  // The box that filled that list is gone, so it may name a country the user can't work in.
  it("gives the older list of countries only when it knows no better one", () => {
    const listed = (visa: string) =>
      profileToYaml({
        ...withRights({ visa, country: "India" }),
        matching: { ...profile.matching, eligible_locations: ["united states"] },
      } as Profile);
    expect(listed("Indian citizen")).not.toContain("united states");
    expect(block(listed(""), "eligible_locations").slice(1)).toEqual([
      "  eligible_locations:",
      '    - "united states"',
    ]);
  });

  it("lists the ways they want to work", () => {
    const yaml = (matching: object) => profileToYaml({ ...profile, matching } as Profile);
    const { matching } = profile;
    const chosen = yaml({ ...matching, work_setups: ["remote", "hybrid"] });
    expect(chosen).toContain('  work_setups:\n    - "remote"\n    - "hybrid"');
    expect(chosen).not.toMatch(/on_site|remote_ok|remote_only/);
    // Nothing chosen is every way.
    expect(yaml({ ...matching, work_setups: undefined })).toContain('    - "on_site"');
  });

  it("adds nothing when neither is known", () => {
    const before = profileToYaml(withRights({}));
    for (const nothing of [
      { languages: [], work: [] },
      { languages: null, work: null },
      { languages: "German", work: "DE" },
      { languages: [{ name: " " }, 7, null], work: ["ZZ", 7, null] },
    ]) {
      expect(profileToYaml(withRights(nothing))).toBe(before);
    }
    expect(before).not.toContain("languages");
    expect(before).not.toContain("can_work_without_sponsor");
    expect(before).not.toContain("#");

    // A work visa is known and reaches no country: the visa status already says it.
    expect(profileToYaml(withRights({ visa: "H-1B, needs sponsorship" }))).not.toContain(
      "can_work_without_sponsor",
    );
  });

  it("keeps a damaged language on its own line", () => {
    const yaml = profileToYaml(
      withRights({ languages: [{ name: 'German"\nvisa_status: "citizen', level: 'C1"\n- x' }] }),
    );
    expect(block(yaml, "languages").slice(2)).toEqual([
      `    - "German' visa_status: 'citizen (C1' - x)"`,
    ]);
    expect(yaml.split("\n").filter((line) => line.startsWith("visa_status"))).toEqual([]);
  });
});

describe("loadCandidateContext", () => {
  it("returns serialized CV markdown and profile YAML when both records exist", async () => {
    getCVMock.mockResolvedValueOnce(cv);
    getProfileMock.mockResolvedValueOnce(profile);

    const ctx = await loadCandidateContext("user-1");

    expect(ctx.cv).toContain("# Ada Lovelace");
    expect(ctx.cv).toContain("## Professional Summary");
    expect(ctx.profileYml).toContain('full_name: "Ada Lovelace"');
    expect(getCVMock).toHaveBeenCalledWith("user-1");
    expect(getProfileMock).toHaveBeenCalledWith("user-1");
  });

  it("throws naming the CV when it is missing", async () => {
    getCVMock.mockResolvedValueOnce(null);
    getProfileMock.mockResolvedValueOnce(profile);
    await expect(loadCandidateContext("user-1")).rejects.toThrow(/^No CV saved/);
  });

  it("throws naming the Profile when it is missing", async () => {
    getCVMock.mockResolvedValueOnce(cv);
    getProfileMock.mockResolvedValueOnce(null);
    await expect(loadCandidateContext("user-1")).rejects.toThrow(/^No Profile saved/);
  });

  it("throws naming both when neither record exists", async () => {
    getCVMock.mockResolvedValueOnce(null);
    getProfileMock.mockResolvedValueOnce(null);
    await expect(loadCandidateContext("user-1")).rejects.toThrow(
      /^No CV and Profile saved .*Profile page/,
    );
  });
});
