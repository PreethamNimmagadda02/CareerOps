import { describe, expect, it } from "vitest";

import { freeMovementCountries } from "../src/lib/geo/free-movement.js";
import { regionMembers } from "../src/lib/geo/regions.js";
import type { Profile } from "../src/lib/profile-store.js";
import {
  cleanCountryCodes,
  countriesFromStatus,
  countryNoise,
  homeCountries,
  impliedWorkCountries,
  inferWorkRights,
  knownWorkCountries,
  noCountry,
  PLACEHOLDER_COUNTRY,
  sponsorshipNeed,
  workRights,
  type SponsorshipNeed,
} from "../src/lib/work-rights.js";
import { growth, LINEAR } from "./helpers/growth.js";

/** The 27 EU members, Iceland, Liechtenstein, Norway and Switzerland: what a German citizen can reach. */
const EEA_AND_CH = freeMovementCountries("DE");
/** The 27 EU members, in the order the region table lists them. */
const EU_MEMBERS = regionMembers("EU") ?? [];

/** A profile with only the fields work rights reads. */
function profileWith(parts: {
  location?: Partial<Profile["location"]>;
  matching?: Partial<NonNullable<Profile["matching"]>>;
}): Profile {
  return parts as unknown as Profile;
}

describe("inferWorkRights", () => {
  it("has 31 countries in the EEA and Switzerland", () => {
    expect(EEA_AND_CH).toHaveLength(31);
  });

  it.each<[string, string, string[], boolean]>([
    ["Indian citizen; need sponsorship abroad", "India", ["IN"], true],
    ["US citizen", "United States", ["US"], true],
    ["U.S. citizen", "", ["US"], true],
    ["American citizen", "", ["US"], true],
    ["Green card holder", "", ["US"], true],
    ["H-1B", "United States", [], true],
    ["UK Skilled Worker visa", "United Kingdom", [], true],
    ["Canadian PR", "Canada", ["CA"], true],
    ["Permanent resident of Canada", "", ["CA"], true],
    ["Australian citizen", "", ["AU", "NZ"], true],
    ["British citizen", "", ["GB", "IE"], true],
    ["Singapore Employment Pass", "Singapore", [], true],
    ["need a work permit", "Germany", [], true],
    ["Blue Card holder in Germany", "Germany", [], true],
    ["Saudi iqama", "Saudi Arabia", [], true],
    ["OCI card holder", "United States", ["IN"], true],
    ["Japanese national", "", ["JP"], true],
    ["Citizen of India, based in the US", "United States", ["IN"], true],
    ["Indian citizen in the US on a work visa", "United States", ["IN"], true],
    ["Indian citizen; need visa sponsorship for EU/UK", "India", ["IN"], true],
    ["Authorized to work, no sponsorship needed", "United States", ["US"], true],
    ["Authorised to work in the UK", "India", ["GB"], true],
    ["Need sponsorship for jobs outside India", "India", ["IN"], true],
    ["Will require visa sponsorship", "United States", [], true],
    ["H-1B, needs sponsorship", "United States", [], true],
    ["Citizen", "Brazil", ["BR"], true],
    ["Permanent resident", "Australia", ["AU"], true],
    ["Not a citizen, green card holder", "", ["US"], true],
    ["Green card (formerly H-1B)", "", ["US"], true],
    ["H1B, green card in process", "", [], true],
    // Ruling 3: ILR is a permit and a residence word, so GB is found twice and kept once.
    ["UK ILR", "", ["GB"], true],
    ["Citizen of SG, NZ PR", "", ["SG", "NZ"], true],
    // Ruling 2: the longest permit name wins, so the open permit isn't read as a visa.
    ["Open work permit (PGWP)", "Canada", ["CA"], true],
    ["EAD holder", "", ["US"], true],
  ])(
    "infers where the user can work from a visa status written before work countries: %j in %j",
    (visaStatus, country, countries, known) => {
      expect(inferWorkRights(visaStatus, country)).toEqual({ countries, known });
    },
  );

  it("reads a dual citizen as both countries, one of them through free movement", () => {
    const rights = inferWorkRights("Dual citizen: Mexico and Spain", "");
    expect(rights.known).toBe(true);
    // Mexico first (the order they were found), then everything Spain reaches.
    expect(rights.countries).toEqual(["MX", ...EEA_AND_CH]);
    expect(rights.countries).toHaveLength(32);
  });

  it("authorized to work in the EU names the 27 members, as written, and nothing more", () => {
    const rights = inferWorkRights("Eligible to work in the EU", "India");
    expect(rights.known).toBe(true);
    expect(rights.countries).toHaveLength(27);
    expect(rights.countries).toEqual(expect.arrayContaining(["DE", "FR", "IE"]));
    expect(rights.countries).not.toContain("NO");
    expect(rights.countries).not.toContain("CH");
  });

  it("a citizen with no country named can work across their home country's free-movement area", () => {
    const german = inferWorkRights("Citizen", "Germany");
    expect(german.known).toBe(true);
    expect(german.countries).toHaveLength(31);
    expect(german.countries).toEqual(expect.arrayContaining(["DE", "FR"]));
    expect(german.countries).not.toContain("GB");

    // No free-movement area to reach.
    expect(inferWorkRights("Citizen", "Brazil")).toEqual({ countries: ["BR"], known: true });
  });

  it("residence and authorization at home stay in the home country", () => {
    expect(inferWorkRights("Permanent resident", "Germany")).toEqual({
      countries: ["DE"],
      known: true,
    });
    expect(inferWorkRights("Authorized to work, no sponsorship needed", "France")).toEqual({
      countries: ["FR"],
      known: true,
    });
  });

  it("an EU citizen can work across the EU, the EEA and Switzerland", () => {
    const rights = inferWorkRights("EU citizen (German passport)", "Germany");
    expect(rights.known).toBe(true);
    expect(rights.countries).toHaveLength(31);
    expect(rights.countries).toEqual(expect.arrayContaining(["DE", "FR", "NO", "CH"]));
    expect(rights.countries).not.toContain("GB");

    const irish = inferWorkRights("Irish passport holder", "");
    expect(irish.known).toBe(true);
    expect(irish.countries).toHaveLength(32);
    expect(irish.countries).toEqual(expect.arrayContaining(["GB", "IE"]));
  });

  it.each<[string, string]>([
    ["", "India"],
    ["N/A", "India"],
    ["Prefer not to say", "India"],
    ["Lives in the US", ""],
    ["not a citizen", ""],
    ["Citizen", ""],
    ["Authorized to work, no sponsorship needed", ""],
    // A visa tied to one country next to citizenship of that country says two things at once.
    ["F-1 OPT, US citizen", ""],
  ])("reads nothing usable as unknown: %j in %j", (visaStatus, country) => {
    expect(inferWorkRights(visaStatus, country)).toEqual({ countries: [], known: false });
  });

  it("never reads a sponsorship that is said not to be needed as a need for it", () => {
    for (const visaStatus of [
      "Sponsorship not currently required",
      "Sponsorship: N/A",
      "Requires sponsorship - No",
      "Needs sponsorship: false",
    ]) {
      expect(inferWorkRights(visaStatus, "India")).toEqual({ countries: [], known: false });
    }
  });

  it("reads a status that isn't held as no signal, wherever it sits in the clause", () => {
    expect(inferWorkRights("US citizen, previously on a student visa", "")).toEqual({
      countries: ["US"],
      known: true,
    });
    expect(inferWorkRights("Work authorization pending", "India")).toEqual({
      countries: [],
      known: false,
    });
  });

  it("reads a name it doesn't know as unknown rather than as the user's own country", () => {
    expect(inferWorkRights("Klingon citizen", "Germany")).toEqual({ countries: [], known: false });
    expect(inferWorkRights("Citizen of Narnia", "Germany")).toEqual({
      countries: [],
      known: false,
    });
  });

  it("reads a country written as a code, in capitals", () => {
    expect(inferWorkRights("SG PR", "")).toEqual({ countries: ["SG"], known: true });
    expect(inferWorkRights("NZ citizen", "")).toEqual({ countries: ["AU", "NZ"], known: true });
  });

  it("reads Not authorized as needing sponsorship", () => {
    expect(inferWorkRights("Not authorized to work in the US", "United States")).toEqual({
      countries: [],
      known: true,
    });
    expect(inferWorkRights("Unauthorized", "")).toEqual({ countries: [], known: true });
  });

  it("reads hostile text in linear time", () => {
    const pieces = [
      "citizen ",
      "permanent resident ",
      "authorized to work in ",
      "no ",
      "H-1B ",
      "U.S. ",
      "citizen: us, ",
      "us, uk, ",
      "(citizen) ",
      "no h1b in ",
      "I AM A CITIZEN, ",
      "work permit: n/a ",
      "Citizen (Narnia) ",
      "no sponsorship required for ",
      "St. ",
      "~ ",
      "not yet ",
      "PR in progress ",
      "authorized to work in my home country, ",
      "authorized to work in both the ",
      "citizen? ",
      "citizen is not ",
      "Skilled Worker visa: no ",
      "UK or ",
    ];
    for (const piece of pieces) {
      // A status is read up to 2,000 characters; sponsorshipNeed reads all of it.
      const status = growth(
        (size) => inferWorkRights(piece.repeat(500).slice(0, size), "India"),
        250,
      );
      expect(status, `inferWorkRights, ${piece}`).toBeLessThan(LINEAR);
      const need = growth((size) => sponsorshipNeed(piece.repeat(size)), 2_500);
      expect(need, `sponsorshipNeed, ${piece}`).toBeLessThan(LINEAR);
    }
  });
});

