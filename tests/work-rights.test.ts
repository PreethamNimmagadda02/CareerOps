import { describe, expect, it } from "vitest";

import { freeMovementCountries } from "../src/lib/geo/free-movement.js";
import type { Profile } from "../src/lib/profile-store.js";
import {
  cleanCountryCodes,
  countriesFromStatus,
  countryNoise,
  homeCountries,
  inferWorkRights,
  noCountry,
  PLACEHOLDER_COUNTRY,
  sponsorshipNeed,
  workRights,
  type SponsorshipNeed,
} from "../src/lib/work-rights.js";

/** The 27 EU members, Iceland, Liechtenstein, Norway and Switzerland: what a German citizen can reach. */
const EEA_AND_CH = freeMovementCountries("DE");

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
    ["H-1B, needs sponsorship", "India", [], true],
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
    const started = performance.now();
    for (const piece of [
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
    ]) {
      // A status is read up to 2,000 characters; sponsorshipNeed reads all of it.
      inferWorkRights(piece.repeat(20_000), "India");
      sponsorshipNeed(piece.repeat(20_000));
    }
    expect(performance.now() - started).toBeLessThan(2000);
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
    ["Authorized to work in Narnia", "India"],
    ["Permanent resident (Narnia)", "Canada"],
  ])("reads a country it can't place in %j as unknown", (visaStatus, country) => {
    expect(inferWorkRights(visaStatus, country)).toEqual(UNKNOWN);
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
