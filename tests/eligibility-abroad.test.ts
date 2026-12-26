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

  // Whole-branch review, B3: a right in one country of a region isn't a right in the region.
  it.each([
    ["Europe", person("British citizen", "United Kingdom")],
    ["Europe", person("German citizen", "Germany")],
    ["EMEA", person("British citizen", "United Kingdom")],
    ["EMEA", person("Indian citizen", "India", ["AE"])],
    ["APAC", person("Indian citizen", "India")],
    ["Americas", person("US Citizen", "United States")],
    ["North America", person("Canadian citizen", "Canada")],
    ["European Union", person("British citizen", "United Kingdom")],
    ["European Union", person("Indian citizen", "Germany", ["DE"])],
    ["EEA", person("Indian citizen", "Germany", ["DE"])],
    ["US time zones", person("US Citizen", "United States")],
  ])("doesn't take a right to work in %s as held through one country", (region, user) => {
    const facts = read("NOT_REMOTE — none", `${region} — none`);
    for (const location of ["", "Hybrid", "Multiple Locations"]) {
      expect(jobNeed(facts, user, location).need).toBe("unknown");
      expect(judgeEligibility(facts, user, location).status).toBe("check");
    }
  });

  it.each([
    ["EU", person("French citizen", "France")],
    ["EEA", person("Norwegian citizen", "Norway")],
    ["EU/EEA", person("Swiss citizen", "Switzerland")],
    ["European Union", person("Irish citizen", "Ireland")],
    ["EU, United Kingdom", person("British citizen", "United Kingdom")],
    ["France", person("German citizen", "Germany")],
    ["Greenland", person("Danish citizen", "Denmark")],
  ])("takes a right to work in %s as held with free movement or by name", (right, user) => {
    const facts = read("NOT_REMOTE — none", `${right} — none`);
    expect(jobNeed(facts, user, "Hybrid").need).toBe("no_need");
    expect(judgeEligibility(facts, user, "Hybrid").status).toBe("ok");
  });

  // H1 review, Important 1: living outside the region doesn't change what the user holds in it.
  it.each([
    ["DACH", person("Austrian citizen", "Brazil")],
    ["DACH", person("Austrian citizen", "Austria")],
    ["European Union", person("German citizen", "Mexico")],
    ["Benelux", person("Dutch citizen", "Netherlands")],
  ])("takes a right to work in %s as held by someone who can work in all of it", (region, user) => {
    for (const scope of SCOPES) {
      const facts = read(scope, `${region} — none`);
      for (const location of NO_PLACE) {
        expect(jobNeed(facts, user, location).need).toBe("no_need");
        expect(judgeEligibility(facts, user, location).status).toBe("ok");
      }
    }
  });

  it.each([
    ["Europe", person("German citizen", "Mexico")],
    ["Europe", person("British citizen", "Singapore")],
    ["EMEA", person("French citizen", "Canada")],
    ["Nordics", person("Swedish citizen", "Thailand")],
    ["North America", person("US Citizen", "Mexico")],
    ["Americas", person("US Citizen", "India")],
    ["European Union", person("Indian citizen", "United States", ["DE"])],
  ])("asks about a right to work in %s that someone abroad holds in part", (region, user) => {
    for (const scope of SCOPES) {
      const facts = read(scope, `${region} — none`);
      for (const location of NO_PLACE) {
        expect(jobNeed(facts, user, location).need).toBe("unknown");
        expect(judgeEligibility(facts, user, location).status).toBe("check");
      }
    }
  });

  it("still needs a sponsor where the user can work in none of the region", () => {
    const facts = read(SCOPES[0] as string, "Europe — none");
    expect(jobNeed(facts, person("Indian citizen", "United States"), "Remote").need).toBe("needs");
    // French Guiana and Puerto Rico are no part of Latin America to work in.
    const latam = read(SCOPES[0] as string, "LATAM — none");
    expect(jobNeed(latam, person("French citizen", "Canada"), "Remote").need).toBe("needs");
    const pinned = read("NOT_REMOTE — none", "Europe — none");
    expect(jobNeed(pinned, person("German citizen", "Mexico"), "Toronto, Canada").need).toBe(
      "needs",
    );
  });
});