describe("workRights", () => {
  it("a saved list wins and is used as it is", () => {
    expect(
      workRights(
        profileWith({
          location: { work_countries: ["in", "IN", "GB", "Narnia"], visa_status: "H-1B" },
        }),
      ),
    ).toEqual({ countries: ["IN", "GB"], known: true });
  });

  it("reads the visa status when the saved list is empty or missing", () => {
    expect(
      workRights(profileWith({ location: { work_countries: [], visa_status: "US citizen" } })),
    ).toEqual({ countries: ["US"], known: true });
    expect(workRights(profileWith({ location: { visa_status: "US citizen" } }))).toEqual({
      countries: ["US"],
      known: true,
    });
  });

  it("reads nothing for no profile", () => {
    expect(workRights(null)).toEqual({ countries: [], known: false });
  });

  it("falls back to the matching visa status", () => {
    expect(
      workRights(
        profileWith({ matching: { visa_status: "Canadian PR" }, location: { country: "Canada" } }),
      ),
    ).toEqual({ countries: ["CA"], known: true });
  });

  it("prefers the location's visa status to the matching one", () => {
    expect(
      workRights(
        profileWith({
          location: { visa_status: "Japanese national" },
          matching: { visa_status: "Canadian PR" },
        }),
      ),
    ).toEqual({ countries: ["JP"], known: true });
  });
});

describe("homeCountries", () => {
  it.each<[string, string[]]>([
    ["India", ["IN"]],
    ["the UK", ["GB"]],
    ["USA", ["US"]],
    ["México", ["MX"]],
    ["Deutschland", ["DE"]],
    ["United States, California", ["US"]],
    ["California", ["US"]],
    ["San Francisco, CA", ["US"]],
    ["US/Canada", ["US", "CA"]],
    ["Other, Canada", ["CA"]],
  ])("reads where the user lives, leniently: %j", (country, countries) => {
    expect(homeCountries(country)).toEqual(countries);
  });

  it.each([
    "",
    "N/A",
    "n/a",
    "NA",
    "None",
    "Other",
    "Unknown",
    "Anywhere",
    "Worldwide",
    "Remote",
    "Global",
    "Not specified",
    "Unspecified",
    "TBD",
    "Not applicable",
    "Earth",
    "Anywhere in the world",
    "Bay Area",
  ])("a placeholder country is no country: %j", (country) => {
    expect(homeCountries(country)).toEqual([]);
  });

  it("never reads NA as Namibia", () => {
    expect(homeCountries("NA")).not.toContain("NA");
  });
});

describe("countriesFromStatus", () => {
  it("turns résumé citizenship and residence into codes", () => {
    expect(countriesFromStatus(["Indian"], ["Canada"])).toEqual(["CA", "IN"]);
    expect(countriesFromStatus(["German"], [])).toEqual(EEA_AND_CH);
    expect(countriesFromStatus(["Klingon", ""], ["Mars"])).toEqual([]);
  });

  it("expands citizenship by free movement and residence by nothing", () => {
    expect(countriesFromStatus([], ["Germany"])).toEqual(["DE"]);
    expect(countriesFromStatus(["Australia"], [])).toEqual(["AU", "NZ"]);
  });

  it("reads a placeholder as no country", () => {
    expect(countriesFromStatus(["N/A", "NA", "None"], ["Other"])).toEqual([]);
  });
});

describe("cleanCountryCodes", () => {
  it("cleans saved country codes", () => {
    expect(cleanCountryCodes(["us", " gb ", "US", "XX", 7])).toEqual(["US", "GB"]);
    expect(cleanCountryCodes("US")).toEqual([]);
    expect(cleanCountryCodes(undefined)).toEqual([]);
  });
});

describe("sponsorshipNeed with the shared permit table", () => {
  it.each<[string, SponsorshipNeed]>([
    ["Blue Card holder in Germany", "needs"],
    ["Saudi iqama", "needs"],
    ["UK Skilled Worker visa", "needs"],
    ["Singapore Employment Pass", "needs"],
    ["Nashville, TN. Sponsorship: N/A", "unknown"],
    // Ruling 2: an open permit holds a generic visa name, and the longer name is read first.
    ["Open work permit (PGWP)", "unknown"],
    ["Post-Graduation Work Permit", "unknown"],
    ["Post-study work visa", "unknown"],
    ["on a graduate visa", "unknown"],
    ["Personalised Employment Pass", "unknown"],
    ["H-1B", "needs"],
    // A visa that needs its visa word is still matched in place ("TN" is also a US state).
    ["On a TN visa", "needs"],
    ["Nashville, TN", "unknown"],
    // An open permit isn't a visa that needs sponsorship, even beside a "not required" that is unclear.
    ["On a 485 visa; sponsorship not currently required", "unknown"],
  ])("reads every visa the table names: %j is %s", (visaStatus, need) => {
    expect(sponsorshipNeed(visaStatus)).toBe(need);
  });

  it("never reads an open permit as needing sponsorship", () => {
    expect(sponsorshipNeed("Open work permit (PGWP)")).not.toBe("needs");
  });

  it("keeps a visa the table names as needing sponsorship next to a plain 'work permit'", () => {
    expect(sponsorshipNeed("need a work permit")).toBe("needs");
    expect(sponsorshipNeed("No work permit needed")).toBe("no_need");
  });
});

const UNKNOWN = { countries: [], known: false };

describe("a status answered no says nothing", () => {
  it.each<[string, string]>([
    ["Green card: No", ""],
    ["Green Card holder: No", "India"],
    ["Authorized to work in the US: No", "India"],
    ["Are you a US citizen? No", "India"],
    ["UK citizen? No", "India"],
    ["EU citizen: No", "India"],
    ["Canadian PR: No", "India"],
    ["OCI: no", "India"],
    ["Right to work: no", "India"],
    ["Authorized to work: N/A", "India"],
    ["Work authorization: none", "India"],
    ["Citizen: false", "India"],
    ["Citizen - N", "India"],
    ["Citizen: not applicable", "India"],
  ])("%j with %j", (visaStatus, country) => {
    expect(inferWorkRights(visaStatus, country)).toEqual(UNKNOWN);
  });

  it("reads the rest of a form that answers no to the status", () => {
    // Needs sponsorship, and the US is not somewhere this user can work.
    expect(
      inferWorkRights("US Citizen: No; Green Card: No; Require Sponsorship: Yes", "India"),
    ).toEqual({ countries: [], known: true });
  });

  it("still reads a no about sponsorship as authorized", () => {
    expect(inferWorkRights("Requires sponsorship? No", "India")).toEqual({
      countries: ["IN"],
      known: true,
    });
  });
});

describe("a permit named with an empty or negated answer isn't held", () => {
  it.each<[string, SponsorshipNeed]>([
    ["Swiss citizen; work permit: n/a", "unknown"],
    ["EU citizen, work permit N/A", "unknown"],
    ["Citizen - work permit not applicable", "unknown"],
    ["Citizen, work visa: none", "unknown"],
    ["Work permit: N/A", "unknown"],
    ["Work visa: None", "unknown"],
    ["Employment Pass: N/A", "unknown"],
    ["Blue Card: N/A", "unknown"],
    ["Work permit - No", "unknown"],
    ["Skilled worker - no", "unknown"],
    ["Work permit: false", "unknown"],
    ["Skilled Worker visa: N/A", "unknown"],
    ["Work permit: n/a (citizen)", "unknown"],
    ["US citizen. Work visa: N/A", "no_need"],
    // A permit with no answer after it is still held, and an answer further on isn't its own.
    ["Work permit, no green card", "needs"],
    ["H-1B, no green card", "needs"],
    ["Citizen, need a work permit", "needs"],
  ])("sponsorshipNeed reads %j as %s", (visaStatus, need) => {
    expect(sponsorshipNeed(visaStatus)).toBe(need);
  });

  it.each<[string, string, string[]]>([
    ["Citizen - work permit not applicable", "Germany", EEA_AND_CH],
    ["Citizen, work visa: none", "India", ["IN"]],
    ["Citizen; work permit - none needed", "Germany", EEA_AND_CH],
    ["Citizen - work permit: N/A", "Germany", EEA_AND_CH],
    ["US citizen. Work visa: N/A", "India", ["US"]],
  ])("inferWorkRights reads %j in %j as the citizen alone", (visaStatus, country, countries) => {
    expect(inferWorkRights(visaStatus, country)).toEqual({ countries, known: true });
  });

  it.each(["Work permit: N/A", "H-1B: N/A", "Employment Pass - none", "Work visa not applicable"])(
    "inferWorkRights reads %j as nothing",
    (visaStatus) => {
      expect(inferWorkRights(visaStatus, "India")).toEqual(UNKNOWN);
    },
  );
});

describe("a list of countries beside a citizenship word", () => {
  it.each<[string, string[]]>([
    ["US, UK citizen", ["US", "GB", "IE"]],
    ["Canadian, British citizen", ["CA", "GB", "IE"]],
    ["Italian, US citizen", [...freeMovementCountries("IT"), "US"]],
    ["Citizen: US, Canada", ["US", "CA"]],
    ["Citizenship: USA, Canada", ["US", "CA"]],
    ["Citizen of India, Canada", ["IN", "CA"]],
    ["Dual citizenship: USA, Germany", ["US", ...EEA_AND_CH]],
    ["US, UK, Canadian citizen", ["US", "GB", "IE", "CA"]],
    ["Citizen: US, Canada, Mexico", ["US", "CA", "MX"]],
    ["Permanent resident: US, Canada", ["US", "CA"]],
    ["Canada, US PR", ["CA", "US"]],
  ])("reads every country of %j", (visaStatus, countries) => {
    expect(inferWorkRights(visaStatus, "").countries.sort()).toEqual(
      [...new Set(countries)].sort(),
    );
    expect(inferWorkRights(visaStatus, "").known).toBe(true);
  });

  it("doesn't take a country in a bracket of its own for the citizenship after it", () => {
    expect(inferWorkRights("Blue Card (Germany), Indian citizen", "India")).toEqual({
      countries: ["IN"],
      known: true,
    });
  });

  it("leaves a clause that says something else apart", () => {
    expect(inferWorkRights("Citizen of India, based in the US", "United States")).toEqual({
      countries: ["IN"],
      known: true,
    });
    expect(inferWorkRights("Indian citizen, Canada", "")).toEqual({
      countries: ["IN"],
      known: true,
    });
  });
});

