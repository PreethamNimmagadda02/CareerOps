import { describe, expect, it } from "vitest";

import {
  eligibilityContext,
  judgeEligibility,
  parseEligibility,
  type EligibilityFacts,
} from "../src/lib/eligibility.js";
import type { Profile } from "../src/lib/profile-store.js";
import { impliedWorkCountries, inferWorkRights, workRights } from "../src/lib/work-rights.js";
import { homeOffer, workCountrySources } from "../web/lib/work-rights-options.js";

// A visa status that only talks about another country ("Need an H-1B to work in the US", written
// in Bengaluru) says nothing about home, so a job at home is never blocked on it.

const QUOTE = "We cannot sponsor work visas for this role";
const facts = (over: Partial<EligibilityFacts> = {}): EligibilityFacts => ({
  sponsorship: { value: "no", quote: QUOTE },
  workAuthorization: { value: [], quote: null },
  minYears: { value: null, quote: null },
  clearance: { value: false, quote: null },
  remoteScope: { value: "not_remote", quote: null },
  languages: { value: [], quote: null },
  ...over,
});

const profile = (location: Partial<Profile["location"]>): Profile =>
  ({ location, candidate: { languages: ["English"] } }) as unknown as Profile;

/** What a "we can't sponsor" job at `place` says to someone with this status, living in `country`. */
const verdict = (visa_status: string, country: string, place: string, over = {}) =>
  judgeEligibility(facts(over), eligibilityContext(profile({ visa_status, country })), place)
    .status;

describe("a visa status about another country", () => {
  it.each<[string, string, string[]]>([
    ["Need an H-1B to work in the US", "India", ["IN"]],
    ["H-1B, needs sponsorship", "India", ["IN"]],
    ["Will need an Employment Pass", "Malaysia", ["MY"]],
    ["Need a UK Skilled Worker visa", "Pakistan", ["PK"]],
    ["Would need an EU Blue Card", "Türkiye", ["TR"]],
    ["Eligible for TN status in the US", "Canada", ["CA"]],
    ["Need visa sponsorship to work in Canada", "Egypt", ["EG"]],
    ["Requires sponsorship for UK roles", "Kenya", ["KE"]],
    ["Need sponsorship in the US", "India", ["IN"]],
    ["Need UK visa sponsorship", "Nigeria", ["NG"]],
    ["Need sponsorship to work in Toronto", "Egypt", ["EG"]],
    ["Need visa sponsorship in Europe", "Egypt", ["EG"]],
    ["Need a work permit for Canada", "Egypt", ["EG"]],
    ["Not authorized to work in the US", "India", ["IN"]],
  ])("%s, living in %s, leaves home open", (status, country, open) => {
    expect(inferWorkRights(status, country)).toEqual({
      countries: [],
      known: true,
      homeUnsaid: open,
    });
  });

  it.each<[string, string]>([
    // The visa is the one they hold at home.
    ["H-1B", "United States"],
    ["On H-1B; will need visa sponsorship (H-1B transfer)", "United States"],
    ["UK Skilled Worker visa", "United Kingdom"],
    ["Blue Card holder in Germany", "Germany"],
    ["Singapore Employment Pass", "Singapore"],
    ["H-1B", "Puerto Rico"],
    // No other country is named: the need may well be at home.
    ["Will require visa sponsorship", "United States"],
    ["Need visa sponsorship", "Egypt"],
    ["need a work permit", "Germany"],
    ["Not authorized", "United States"],
    // Home is one of the places named.
    ["Need sponsorship in Europe", "Germany"],
    ["Need sponsorship for the US or Germany", "Germany"],
    // A visa with no country beside a foreign one: it may be the one they hold at home.
    ["On a work visa; need an H-1B for the US", "Singapore"],
    // Nothing says where home is.
    ["Need an H-1B to work in the US", ""],
    // Two capitals that are a field of work, not a country.
    ["Need sponsorship for IT roles", "Egypt"],
  ])("%s, living in %j, reads as before", (status, country) => {
    expect(inferWorkRights(status, country)).toEqual({ countries: [], known: true });
  });

  it("says nothing more once a country they can work in is named or saved", () => {
    expect(inferWorkRights("Kenyan citizen; need UK Skilled Worker visa", "Kenya")).toEqual({
      countries: ["KE"],
      known: true,
    });
    expect(
      workRights(
        profile({ visa_status: "Need an H-1B", country: "India", work_countries: ["IN"] }),
      ),
    ).toEqual({ countries: ["IN"], known: true });
  });
});

describe("judging jobs with a visa status about another country", () => {
  it.each<[string, string, string]>([
    ["Need an H-1B to work in the US", "India", "Bengaluru, India"],
    ["Need visa sponsorship to work in Canada", "Egypt", "Cairo, Egypt"],
    ["Will need an Employment Pass", "Malaysia", "Kuala Lumpur, Malaysia"],
    ["Need a UK Skilled Worker visa", "Pakistan", "Karachi"],
  ])("%s, living in %s: a no-sponsorship job in %s is a check, never blocked", (...args) => {
    expect(verdict(...args)).toBe("check");
  });

  it("doesn't block a remote job open to home, or one whose place isn't known", () => {
    const status = "Need an H-1B to work in the US";
    const anywhere = { remoteScope: { value: "anywhere", quote: "Work from anywhere" } };
    expect(verdict(status, "India", "Remote", anywhere)).toBe("check");
    expect(verdict(status, "India", "Remote - APAC")).toBe("check");
    expect(verdict(status, "India", "")).toBe("check");
    expect(verdict(status, "India", "Bengaluru, India; Austin, TX")).toBe("check");
  });

  it("still blocks a job in the country they need the visa for, and in any other", () => {
    const status = "Need an H-1B to work in the US";
    expect(verdict(status, "India", "Austin, TX")).toBe("blocked");
    expect(verdict(status, "India", "Berlin, Germany")).toBe("blocked");
    expect(verdict("Need visa sponsorship to work in Canada", "Egypt", "Toronto, Canada")).toBe(
      "blocked",
    );
  });

  it("still blocks a job at home for someone on a visa there", () => {
    expect(verdict("H-1B", "United States", "Austin, TX")).toBe("blocked");
    expect(verdict("Will require visa sponsorship", "United States", "Austin, TX")).toBe("blocked");
  });

  it("reads the posting the same way end to end", () => {
    const jd = `Software Engineer, Bengaluru. ${QUOTE}.`;
    const parsed = parseEligibility(
      `## ELIGIBILITY\n- SPONSORSHIP: NO — "${QUOTE}"\n- REMOTE_SCOPE: NOT_REMOTE — none`,
      jd,
    );
    const ctx = eligibilityContext(
      profile({ visa_status: "Would need an H-1B to work in the US", country: "India" }),
    );
    if (parsed) expect(judgeEligibility(parsed, ctx, "Bengaluru, India").status).toBe("check");
    expect(parsed).not.toBeNull();
  });
});

describe("the work-countries field with a visa status about another country", () => {
  it("offers home to add, never as already chosen", () => {
    const person = profile({ visa_status: "Need an H-1B to work in the US", country: "India" });
    expect(impliedWorkCountries(person)).toEqual(["IN"]);
    const sources = workCountrySources(person);
    expect(sources).toEqual({
      visa: [],
      visaStatus: "Need an H-1B to work in the US",
      home: ["IN"],
    });
    expect(homeOffer(sources.visa, sources.home)).not.toBeNull();
  });
});
