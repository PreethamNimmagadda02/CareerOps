/** A yes, a no or no answer for each country, and what each does to a job there. */
import { describe, expect, it } from "vitest";

import {
  eligibilityContext,
  type EligibilityFacts,
  judgeEligibility,
} from "../src/lib/eligibility.js";
import type { Profile } from "../src/lib/profile-store.js";
import { visaNeeds, workRights } from "../src/lib/work-rights.js";

const person = (who: {
  country?: string;
  places?: string[];
  yes?: string[];
  no?: string[];
  visa?: string;
}) =>
  ({
    candidate: { languages: [{ name: "English" }] },
    location: {
      country: who.country ?? "India",
      visa_status: who.visa ?? "",
      ...(who.yes ? { work_countries: who.yes } : {}),
      ...(who.no ? { sponsor_countries: who.no } : {}),
    },
    matching: { preferred_locations: who.places ?? [] },
  }) as unknown as Profile;

describe("workRights with an answer for each country", () => {
  const berlin = { places: ["berlin"] };

  it("leaves a picked country with no answer open, and the home country too", () => {
    expect(workRights(person({ ...berlin, yes: ["IN"], no: [] }))).toEqual({
      countries: ["IN"],
      known: true,
      unsaid: ["DE"],
    });
    expect(workRights(person({ ...berlin, yes: [], no: ["DE"] }))).toEqual({
      countries: [],
      known: true,
      unsaid: ["IN"],
    });
  });

  it("has nothing open once every country is answered, and a yes wins over a no", () => {
    const both = { ...berlin, yes: ["IN"], no: ["DE", "IN"] };
    expect(workRights(person(both))).toEqual({ countries: ["IN"], known: true });
  });

  it("knows nothing with no answer, whatever the visa status still says", () => {
    expect(workRights(person({ ...berlin, yes: [], no: [], visa: "Indian citizen" }))).toEqual({
      countries: [],
      known: false,
    });
  });

  it("asks nothing about a region's countries", () => {
    expect(workRights(person({ places: ["europe"], yes: ["IN"], no: [] }))).toEqual({
      countries: ["IN"],
      known: true,
    });
  });

  it("reads an older profile as before: its list with the visa status", () => {
    expect(workRights(person({ ...berlin, yes: ["DE"], visa: "Indian citizen" }))).toEqual({
      countries: ["DE", "IN"],
      known: true,
    });
    expect(workRights(person({ ...berlin, visa: "Need an H-1B to work in the US" }))).toEqual({
      countries: [],
      known: true,
      unsaid: ["IN"],
    });
  });
});

describe("visaNeeds", () => {
  it.each([
    ["Need an H-1B to work in the US", ["US"]],
    ["Indian citizen", []],
    ["Need visa sponsorship", []],
    ["", []],
  ])("%j asks for a sponsor in %j", (visa, countries) => {
    expect(visaNeeds(visa, "India")).toEqual(countries);
  });
});

const UNKNOWN: EligibilityFacts = {
  sponsorship: { value: "unknown", quote: null },
  workAuthorization: { value: [], quote: null },
  minYears: { value: null, quote: null },
  clearance: { value: false, quote: null },
  remoteScope: { value: "not_remote", quote: null },
  languages: { value: [], quote: null },
};
const NO_SPONSOR: EligibilityFacts = {
  ...UNKNOWN,
  sponsorship: { value: "no", quote: "We can't sponsor visas" },
};
const authorizedIn = (country: string): EligibilityFacts => ({
  ...UNKNOWN,
  workAuthorization: { value: [country], quote: `must be authorized to work in ${country}` },
});
const remoteIn = (country: string): EligibilityFacts => ({
  ...UNKNOWN,
  remoteScope: { value: [country], quote: `Remote within ${country} only` },
});

const judged = (who: Parameters<typeof person>[0], facts: EligibilityFacts, job: string) =>
  judgeEligibility(facts, eligibilityContext(person(who), null), job);

describe("a job in Berlin, for someone in India who picked it", () => {
  const YES = { places: ["berlin"], yes: ["IN", "DE"], no: [] };
  const NO = { places: ["berlin"], yes: ["IN"], no: ["DE"] };
  const BLANK = { places: ["berlin"], yes: ["IN"], no: [] };

  it.each([
    ["can't sponsor", NO_SPONSOR, "Berlin"],
    ["needs an existing right to work", authorizedIn("Germany"), "Berlin"],
    ["is remote, in Germany only", remoteIn("Germany"), "Germany (Remote)"],
  ])("that %s is hidden by a no alone", (_what, facts, job) => {
    expect(judged(YES, facts, job).status).toBe("ok");
    expect(judged(NO, facts, job).status).toBe("blocked");
    expect(judged(BLANK, facts, job).status).toBe("check");
  });

  it("that says nothing only asks a no to check the visa", () => {
    expect(judged(YES, UNKNOWN, "Berlin").status).toBe("ok");
    expect(judged(BLANK, UNKNOWN, "Berlin").status).toBe("ok");
    const no = judged(NO, UNKNOWN, "Berlin");
    expect(no.status).toBe("check");
    expect(no.reasons.map((reason) => reason.text)).toEqual([
      "Doesn't say whether it sponsors visas",
    ]);
  });
});

describe("other answers", () => {
  it("never hides a home country's job for asking for the right to work there", () => {
    const visaHolder = { country: "United States", places: ["austin"], yes: [], no: ["US"] };
    expect(judged(visaHolder, authorizedIn("United States"), "Austin, TX").status).not.toBe(
      "blocked",
    );
    expect(judged(visaHolder, NO_SPONSOR, "Austin, TX").status).toBe("blocked");
  });

  it("counts a country never asked about as a no", () => {
    const who = { places: ["bengaluru"], yes: ["IN"], no: [] };
    expect(judged(who, authorizedIn("United States"), "Remote").status).toBe("blocked");
  });

  it("counts a region's unticked countries as a no", () => {
    const who = { places: ["europe"], yes: ["IN", "IE"], no: [] };
    expect(judged(who, NO_SPONSOR, "Dublin").status).toBe("ok");
    expect(judged(who, NO_SPONSOR, "Paris").status).toBe("blocked");
  });

  it("hides nothing when nothing is answered", () => {
    const who = { places: ["berlin"], yes: [], no: [] };
    for (const facts of [NO_SPONSOR, authorizedIn("Germany"), remoteIn("Germany"), UNKNOWN]) {
      expect(judged(who, facts, "Berlin").status).not.toBe("blocked");
    }
  });

  it("leaves a territory open with its country", () => {
    const who = { places: ["puerto rico"], yes: ["IN"], no: [] };
    expect(judged(who, authorizedIn("Puerto Rico"), "San Juan, Puerto Rico").status).toBe("check");
    expect(judged({ ...who, no: ["US"] }, NO_SPONSOR, "San Juan, Puerto Rico").status).toBe(
      "blocked",
    );
  });
});