describe("home stands in only when no other country is named", () => {
  it.each<[string, string, string[]]>([
    ["Citizen (India)", "United States", ["IN"]],
    ["Citizen India", "United States", ["IN"]],
    ["Citizen - India", "United States", ["IN"]],
    ["Nationality (Indian)", "United States", ["IN"]],
    ["PR (Canada)", "United States", ["CA"]],
    ["Permanent resident (Canada)", "United States", ["CA"]],
    ["Right to work: UK", "India", ["GB"]],
    ["Work authorization: UK", "India", ["GB"]],
    ["UK right to work", "India", ["GB"]],
    ["No sponsorship required for UK", "India", ["GB"]],
    ["Authorised to work (UK)", "India", ["GB"]],
    ["Authorized to work: US and Canada", "India", ["US", "CA"]],
    ["Eligible to work for any US employer", "India", ["US"]],
    ["Authorized to work in the US, Canada", "India", ["US", "CA"]],
    ["Authorized to work: Yes", "India", ["IN"]],
    ["Authorized to work for any employer", "India", ["IN"]],
    ["Authorized to work for any employer in the US", "India", ["US"]],
    ["No sponsorship needed while in Germany", "India", ["DE"]],
    ["Permanent resident (since 2019)", "Canada", ["CA"]],
  ])("reads %j living in %j as %j", (visaStatus, country, countries) => {
    expect(inferWorkRights(visaStatus, country)).toEqual({ countries, known: true });
  });

  it("reads a country in brackets beside a visa", () => {
    expect(inferWorkRights("Citizenship (India), H-1B", "United States")).toEqual({
      countries: ["IN"],
      known: true,
    });
  });

  it.each<[string, string]>([
    ["Citizen (Narnia)", "India"],
    ["Citizen of Narnia", "India"],
    ["Permanent resident (Narnia)", "Canada"],
  ])("reads a country it can't place in %j as unknown", (visaStatus, country) => {
    expect(inferWorkRights(visaStatus, country)).toEqual(UNKNOWN);
  });

  it("reads text that isn't a place after in, a colon, a dash or is as no other country", () => {
    // N1 (fix round 2): only a country, a demonym, a code or a city or state is a place. Anything else
    // is not one, and home stands in. This row used to read as unknown.
    expect(inferWorkRights("Authorized to work in Narnia", "India")).toEqual({
      countries: ["IN"],
      known: true,
    });
  });

  it("doesn't read where someone is based as a citizenship", () => {
    expect(inferWorkRights("Citizen based in the US", "India")).toEqual({
      countries: ["IN"],
      known: true,
    });
  });
});

describe("text written in capitals", () => {
  it.each<[string, string, string[]]>([
    ["I AM A CITIZEN", "India", ["IN"]],
    ["I AM CITIZEN", "India", ["IN"]],
    ["AM CITIZEN", "India", ["IN"]],
    ["MY CITIZENSHIP IS INDIAN", "Canada", ["IN"]],
    ["MY NATIONALITY: INDIAN", "Canada", ["IN"]],
    ["I AM A PERMANENT RESIDENT", "Canada", ["CA"]],
    ["IS A CITIZEN", "India", ["IN"]],
    ["BE A CITIZEN", "India", ["IN"]],
    ["US CITIZEN", "India", ["US"]],
    ["INDIAN CITIZEN", "Canada", ["IN"]],
    ["UK CITIZEN", "India", ["GB", "IE"]],
  ])("reads %j living in %j as %j", (visaStatus, country, countries) => {
    expect(inferWorkRights(visaStatus, country)).toEqual({ countries, known: true });
  });

  it("reads NO before a status word as a no", () => {
    expect(inferWorkRights("NO PR", "Canada")).toEqual(UNKNOWN);
    expect(inferWorkRights("No PR", "Canada")).toEqual(UNKNOWN);
  });

  it("still reads a mixed-case citizen at home", () => {
    expect(inferWorkRights("I am a citizen", "Germany").countries).toEqual(EEA_AND_CH);
  });
});

describe("abbreviations and titles", () => {
  it.each<[string, string[]]>([
    ["u.s. citizen", ["US"]],
    ["U.S. citizen", ["US"]],
    ["U.K. citizen", ["GB", "IE"]],
    ["u.s.a. citizen", ["US"]],
    ["St. Lucia citizen", ["LC"]],
  ])("reads %j", (visaStatus, countries) => {
    expect(inferWorkRights(visaStatus, "India")).toEqual({ countries, known: true });
  });

  it("still ends a clause at a full stop", () => {
    expect(inferWorkRights("Indian citizen. Canadian PR.", "")).toEqual({
      countries: ["IN", "CA"],
      known: true,
    });
  });
});

describe("the word lists", () => {
  it("are shared and built on first use", () => {
    expect(countryNoise().has("based")).toBe(true);
    expect(countryNoise().has("india")).toBe(false);
    expect(noCountry().has("worldwide")).toBe(true);
    expect(PLACEHOLDER_COUNTRY.test("not specified")).toBe(true);
    expect(PLACEHOLDER_COUNTRY.test("india")).toBe(false);
    expect(countryNoise()).toBe(countryNoise());
  });
});

