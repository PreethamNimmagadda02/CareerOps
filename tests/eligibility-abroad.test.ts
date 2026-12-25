import { describe, expect, it } from "vitest";

import {
  eligibilityContext,
  jobNeed,
  judgeEligibility,
  parseEligibility,
} from "../src/lib/eligibility.js";
import type { Profile } from "../src/lib/profile-store.js";

// Review B, finding 3: a US job that refuses to sponsor, read for people who can work in the US and
// live somewhere else.

const QUOTE = "must be authorized to work in the United States without visa sponsorship";
const JD = `This is a remote position. Applicants ${QUOTE}. We are hiring.`;

function report(remoteScope: string, authorization = `United States — "${QUOTE}"`): string {
  return [
    "## ELIGIBILITY",
    `SPONSORSHIP: NO — "${QUOTE}"`,
    `WORK_AUTHORIZATION: ${authorization}`,
    "MIN_YEARS: NONE — none",
    "CLEARANCE: NO — none",
    `REMOTE_SCOPE: ${remoteScope}`,
    "LANGUAGES: NONE — none",
  ].join("\n");
}

function person(visa: string, country: string, workCountries?: string[]) {
  const location = { visa_status: visa, country, work_countries: workCountries };
  return eligibilityContext({ location } as Profile);
}

function read(remoteScope: string, authorization?: string) {
  const facts = parseEligibility(report(remoteScope, authorization), JD);
  if (facts === null) throw new Error("no facts");
  return facts;
}

const SCOPES = ['ANYWHERE — "This is a remote position"', "NOT_REMOTE — none"];
const NO_PLACE = ["Remote", "", "Hybrid", "2 Locations", "Multiple Locations", null];

describe("a job with no place that asks for the right to work in the US", () => {
  it.each([
    ["a US citizen in India", person("US Citizen", "India")],
    ["a US citizen in Mexico", person("US Citizen", "Mexico")],
    ["someone in India whose work countries hold the US", person("", "India", ["US"])],
    ["a US citizen who gives no country", person("US Citizen", "")],
    ["a US citizen at home", person("US Citizen", "United States")],
  ])("is fine for %s", (_who, user) => {
    for (const scope of SCOPES) {
      for (const location of NO_PLACE) {
        const facts = read(scope);
        expect(jobNeed(facts, user, location).need, `${location} ${scope}`).toBe("no_need");
        expect(judgeEligibility(facts, user, location).status).toBe("ok");
      }
    }
  });

  it("still needs a sponsor for an Indian citizen in the US", () => {
    const user = person("Indian citizen", "United States");
    const [anywhere] = SCOPES;
    const facts = read(anywhere as string);
    expect(jobNeed(facts, user, "Remote").need).toBe("needs");
    expect(judgeEligibility(facts, user, "Remote").status).toBe("blocked");
    expect(jobNeed(read(anywhere as string, "NONE — none"), user, "Remote").need).toBe("needs");
  });

  it("still needs one where the job is pinned to a country the user can't work in", () => {
    const user = person("US Citizen", "India");
    const [, onSite] = SCOPES;
    expect(jobNeed(read(onSite as string), user, "Toronto, Canada").need).toBe("needs");
  });

  it("reads a required right the user has through a region or a territory", () => {
    const german = person("German citizen", "Germany");
    const american = person("US Citizen", "India");
    const [anywhere] = SCOPES;
    expect(jobNeed(read(anywhere as string, "European Union — none"), german, "").need).toBe(
      "no_need",
    );
    expect(jobNeed(read(anywhere as string, "Puerto Rico — none"), american, "").need).toBe(
      "no_need",
    );
  });
});