describe("fix round 2", () => {
  const US_USER = "United States";

  it.each([
    "Legally authorized to work in this country",
    "Authorized to work in this country",
    "Authorized to work in my home country",
    "Authorized to work in country of residence",
    "Authorized to work in any capacity",
    "Will not require sponsorship in the future",
    "No sponsorship needed in the future",
    "No sponsorship required in future",
    "Work authorization: Authorized",
    "Work authorization: Authorized to work for any employer",
    "Work authorization: No sponsorship required",
    "Authorized to work: Unrestricted",
    "Authorized to work: Yes",
    "Authorized to work (Yes)",
    "Authorized to work [Yes]",
  ])("N1: %j for a user in the US is the US", (visaStatus) => {
    expect(inferWorkRights(visaStatus, US_USER)).toEqual({ countries: ["US"], known: true });
  });

  it.each<[string, string, string[]]>([
    ["Authorized to work in Toronto", "India", ["CA"]],
    ["Authorized to work in California", "India", ["US"]],
    ["Permanent resident in Toronto", "India", ["CA"]],
  ])("N1: a city or state is a place: %j living in %j", (visaStatus, country, countries) => {
    expect(inferWorkRights(visaStatus, country)).toEqual({ countries, known: true });
  });

  it.each<[string, string]>([
    ["Authorized to work in Europe", "India"],
    ["Authorized to work in another country", "India"],
    ["Authorized to work in other countries", "India"],
    ["Citizen: Other", "India"],
    ["Citizenship: Dual", "India"],
    ["Citizen: Berlin", "India"],
    ["Citizen of Berlin", "India"],
    ["PR in progress", "Canada"],
    ["Green card: not yet", "India"],
    ["Green card: never", "India"],
    ["Green card: pending", "India"],
    ["Green card: in process", "India"],
    ["Green card - waiting", "India"],
    ["Green card: applying", "India"],
    ["Green card: applied", "India"],
    ["Work permit: No", "India"],
    ["Work permit? No", "Germany"],
    ["Green card (No)", "India"],
    ["Citizen (No)", "India"],
    ["Work permit (N/A)", "India"],
    // A declined or worldwide answer may hide another citizenship: never home, never a false block.
    ["Citizen: Prefer not to say", "Germany"],
    ["Citizen: Worldwide", "India"],
    ["Citizenship: Declined to state", "United States"],
    ["Citizen: Global", ""],
    ["Citizen: Anywhere", "India"],
    ["Citizen: International", "Germany"],
    ["Citizenship: Decline to answer", "United Kingdom"],
    ["Citizenship: Declined to answer", "Germany"],
    ["Citizenship: Not disclosed", "Germany"],
    ["Citizen: Private", "India"],
    ["Citizenship: Confidential", "Australia"],
    ["Permanent resident: Prefer not to say", "Canada"],
  ])("a place or an answer that isn't a yes reads as nothing: %j in %j", (visaStatus, country) => {
    expect(inferWorkRights(visaStatus, country)).toEqual(UNKNOWN);
  });

  it.each<[string, string, string[]]>([
    ["Citizenship: Yes", "India", ["IN"]],
    ["Citizen of this country", "India", ["IN"]],
    ["PR is approved", "Canada", ["CA"]],
  ])(
    "an answer that isn't a place or a decline stays home: %j in %j",
    (visaStatus, country, countries) => {
      expect(inferWorkRights(visaStatus, country)).toEqual({ countries, known: true });
    },
  );

  it("O1: a status that isn't held yet adds nothing and never the US", () => {
    expect(inferWorkRights("Citizen, Green card: not yet", "India")).toEqual({
      countries: ["IN"],
      known: true,
    });
    expect(inferWorkRights("Green card: in process", "India").countries).not.toContain("US");
    expect(inferWorkRights("Indian citizen; Green card: pending", "").countries).toEqual(["IN"]);
  });

  it.each<[string, string, string[]]>([
    ["Citizen - no sponsorship needed", "Germany", EEA_AND_CH],
    ["Citizen - no visa required", "United Kingdom", ["GB", "IE"]],
    ["Citizen - no sponsorship required", "Australia", ["AU", "NZ"]],
    ["Citizen: no sponsorship needed", "Germany", EEA_AND_CH],
    ["Citizen is not an issue, no sponsorship needed", "Germany", EEA_AND_CH],
    ["Citizen - no work permit needed", "France", freeMovementCountries("FR")],
    ["Citizen: Yes", "Germany", EEA_AND_CH],
  ])("N2: %j living in %j reads the citizen at home", (visaStatus, country, countries) => {
    expect(inferWorkRights(visaStatus, country)).toEqual({ countries, known: true });
  });

  it.each<[string, string, string[]]>([
    ["Citizen ID holder", "India", ["IN"]],
    ["National ID holder", "India", ["IN"]],
    ["Citizen IT professional", "India", ["IN"]],
    ["Citizen US remote", "India", ["IN"]],
    ["PR ID card", "Canada", ["CA"]],
    // A code that ends the clause or sits before a separator is still a country.
    ["Citizen CA", "United States", ["CA"]],
    ["Citizen US", "India", ["US"]],
    ["Citizen US / Canada", "India", ["US", "CA"]],
  ])("N3: %j living in %j", (visaStatus, country, countries) => {
    expect(inferWorkRights(visaStatus, country)).toEqual({ countries, known: true });
  });

  it.each<[string, string, string[]]>([
    ["Authorized to work for US companies in India", "India", ["IN"]],
    ["Authorized to work for US employers in India", "Germany", ["IN"]],
    ["Eligible to work for any US employer", "India", ["US"]],
    ["Authorized to work for US companies", "India", ["US"]],
    ["No sponsorship required for UK", "India", ["GB"]],
  ])("N4: %j living in %j", (visaStatus, country, countries) => {
    expect(inferWorkRights(visaStatus, country)).toEqual({ countries, known: true });
  });

  // A place is read from where the text starts: "employer in the UK" is no city, so the list
  // after "in" is still read.
  it.each<[string, string[]]>([
    ["Authorized to work for any employer in the UK and Ireland", ["GB", "IE"]],
    ["Authorized to work for any employer in the UK and in Ireland", ["GB", "IE"]],
    ["Authorized to work for employers in the UK and Ireland", ["GB", "IE"]],
    ["Authorized to work in Greater London", ["GB"]],
    ["Authorized to work in New South Wales", ["AU"]],
  ])("a place starts at its first word: %j", (visaStatus, countries) => {
    expect(inferWorkRights(visaStatus, "India")).toEqual({ countries, known: true });
  });

  it.each<[string, SponsorshipNeed]>([
    ["Work permit: No", "unknown"],
    ["Work permit? No", "unknown"],
    ["Employment Pass: No", "unknown"],
    ["Blue Card: No", "unknown"],
    // As at 1affb79: a visa type that was always read, and "visa: no".
    ["H-1B: No", "no_need"],
    ["Visa: no", "no_need"],
    ["Requires sponsorship? No", "no_need"],
    ["Work permit: pending", "unknown"],
  ])("N5: sponsorshipNeed reads %j as %s", (visaStatus, need) => {
    expect(sponsorshipNeed(visaStatus)).toBe(need);
  });

  it("N6: a country that only a list item brought gives way to a visa for it", () => {
    expect(inferWorkRights("Citizen of India, USA (H-1B)", US_USER)).toEqual({
      countries: ["IN"],
      known: true,
    });
    expect(inferWorkRights("Citizenship: India, US (H-1B)", US_USER)).toEqual({
      countries: ["IN"],
      known: true,
    });
    expect(inferWorkRights("Bay Area, US, Indian citizen on H-1B", US_USER)).toEqual({
      countries: ["IN"],
      known: true,
    });
  });

  it("N6: a country the text names on its own still clashes with a visa for it", () => {
    expect(inferWorkRights("US citizen, H-1B", "India")).toEqual(UNKNOWN);
    expect(inferWorkRights("Citizen of India, US citizen (H-1B)", US_USER)).toEqual(UNKNOWN);
  });

  it.each<[string, string, string[]]>([
    ["Authorized to work (Yes)", US_USER, ["US"]],
    ["Citizen (Yes)", "Germany", EEA_AND_CH],
    ["Authorized to work (y)", US_USER, ["US"]],
    ["Authorized to work (true)", US_USER, ["US"]],
  ])("N7: an answer in brackets is no place: %j", (visaStatus, country, countries) => {
    expect(inferWorkRights(visaStatus, country)).toEqual({ countries, known: true });
  });

  it("N7: a capitalised place in brackets still leaves home out", () => {
    expect(inferWorkRights("Citizen (Narnia)", "India")).toEqual(UNKNOWN);
    expect(inferWorkRights("Authorized to work (Narnia)", "India")).toEqual(UNKNOWN);
  });
});

describe("fix round 3", () => {
  const US_USER = "United States";

  // R1: a named permit answered "No" is read before "no visa needed", so the name isn't left behind as a held visa.
  it.each<[string, string, string[]]>([
    ["Skilled Worker visa: No", "United Kingdom", ["GB"]],
    ["Tier 2 sponsorship: No", "United Kingdom", ["GB"]],
    ["Tier 2 visa: No", "United Kingdom", ["GB"]],
    ["Need Skilled Worker visa: No", "United Kingdom", ["GB"]],
    ["Skilled Worker visa? No", "United Kingdom", ["GB"]],
    ["TSS visa: No", "Australia", ["AU"]],
    ["482 visa: No", "Australia", ["AU"]],
    ["E-3 visa: No", US_USER, ["US"]],
    ["O-1 visa: No", US_USER, ["US"]],
    ["Blue Card visa: No", "Germany", ["DE"]],
    ["Work permit visa: No", "Germany", ["DE"]],
    ["British citizen, Skilled Worker visa: No", "United Kingdom", ["GB", "IE"]],
  ])("R1: %j (living in %j) holds no visa", (visaStatus, country, countries) => {
    expect(inferWorkRights(visaStatus, country)).toEqual({ countries, known: true });
  });

  it.each<[string, SponsorshipNeed]>([
    ["Skilled Worker visa: No", "no_need"],
    ["Tier 2 sponsorship: No", "no_need"],
    ["TSS visa: No", "no_need"],
    ["E-3 visa: No", "no_need"],
    ["O-1 visa: No", "no_need"],
    ["Blue Card visa: No", "no_need"],
    ["Work permit visa: No", "no_need"],
    ["H-1B: No", "no_need"],
    ["OPT: no", "no_need"],
    ["Visa: no", "no_need"],
    // A bare "No" after a name outside the answered visa types says nothing, as at 1affb79.
    ["Work permit: No", "unknown"],
    ["Employment Pass: No", "unknown"],
    ["Blue Card: No", "unknown"],
    ["E-3: No", "unknown"],
    // O1: the same answers in brackets.
    ["Work permit (N/A)", "unknown"],
    ["Work permit (No)", "unknown"],
    ["Swiss citizen; work permit (n/a)", "unknown"],
    ["Citizen, work visa (none)", "unknown"],
    ["Employment Pass (N/A)", "unknown"],
    ["Blue Card (none)", "unknown"],
    // As "H-1B: N/A" (ruled in at Task 1): a visa type named with an empty answer is not held.
    ["H-1B (N/A)", "unknown"],
  ])("R1 and O1: sponsorshipNeed(%j) is %s", (visaStatus, expected) => {
    expect(sponsorshipNeed(visaStatus)).toBe(expected);
  });

  it("R9: the answered visa types come from the permit table", async () => {
    const { WORK_PERMITS } = await import("../src/lib/geo/work-permits.js");
    const answered = WORK_PERMITS.filter((permit) => permit.answeredNo).flatMap(
      (permit) => permit.names,
    );
    expect(answered).toEqual(expect.arrayContaining(["H-1B", "OPT", "CPT", "F-1", "J-1", "L-1"]));
    expect(answered).not.toContain("Employment Pass");
    expect(answered).not.toContain("work permit");
    expect(answered).not.toContain("Blue Card");
  });

  // R2: after ":", "?", "-" or "is", home stands in only for a plain yes-type answer.
  it.each<[string, string]>([
    ["Citizenship: Prefer not to disclose", "Germany"],
    ["Citizenship: Rather not say", "Germany"],
    ["Citizenship: I'd rather not say", "Germany"],
    ["Citizenship: Not specified", "Germany"],
    ["Citizenship: Unspecified", "Germany"],
    ["Citizenship: Withheld", "Germany"],
    ["Citizenship: Redacted", "Germany"],
    ["Citizenship: Available on request", "Germany"],
    ["Citizenship: See resume", "Germany"],
    ["Citizenship: Will discuss", "Germany"],
    ["Citizen: World", "India"],
    ["Citizen: Swizerland", "India"],
    ["Citizen? Rather not say", "Germany"],
    ["Citizen - not specified", "Germany"],
    ["Citizen is classified", "Germany"],
    ["Permanent resident: Rather not say", "Canada"],
    ["PR: See resume", "Canada"],
  ])(
    "R2: an answer that is no yes and no country reads as nothing: %j in %j",
    (status, country) => {
      expect(inferWorkRights(status, country)).toEqual(UNKNOWN);
    },
  );

  it.each<[string, string, string[]]>([
    ["Citizenship: Yes", "India", ["IN"]],
    ["Citizen: Y", "India", ["IN"]],
    ["Citizen: true", "India", ["IN"]],
    ["Citizen? Yes", "India", ["IN"]],
    ["Citizen - yes", "India", ["IN"]],
    ["Citizen: Holder", "India", ["IN"]],
    ["Citizen: Approved", "India", ["IN"]],
    ["Citizen: Valid", "India", ["IN"]],
    ["Citizen: Granted", "India", ["IN"]],
    ["Citizen: Confirmed", "India", ["IN"]],
    ["Citizen: Here", "India", ["IN"]],
    ["Citizen of this country", "India", ["IN"]],
    ["Citizen of my country", "India", ["IN"]],
    ["Citizen: my country", "India", ["IN"]],
    ["Citizen: home country", "India", ["IN"]],
    ["PR is approved", "Canada", ["CA"]],
    ["Passport is valid", "India", ["IN"]],
    // The need words N2 pinned stay plain answers.
    ["Citizen is not an issue, no sponsorship needed", "Germany", EEA_AND_CH],
    ["Citizen - no sponsorship needed", "Germany", EEA_AND_CH],
    ["Citizen - no visa required", "United Kingdom", ["GB", "IE"]],
  ])("R2: a plain yes-type answer stays home: %j in %j", (status, country, countries) => {
    expect(inferWorkRights(status, country)).toEqual({ countries, known: true });
  });

  it("R2: a citizen who needs sponsorship abroad is still a citizen at home", () => {
    expect(inferWorkRights("Citizen - need sponsorship abroad", "Germany")).toEqual({
      countries: EEA_AND_CH,
      known: true,
    });
    expect(inferWorkRights("Citizen: needs sponsorship for jobs abroad", "Germany")).toEqual({
      countries: EEA_AND_CH,
      known: true,
    });
  });

  // R3: "my (home) country" before a named country is filler.
  it.each([
    "Eligible to work in my home country (India)",
    "Eligible to work in my home country, India",
    "Eligible to work in my home country: India",
    "Eligible to work in my home country of India",
    "Eligible to work in my home country India",
    "Authorized to work in my country (India)",
  ])("R3: %j for a user in the US is India", (status) => {
    expect(inferWorkRights(status, US_USER)).toEqual({ countries: ["IN"], known: true });
  });

  // R4: places after "in" read better; a non-place still leaves home.
  it.each<[string, string[]]>([
    ["Authorized to work in the state of California", ["US"]],
    ["Authorized to work in the province of Ontario", ["CA"]],
    ["Authorized to work in new jersey", ["US"]],
    ["Authorized to work in greater london", ["GB"]],
    ["Authorized to work in new south wales", ["AU"]],
    ["Authorized to work in Greater London", ["GB"]],
    ["Authorized to work in the Bay Area", ["IN"]],
    ["Authorized to work in the GTA", ["IN"]],
  ])("R4: %j living in India", (status, countries) => {
    expect(inferWorkRights(status, "India")).toEqual({ countries, known: true });
  });

  // R5: a dropped country takes the countries its free movement brought along.
  it.each<[string, string, string[]]>([
    ["London, UK, Indian citizen, Tier 2 visa", "United Kingdom", ["IN"]],
    ["Sydney, Australia, Indian citizen, TSS visa", "Australia", ["IN"]],
    ["Dublin, Ireland, Indian citizen, Critical Skills Employment Permit", "Ireland", ["IN"]],
  ])("R5: %j living in %j", (status, country, countries) => {
    expect(inferWorkRights(status, country)).toEqual({ countries, known: true });
  });

  // R7: a "not yet" or "in progress" cancels only the status it names.
  it.each<[string, string[]]>([
    ["US citizen - clearance in progress", ["US"]],
    ["US citizen - security clearance under review", ["US"]],
    ["Green card holder but not yet a citizen", ["US"]],
    ["Green card holder - not yet citizen", ["US"]],
  ])("R7: %j", (status, countries) => {
    expect(inferWorkRights(status, "India")).toEqual({ countries, known: true });
  });

  it.each(["PR in progress", "Green card in progress", "Citizenship under review"])(
    "R7: %j says nothing",
    (status) => {
      expect(inferWorkRights(status, "Canada")).toEqual(UNKNOWN);
    },
  );

  // O2: a multi-word place is read before a demonym.
  it("O2: British Columbia is Canada", () => {
    expect(inferWorkRights("Permanent resident in British Columbia", "India")).toEqual({
      countries: ["CA"],
      known: true,
    });
  });

  // O3: an "or" list, and "both", after "in".
  it.each<[string, string[]]>([
    ["Authorized to work in the UK or Ireland", ["GB", "IE"]],
    ["Authorized to work in the UK and Ireland", ["GB", "IE"]],
    ["Authorized to work in both the US and Canada", ["US", "CA"]],
    ["Authorized to work in the US or Canada", ["US", "CA"]],
  ])("O3: %j", (status, countries) => {
    expect(inferWorkRights(status, "India")).toEqual({ countries, known: true });
  });
});

describe("fix round 4", () => {
  const US_USER = "United States";

  // N1: after a yes-type word, the rest of the answer is read. A country there is the reading.
  it.each<[string, string, string[]]>([
    ["PR: Yes - Canada", US_USER, ["CA"]],
    ["PR: Yes (Australia)", "India", ["AU"]],
    ["Permanent resident: Yes (Australia)", "New Zealand", ["AU"]],
    ["Citizenship: Yes (US)", "Germany", ["US"]],
    ["Citizen: Yes - US", "India", ["US"]],
    ["Citizen: Yes India", US_USER, ["IN"]],
    ["Citizenship: Yes / India", US_USER, ["IN"]],
    ["Citizenship: Holder - India", US_USER, ["IN"]],
    ["Passport: Valid (India)", US_USER, ["IN"]],
    // Already home at 047b299, for the same reason.
    ["Citizenship: Yes (Indian)", US_USER, ["IN"]],
    ["Nationality: Yes - Indian", US_USER, ["IN"]],
    ["Citizen? Yes - UK", US_USER, ["GB", "IE"]],
    ["PR: approved - Canada", "India", ["CA"]],
    ["PR: granted in Canada", US_USER, ["CA"]],
    // The same answer with a comma before the country.
    ["Citizen: Yes, US", "India", ["US"]],
    ["PR: Yes, Canada", US_USER, ["CA"]],
    // The status word said again after its country is that status, not one held at home.
    ["Citizen: Yes - Indian citizen", US_USER, ["IN"]],
    ["Citizen: Indian citizen", US_USER, ["IN"]],
    ["PR: Canadian PR", US_USER, ["CA"]],
  ])("N1: %j living in %j names its country", (status, country, countries) => {
    expect(inferWorkRights(status, country)).toEqual({ countries, known: true });
  });

  it.each<[string, string, string[]]>([
    ["Citizen: Yes I am", "India", ["IN"]],
    ["Citizen: Yes.", "India", ["IN"]],
    ["PR: Yes - approved", "Canada", ["CA"]],
    ["Citizen: Yes - my country", "India", ["IN"]],
    ["Citizen: Yes - no restrictions", "India", ["IN"]],
    ["Citizen: Yes - no sponsorship needed", "India", ["IN"]],
    ["Citizen: needs sponsorship for jobs in Canada", "India", ["IN"]],
    // Fix round 5 (Q3): a detail after the yes that names no country and doesn't withhold leaves home.
    ["Citizen: Yes - Narnia", "India", ["IN"]],
  ])("N1: %j living in %j, with only more yes after it, is home", (status, country, countries) => {
    expect(inferWorkRights(status, country)).toEqual({ countries, known: true });
  });

  it.each<[string, string]>([
    ["Citizen: Yes - see resume", "India"],
    ["PR: Yes - other", "Canada"],
    ["Citizen: Yes - dual", "India"],
    ["Citizen: Yes / No", "India"],
    ["Citizen: Yes - California", "India"],
    // A birthplace is no claim to that country's citizenship.
    ["Citizen: Yes born in India", US_USER],
    ["Citizen: born in India", US_USER],
  ])("N1: %j living in %j, with something else after the yes, says nothing", (status, country) => {
    expect(inferWorkRights(status, country)).toEqual(UNKNOWN);
  });

  // N2: "and" after the user's own country adds to it; "(X)", ": X", "of X", "is X" and a lone ", X" rename it.
  it.each<[string, string, string[]]>([
    ["Authorized to work in this country and Canada", US_USER, ["CA", "US"]],
    ["Authorized to work in this country and the UK", US_USER, ["GB", "US"]],
    ["Authorized to work in this country, Canada and Mexico", US_USER, ["CA", "MX", "US"]],
    ["Authorized to work in this country, Canada, Mexico", US_USER, ["CA", "MX", "US"]],
    ["Authorized to work in my home country and Canada", "India", ["CA", "IN"]],
    ["Authorized to work in my home country and the EU", "India", [...EU_MEMBERS, "IN"]],
    ["Citizen of this country and India", US_USER, ["IN", "US"]],
  ])("N2: %j living in %j keeps the home country", (status, country, countries) => {
    expect(inferWorkRights(status, country)).toEqual({ countries, known: true });
  });

  it.each<[string, string[]]>([
    ["Authorized to work in this country (Canada)", ["CA"]],
    ["Authorized to work in this country: Canada", ["CA"]],
    ["Authorized to work in this country, Canada", ["CA"]],
    ["Citizen of this country (India)", ["IN"]],
    ["Citizen of my country, India", ["IN"]],
  ])("N2: %j for a user in the US renames the home country", (status, countries) => {
    expect(inferWorkRights(status, US_USER)).toEqual({ countries, known: true });
  });

  // N4: on a clash, only the list item that brought the visa's country is left out.
  it.each<[string, string[]]>([
    ["Citizen of India, Canada, USA (H-1B)", ["IN", "CA"]],
    ["Citizenship: India, Canada, US (H-1B)", ["IN", "CA"]],
    ["Citizen of India, UK, USA (H-1B)", ["IN", "GB", "IE"]],
    ["Citizen of India, Germany, US (H-1B)", ["IN", ...EEA_AND_CH]],
  ])("N4: %j for a user in the US keeps the other citizenships", (status, countries) => {
    expect(inferWorkRights(status, US_USER)).toEqual({ countries, known: true });
  });

  // N8: a held status with a detail after it is still held at home.
  it.each([
    "Permanent resident: since 2019",
    "Permanent Resident: Active",
    "Permanent resident - 10 years",
    "Permanent resident: Lawful",
    "Permanent resident: conditional",
    "Permanent resident: 2019",
    "Permanent resident: valid until 2030",
    "Citizen is fine",
    "Citizen - full work rights",
    "Citizen: Full",
    "Citizen: unrestricted",
    "Citizen: OK",
    "Citizen: naturalized",
    "Citizen: naturalised",
    "Citizen: by birth",
    "Citizen: birth",
    "Citizen: born",
    "Citizen: native",
    "Citizen: birthright",
    "Citizen: since birth",
  ])("N8: %j for a user in the US is the US", (status) => {
    expect(inferWorkRights(status, US_USER)).toEqual({ countries: ["US"], known: true });
  });

  it.each(["Citizen: US-born", "Citizen: Natural-born US"])(
    "N8: %j names the US for a user in India",
    (status) => {
      expect(inferWorkRights(status, "India")).toEqual({ countries: ["US"], known: true });
    },
  );

  it("reads hostile answers in linear time", () => {
    const started = performance.now();
    for (const piece of [
      "citizen: yes ",
      "citizen: yes - ",
      "citizen: yes and ",
      "citizen: yes, us, ",
      "pr: granted in ",
      "citizen: naturalborn ",
      "citizen: full work rights ",
      "in this country and ",
      "authorized to work in this country, ",
      "citizen of india, canada, ",
      "(h-1b) citizen of us, ",
    ]) {
      inferWorkRights(piece.repeat(20_000), "India");
    }
    inferWorkRights(`Citizen: Yes${" ".repeat(1990)}x`, "India");
    inferWorkRights(`Citizen: Yes${" -".repeat(995)}x`, "India");
    inferWorkRights(`Citizen: ${"a".repeat(1980)}born`, "India");
    inferWorkRights(`Citizen: ${"1".repeat(1990)} years`, "India");
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe("fix round 5", () => {
  const US_USER = "United States";

  // Q1: a conjunction after the yes, with no country after it, ends the answer; need words there are
  // about sponsorship. Each row reads as at 49dee84.
  it.each<[string, string, string[]]>([
    ["Citizen: Yes and no sponsorship needed", "France", EEA_AND_CH],
    ["Citizen: Yes and no sponsorship needed", "United Kingdom", ["GB", "IE"]],
    ["Citizen: Yes and no visa needed", "Germany", EEA_AND_CH],
    ["Citizen: Yes so no sponsorship needed", "Germany", EEA_AND_CH],
    ["Citizen: Yes plus no visa needed", "Germany", EEA_AND_CH],
    ["Citizen: Yes but need sponsorship abroad", "Germany", EEA_AND_CH],
    ["Citizen: Yes though need sponsorship elsewhere", "Germany", EEA_AND_CH],
    ["Citizen: Yes however need sponsorship abroad", "Germany", EEA_AND_CH],
    ["Citizen: Yes but require sponsorship outside the EU", "Germany", EEA_AND_CH],
    ["Citizen: Yes but I need sponsorship abroad", "Australia", ["AU", "NZ"]],
    ["Citizen: Yes and need visa sponsorship overseas", "United Kingdom", ["GB", "IE"]],
    ["Citizen: Yes but need sponsorship in the US", "India", ["IN"]],
    ["Citizen: Yes but need sponsorship in Canada", "United Kingdom", ["GB", "IE"]],
    [
      "Citizenship: Yes but would need sponsorship in the US",
      "Ireland",
      freeMovementCountries("IE"),
    ],
    ["Permanent resident: Yes but need sponsorship in the US", "Canada", ["CA"]],
    ["Permanent resident: Yes but need sponsorship abroad", "Canada", ["CA"]],
    ["Citizen: Yes and need sponsorship for US roles", "Germany", EEA_AND_CH],
    ["Citizen: Yes and not an issue", "Germany", EEA_AND_CH],
    ["Citizen: Yes but", "Germany", EEA_AND_CH],
  ])("Q1: %j living in %j stays home", (status, country, countries) => {
    expect(inferWorkRights(status, country)).toEqual({ countries, known: true });
  });

  // Q2: the answer's own status word after the yes is filler; a two-letter code counts only as the
  // whole rest; a state code of the user's own country is home.
  it.each<[string, string, string[]]>([
    ["Permanent resident: Yes - PR since 2019", US_USER, ["US"]],
    ["PR: Yes - PR card", US_USER, ["US"]],
    ["PR: Yes - PR holder", US_USER, ["US"]],
    ["PR: Yes - PR", US_USER, ["US"]],
    ["Permanent resident: Yes - PR card holder", "Canada", ["CA"]],
    ["Permanent resident: approved - PR card", "Canada", ["CA"]],
    ["PR: approved PR", "Canada", ["CA"]],
    ["Permanent resident: Yes - CA resident", US_USER, ["US"]],
    ["Permanent resident: Yes - MA resident", US_USER, ["US"]],
    ["Permanent resident: Yes - CO", US_USER, ["US"]],
    ["Permanent resident: Yes - GA", US_USER, ["US"]],
    ["Permanent resident: Yes - DE", US_USER, ["US"]],
    ["PR: granted in CA", US_USER, ["US"]],
    ["Permanent resident: Yes - MA resident since 2019", US_USER, ["US"]],
    ["Permanent resident: Yes - CA resident since 2019", US_USER, ["US"]],
  ])("Q2: %j living in %j is home", (status, country, countries) => {
    expect(inferWorkRights(status, country)).toEqual({ countries, known: true });
  });

  it.each<[string, string, string[]]>([
    // A code that is the whole rest is still a country when it is no state of the user's own.
    ["PR: Yes - CA", "India", ["CA"]],
    ["Citizen: Yes - US citizen", "India", ["US"]],
    ["Citizen: Yes - US passport", "India", ["US"]],
    // A code right before the status word names it too, with no home added.
    ["Citizen: Yes - US citizen since 2010", "India", ["US"]],
    ["Citizen: Yes - US citizen since 2010", "Australia", ["US"]],
    ["Permanent resident: Yes - CA resident since 2019", "India", ["CA"]],
    // Only US state codes are home: elsewhere a code that is the whole rest is a country.
    ["PR: Yes - BE", "Germany", ["BE"]],
  ])("Q2: %j living in %j names its country", (status, country, countries) => {
    expect(inferWorkRights(status, country)).toEqual({ countries, known: true });
  });

  // Q3: after the yes, only text that withholds or doubts is unread; any other detail leaves home.
  it.each([
    "Permanent resident: Yes - card holder",
    "Permanent resident: Yes - 10 year card",
    "Permanent resident: Yes - card expires 2030",
    "Permanent resident: Yes - expires 2030",
    "Permanent resident: Yes - LPR",
    "Permanent resident: Yes - I-551",
    "Permanent resident: Yes - EB-1",
    "Permanent resident: approved - EB2",
    "Permanent resident: approved via marriage",
    "Permanent resident: Yes - through marriage",
    "Permanent resident: Yes - employment based",
    "Permanent resident: granted 2019 via family",
    "Permanent resident: valid until Dec 2030",
    "Permanent resident: Yes - valid until Dec 2030",
    "Permanent resident: valid - renewing",
    "Permanent resident: Yes - renewed 2024",
    "Permanent resident: approved in March 2019",
    "Permanent resident: granted in Jan 2020",
    "Permanent resident: Yes - since March 2019",
  ])("Q3: %j for a user in the US is the US", (status) => {
    expect(inferWorkRights(status, US_USER)).toEqual({ countries: ["US"], known: true });
  });

  it.each<[string, string, string[]]>([
    ["PR: Yes - landed immigrant", "Canada", ["CA"]],
    ["PR: Yes - Express Entry", "Canada", ["CA"]],
    ["PR: Yes - landed 2019", "Canada", ["CA"]],
    ["Permanent resident: Yes - indefinite leave", "United Kingdom", ["GB"]],
    ["Permanent resident: Yes - 189 visa", "Australia", ["AU"]],
    ["Citizen: Yes - by descent", "United Kingdom", ["GB", "IE"]],
    ["Citizen: Yes - by marriage", US_USER, ["US"]],
    ["Citizen: Yes - via naturalization", US_USER, ["US"]],
    ["Citizen: Yes - passport holder", US_USER, ["US"]],
    ["Citizen: Yes - certificate", US_USER, ["US"]],
  ])("Q3: %j living in %j is home", (status, country, countries) => {
    expect(inferWorkRights(status, country)).toEqual({ countries, known: true });
  });

  it.each<[string, string]>([
    ["Citizen: Yes - ask me", "India"],
    ["Citizen: Yes - available on request", "India"],
    ["Citizen: Yes - n/a", "India"],
    ["Citizen: Yes - not sure?", "India"],
    ["Citizen: Yes?", "India"],
    ["Permanent resident: Yes - Canada?", US_USER],
  ])("Q3: %j living in %j withholds, so it says nothing", (status, country) => {
    expect(inferWorkRights(status, country)).toEqual(UNKNOWN);
  });

  // Q4: "native" is a yes only alone or before the home country's demonym.
  it("Q4: a native speaker of a language is no citizen of anywhere", () => {
    expect(inferWorkRights("Citizen: Native English speaker", US_USER)).toEqual(UNKNOWN);
    expect(inferWorkRights("Citizen: Native American", US_USER)).toEqual({
      countries: ["US"],
      known: true,
    });
    expect(inferWorkRights("Citizen: Native American", "India")).toEqual(UNKNOWN);
  });

  // Q5: "<demonym>-born" counts for the home country, or for the US.
  it.each<[string, string, string[]]>([
    ["Citizen: Indian-born", "India", ["IN"]],
    ["Citizen: American-born", "India", ["US"]],
    ["Citizen: US-born", "India", ["US"]],
    ["Citizen: Yes - US-born", "India", ["US"]],
    ["Citizen: Yes - Indian-born", "India", ["IN"]],
  ])("Q5: %j living in %j", (status, country, countries) => {
    expect(inferWorkRights(status, country)).toEqual({ countries, known: true });
  });

  it.each(["Citizen: Indian-born", "Citizen: Canadian-born", "Citizen: Yes - Indian-born"])(
    "Q5: %j for a user in the US says nothing",
    (status) => {
      expect(inferWorkRights(status, US_USER)).toEqual(UNKNOWN);
    },
  );
});

// S1 (Task 2 re-review 5, carried to Part 2 Task 3): a two-letter code after a yes that the reader
// declines to count makes the answer unread, never home; a code is looked for only where the
// reading starts.
describe("S1: a country code after a yes", () => {
  it.each<[string, string, string[]]>([
    ["Citizen: Yes - US since 2010", "India", ["US"]],
    ["Citizen: Yes - US since 2010", "Germany", ["US"]],
    ["Citizen: Yes - Canada and US since 2010", "India", ["CA", "US"]],
    ["Citizen: Yes - US by birth", "India", ["US"]],
    ["Citizen: Yes - US and India by birth", "Germany", ["US", "IN"]],
    ["Permanent resident: Yes - CA since 2019", "India", ["CA"]],
  ])("%j living in %j names its country", (status, country, countries) => {
    expect(inferWorkRights(status, country)).toEqual({ countries, known: true });
  });

  it("reads a code followed by any other detail as unread, not as home", () => {
    expect(inferWorkRights("Citizen: Yes - US by naturalization", "India")).toEqual({
      countries: [],
      known: false,
    });
  });

  it("reads a code that names home, followed by any other detail, as home", () => {
    expect(inferWorkRights("Citizen: Yes - US by naturalization", "United States")).toEqual({
      countries: ["US"],
      known: true,
    });
  });

  it("still reads a US state code as home for a user in the US", () => {
    expect(inferWorkRights("Permanent resident: Yes - CA since 2019", "United States")).toEqual({
      countries: ["US"],
      known: true,
    });
  });
});

// Fix round 1, Minor 8: a capital country code that starts the rest of a yes, which the reader
// doesn't count, isn't home and isn't a US state at home, leaves the answer unread.
describe("Minor 8: a country code after a yes that the reader doesn't count", () => {
  it.each<[string, string]>([
    ["Citizen: Yes - IT since 2010", "India"],
    ["Citizen: Yes - IS since 2010", "India"],
    ["Citizen: Yes - AM since 2010", "India"],
    ["Citizen: Yes - IN since 2010", "Canada"],
  ])("%j living in %j says nothing", (status, country) => {
    expect(inferWorkRights(status, country)).toEqual(UNKNOWN);
  });

  it.each<[string, string, string[]]>([
    ["Citizen: Yes - IN since 2010", "India", ["IN"]],
    ["Citizen: Yes - DE since birth", "United States", ["US"]],
    ["Citizen: Yes - NO sponsorship needed", "Germany", EEA_AND_CH],
    ["Citizen: Yes - by descent", "United Kingdom", ["GB", "IE"]],
  ])("%j living in %j keeps its reading", (status, country, countries) => {
    expect(inferWorkRights(status, country)).toEqual({ countries, known: true });
  });
});

// Fix round 2, N1: a lookalike word ("BY", "IS", "IT") is no stray code when the answer from the
// yes word on is written in capitals, or when anything but "since", a year or a conjunction
// follows it.
describe("N1: an English word after a yes is no stray code", () => {
  it.each<[string, string, string[]]>([
    ["Citizen: YES BY BIRTH", "United States", ["US"]],
    ["Citizen: YES BY BIRTH", "Canada", ["CA"]],
    ["Citizen: YES BY BIRTH", "India", ["IN"]],
    ["Citizenship: YES - BY BIRTH", "United States", ["US"]],
    ["Citizen: YES - IS NATURALIZED", "United States", ["US"]],
    ["Citizen: YES BY BIRTH. Spouse on H-4", "United States", ["US"]],
    ["Citizen: YES BY BIRTH; Canadian citizen too", "United States", ["CA", "US"]],
    ["Citizen: YES BY BIRTH; Canadian citizen too", "India", ["CA", "IN"]],
    ["Citizen: YES BY BIRTH; US green card too", "Canada", ["US", "CA"]],
    ["Citizen: YES - BY BIRTH; also Canadian permanent resident", "United States", ["CA", "US"]],
    ["Citizen: Yes - IT professional; Canadian PR", "United States", ["CA", "US"]],
    ["Citizen: Yes - BY birth; also US green card", "Canada", ["US", "CA"]],
  ])("%j living in %j keeps home", (status, country, countries) => {
    expect(inferWorkRights(status, country)).toEqual({ countries, known: true });
  });

  it.each<[string, string]>([
    ["Citizen: Yes - IT since 2010", "India"],
    ["Citizen: Yes - IN since 2010", "Canada"],
    ["Citizen: Yes - IT 2010", "India"],
    ["Citizen: Yes - IT", "India"],
  ])("%j living in %j still says nothing", (status, country) => {
    expect(inferWorkRights(status, country)).toEqual(UNKNOWN);
  });
});

describe("impliedWorkCountries", () => {
  it.each<[string, Parameters<typeof profileWith>[0], string[]]>([
    [
      "a saved list, used as it is and cleaned",
      { location: { work_countries: ["gb", "GB", "XX"], visa_status: "H-1B", country: "India" } },
      ["GB"],
    ],
    [
      "a green card in the US",
      { location: { visa_status: "Green card holder", country: "United States" } },
      ["US"],
    ],
    [
      "US permanent residence",
      { location: { visa_status: "US permanent resident", country: "United States" } },
      ["US"],
    ],
    [
      "an EAD",
      { location: { visa_status: "Authorized to work in the US (EAD)", country: "United States" } },
      ["US"],
    ],
    [
      "US citizenship",
      { location: { visa_status: "US citizen", country: "United States" } },
      ["US"],
    ],
    [
      "an empty saved list and a status that names a country",
      { location: { work_countries: [], visa_status: "Canadian PR", country: "India" } },
      ["CA"],
    ],
    [
      "the matching visa status",
      { matching: { visa_status: "Canadian PR" }, location: { country: "Canada" } },
      ["CA"],
    ],
    [
      "a work visa, which is known and reaches no country",
      { location: { visa_status: "H-1B", country: "United States" } },
      [],
    ],
    ["no status, so the country they live in", { location: { country: "Brazil" } }, ["BR"]],
    [
      "a blank status, so the country they live in",
      { location: { visa_status: "  ", country: "Brazil" } },
      ["BR"],
    ],
    [
      "a status that says nothing usable, so the country they live in",
      { location: { visa_status: "Other", country: "Brazil" } },
      ["BR"],
    ],
    ["a state, read as its country", { location: { country: "California" } }, ["US"]],
    ["no status and a placeholder country", { location: { country: "N/A" } }, []],
    ["no status and no country", { location: {} }, []],
  ])("%s", (_name, parts, expected) => {
    expect(impliedWorkCountries(profileWith(parts))).toEqual(expected);
  });

  it("is empty for no profile", () => {
    expect(impliedWorkCountries(null)).toEqual([]);
  });

  it("returns a list the caller can change", () => {
    const profile = profileWith({ location: { work_countries: ["GB"] } });
    impliedWorkCountries(profile).push("US");
    expect(impliedWorkCountries(profile)).toEqual(["GB"]);
    expect(profile.location?.work_countries).toEqual(["GB"]);
  });
});

describe("knownWorkCountries", () => {
  it.each<[string, Parameters<typeof profileWith>[0], string[]]>([
    [
      "a saved list, used as it is and cleaned",
      { location: { work_countries: ["gb", "GB", "XX"], visa_status: "H-1B", country: "India" } },
      ["GB"],
    ],
    [
      "US citizenship",
      { location: { visa_status: "US citizen", country: "United States" } },
      ["US"],
    ],
    [
      "an empty saved list and a status that names a country",
      { location: { work_countries: [], visa_status: "Canadian PR", country: "India" } },
      ["CA"],
    ],
    [
      "a work visa, which is known and reaches no country",
      { location: { visa_status: "H-1B", country: "United States" } },
      [],
    ],
    ["no status: never the country they live in", { location: { country: "Germany" } }, []],
    [
      "a blank status: never the country they live in",
      { location: { visa_status: "", country: "Germany" } },
      [],
    ],
    [
      "a status that says nothing usable: never the country they live in",
      { location: { visa_status: "Other", country: "Brazil" } },
      [],
    ],
    ["no status and no country", { location: {} }, []],
  ])("%s", (_name, parts, expected) => {
    expect(knownWorkCountries(profileWith(parts))).toEqual(expected);
  });

  it("is empty for no profile", () => {
    expect(knownWorkCountries(null)).toEqual([]);
  });

  it("returns a list the caller can change", () => {
    const profile = profileWith({
      location: { visa_status: "US citizen", country: "United States" },
    });
    knownWorkCountries(profile).push("CA");
    expect(knownWorkCountries(profile)).toEqual(["US"]);
  });
});

describe("final review I1: a bare authorized is a right to work at home", () => {
  it.each([
    "Authorized",
    "authorized",
    "Authorised",
    "Work authorized",
    "Fully authorized",
    "Yes, authorized",
    "Legally authorized",
    "US work authorized",
    "US authorized",
    "Authorized in the US",
    "Authorized for US",
    "Work Authorized (US)",
  ])("%j in the US", (status) => {
    expect(inferWorkRights(status, "United States")).toEqual({ countries: ["US"], known: true });
  });

  it("a bare authorized names the country written beside it, or home", () => {
    expect(inferWorkRights("Authorized", "Germany")).toEqual({ countries: ["DE"], known: true });
    expect(inferWorkRights("UK authorised", "India")).toEqual({ countries: ["GB"], known: true });
    expect(inferWorkRights("Authorized", "")).toEqual({ countries: [], known: false });
  });

  it("a conditional permanent resident reads like a lawful one", () => {
    expect(inferWorkRights("Conditional permanent resident", "United States")).toEqual({
      countries: ["US"],
      known: true,
    });
    expect(inferWorkRights("Lawful permanent resident", "United States")).toEqual({
      countries: ["US"],
      known: true,
    });
  });

  it.each<[string, { countries: string[]; known: boolean }]>([
    ["Not authorized", { countries: [], known: true }],
    ["Not currently authorized", { countries: [], known: true }],
    ["Authorized: No", { countries: [], known: false }],
    ["Work authorized - no", { countries: [], known: false }],
    ["Authorized (No)", { countries: [], known: false }],
    ["Not yet authorized", { countries: [], known: false }],
    ["H-1B authorized", { countries: [], known: true }],
    ["OPT, authorized until 2026", { countries: [], known: true }],
  ])(
    "an authorized that is negated, not held or beside a visa stays as it was: %j",
    (status, rights) => {
      expect(inferWorkRights(status, "United States")).toEqual(rights);
    },
  );

  it.each([
    "Need sponsorship to be authorized",
    "Need sponsorship to be authorized to work",
    "Will need sponsorship to be authorized",
    "Authorized but need sponsorship",
    "Authorized, will need sponsorship later",
    "Work authorized; require sponsorship",
  ])("%j, which also needs a sponsor, says nothing sure (as at e54a155)", (status) => {
    expect(inferWorkRights(status, "United States")).toEqual({ countries: [], known: false });
  });

  it("a country named beside the authorization, or a citizenship, still counts with a need", () => {
    expect(
      inferWorkRights("Authorized to work in India; need sponsorship in the US", "India"),
    ).toEqual({ countries: ["IN"], known: true });
    expect(
      inferWorkRights("US citizen, authorized; need sponsorship abroad", "United States"),
    ).toEqual({ countries: ["US"], known: true });
  });
});

describe("final review I2: a negated citizenship is never a right at home", () => {
  it.each([
    "Not a US citizen on F-1",
    "Not a US citizen F-1",
    "Not a US citizen on OPT",
    "Not a US citizen on H-1B",
    "Not a citizen on H-1B",
    "I am not a US citizen on F-1",
    "Not an American citizen on H-1B",
  ])("%j reads the visa, which reaches no country", (status) => {
    expect(inferWorkRights(status, "United States")).toEqual({ countries: [], known: true });
  });

  it("the same holds outside the US", () => {
    expect(inferWorkRights("Not a German citizen on Blue Card", "Germany")).toEqual({
      countries: [],
      known: true,
    });
    expect(inferWorkRights("Not a UK citizen on Skilled Worker visa", "United Kingdom")).toEqual({
      countries: [],
      known: true,
    });
  });

  it("a negated citizenship with a country named says nothing about that country", () => {
    expect(inferWorkRights("Not an Indian citizen", "United States")).toEqual({
      countries: [],
      known: false,
    });
    expect(inferWorkRights("Not a citizen and need sponsorship", "United States")).toEqual({
      countries: [],
      known: true,
    });
  });

  it("what follows a negated citizenship is still read", () => {
    expect(inferWorkRights("Not a citizen but authorized to work", "United States")).toEqual({
      countries: ["US"],
      known: true,
    });
    expect(
      inferWorkRights("I'm not a US citizen but I am a green card holder", "United States"),
    ).toEqual({ countries: ["US"], known: true });
    expect(inferWorkRights("Not a US citizen or permanent resident", "United States")).toEqual({
      countries: [],
      known: false,
    });
  });

  it("a no-sponsorship phrase beside a citizenship still reads", () => {
    for (const status of [
      "No sponsorship needed, US citizen",
      "Do not require sponsorship as a US citizen",
      "Not on a visa, US citizen",
      "No visa needed as US citizen",
    ]) {
      expect(inferWorkRights(status, "United States"), status).toEqual({
        countries: ["US"],
        known: true,
      });
    }
  });
});

describe("final review S2: an answer that denies the status is no right", () => {
  it.each([
    "Yes - non-US",
    "legal alien",
    "Citizen: Yes - non-US",
    "Citizen: Yes - alien",
    "Citizen: legal alien",
    "Citizen: Yes - revoked",
    "Citizen: Yes - renounced",
    "Permanent resident: Yes - abandoned",
    "Permanent resident: Yes - surrendered",
    "Citizen: Yes - lost",
  ])("%j in the US", (status) => {
    expect(inferWorkRights(status, "United States").countries).not.toContain("US");
  });

  it("a plain yes still reads at home", () => {
    expect(inferWorkRights("Citizen: Yes", "United States")).toEqual({
      countries: ["US"],
      known: true,
    });
    expect(inferWorkRights("Permanent resident alien", "United States")).toEqual({
      countries: ["US"],
      known: true,
    });
  });
});

describe("final review I4: a saved list adds to what the visa status says", () => {
  it("joins the saved list and the countries a known status reaches, saved first", () => {
    expect(
      workRights(
        profileWith({
          location: {
            country: "United States",
            visa_status: "Green card holder",
            work_countries: ["IN"],
          },
        }),
      ),
    ).toEqual({ countries: ["IN", "US"], known: true });
  });

  it("a work visa adds nothing to the saved list", () => {
    expect(
      workRights(
        profileWith({
          location: { country: "United States", visa_status: "H-1B", work_countries: ["IN"] },
        }),
      ),
    ).toEqual({ countries: ["IN"], known: true });
  });

  it("a status that says nothing usable leaves the saved list as it is", () => {
    expect(
      workRights(
        profileWith({
          location: { country: "United States", visa_status: "Other", work_countries: ["IN"] },
        }),
      ),
    ).toEqual({ countries: ["IN"], known: true });
    expect(
      workRights(profileWith({ location: { country: "United States", work_countries: ["IN"] } })),
    ).toEqual({ countries: ["IN"], known: true });
  });

  it("a country in both is listed once", () => {
    expect(
      workRights(
        profileWith({
          location: { country: "Canada", visa_status: "Canadian PR", work_countries: ["CA", "GB"] },
        }),
      ),
    ).toEqual({ countries: ["CA", "GB"], known: true });
  });

  it("the profile page and the prefill show the same join", () => {
    const profile = profileWith({
      location: {
        country: "United States",
        visa_status: "Green card holder",
        work_countries: ["IN"],
      },
    });
    expect(knownWorkCountries(profile)).toEqual(["IN", "US"]);
    expect(impliedWorkCountries(profile)).toEqual(["IN", "US"]);
  });
});

describe("re-review N1: a negation covers every status it is joined to", () => {
  it.each([
    "Not a US citizen or lawful permanent resident",
    "Not a US citizen/green card holder",
    "Not a US citizen / green card holder",
    "No green card or US citizenship",
    "Don't have a green card or US passport",
    "Not a U.S. citizen, nor a permanent resident",
    "Not a lawful permanent resident",
    "Not a US lawful permanent resident or citizen",
    "Not a current green card holder",
    "Neither US citizen nor permanent resident",
    "Neither a US citizen nor a green card holder",
    "No US citizenship or green card",
    "I do not have US citizenship",
    "Without US citizenship",
  ])("%j says nothing about a right in the US", (status) => {
    expect(inferWorkRights(status, "United States")).toEqual({ countries: [], known: false });
  });

  it("a visa in the next clause is still read, so an H-1B holder needs a sponsor", () => {
    for (const status of [
      "Not a U.S. citizen or lawful permanent resident; on H-1B",
      "Not a US citizen/green card holder on H-1B",
      "Neither a US citizen nor a permanent resident, on OPT",
    ]) {
      expect(inferWorkRights(status, "United States"), status).toEqual({
        countries: [],
        known: true,
      });
    }
  });

  it("the same holds outside the US", () => {
    expect(
      inferWorkRights("Not a German citizen or lawful permanent resident", "Germany").countries,
    ).toEqual([]);
    expect(
      inferWorkRights("Not a UK citizen/permanent resident", "United Kingdom").countries,
    ).toEqual([]);
  });

  it.each([
    "No - US citizen",
    "No, US citizen",
    "No US citizen",
    "No I am a US citizen",
    "Need sponsorship: No US citizenship",
    "Need sponsorship: No lawful permanent resident",
    "Need sponsorship? No US passport holder",
    "Sponsorship: No - green card holder",
    "No sponsorship needed/US citizen",
    "No visa needed - lawful permanent resident",
    "Not on a visa/US citizen",
    "Not a citizen/authorized to work",
    "Lawful permanent resident/green card holder",
  ])("%j, where the no is an answer or about something else, still reads the US", (status) => {
    expect(inferWorkRights(status, "United States")).toEqual({ countries: ["US"], known: true });
  });
});

describe("re-review minor 3: a resident alien is a green card holder", () => {
  it.each([
    "Permanent resident: Yes - permanent resident alien",
    "Permanent resident: Yes - resident alien",
    "Green card: Yes - lawful permanent resident alien",
  ])("%j keeps the status", (status) => {
    expect(inferWorkRights(status, "United States")).toEqual({ countries: ["US"], known: true });
  });

  it.each([
    "Permanent resident: Yes - alien",
    "Permanent resident: Yes - nonresident alien",
    "Permanent resident: Yes - non-resident alien",
  ])("%j still withholds it", (status) => {
    expect(inferWorkRights(status, "United States").countries).toEqual([]);
  });
});
