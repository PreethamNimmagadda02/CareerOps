import { describe, expect, it } from "vitest";

import {
  eligibilityContext,
  jobNeed,
  jobPlaces,
  judgeEligibility,
  parseEligibility,
  unknownEligibilityContext,
  type EligibilityContext,
  type EligibilityFacts,
} from "../src/lib/eligibility.js";
import { foldText, nameKey } from "../src/lib/geo/fold.js";
import { freeMovementCountries } from "../src/lib/geo/free-movement.js";
import { languageOptions } from "../src/lib/geo/languages.js";
import { SUBDIVISIONS } from "../src/lib/geo/subdivisions.js";
import type { Profile } from "../src/lib/profile-store.js";
import type { WorkRights } from "../src/lib/work-rights.js";
import { EXCLUSION_CUE_WORDS, LANGUAGE_VARIANT_WORDS } from "../src/lib/world-words.js";
import { growth, LINEAR } from "./helpers/growth.js";

const ctx = (rights: WorkRights, home: string[], languages: string[] = []): EligibilityContext => ({
  rights,
  languages,
  home,
});

/** Nothing in the posting matters: it sponsors visas and isn't remote. */
const quiet = (over: Partial<EligibilityFacts> = {}): EligibilityFacts => ({
  sponsorship: { value: "yes", quote: null },
  workAuthorization: { value: [], quote: null },
  minYears: { value: null, quote: null },
  clearance: { value: false, quote: null },
  remoteScope: { value: "not_remote", quote: null },
  languages: { value: [], quote: null },
  ...over,
});

const IN = ctx({ countries: ["IN"], known: true }, ["IN"]);
const USC = ctx({ countries: ["US"], known: true }, ["US"]);
const H1B = ctx({ countries: [], known: true }, ["US"]);
const EU = { countries: freeMovementCountries("DE"), known: true };

const CANT_QUOTE = "We cannot sponsor visas";
const CANT_SPONSOR = { value: "no" as const, quote: CANT_QUOTE };
const REMOTE_QUOTE = "Remote within these places only";

const remoteTo = (value: string[], quote: string | null = REMOTE_QUOTE) =>
  quiet({ remoteScope: { value, quote } });

const WORK_QUOTE = "Must be authorized to work there";
const authorizedIn = (value: string[], quote: string | null = WORK_QUOTE) =>
  quiet({ workAuthorization: { value, quote } });

describe("judgeEligibility, per job", () => {
  // Review Focus 4.
  it("an Indian citizen is fine for an onsite Bangalore job for Indian citizens only", () => {
    const quote = "Only Indian citizens can apply";
    const facts = quiet({
      sponsorship: { value: "no", quote },
      workAuthorization: { value: ["India"], quote },
    });

    expect(judgeEligibility(facts, IN, "Bengaluru, Karnataka")).toEqual({
      status: "ok",
      reasons: [],
    });
    expect(judgeEligibility(facts, USC, "Bengaluru, Karnataka")).toEqual({
      status: "blocked",
      reasons: [
        { kind: "sponsorship", level: "blocked", text: "Can't sponsor visas", quote },
        {
          kind: "work_authorization",
          level: "blocked",
          text: "Needs existing right to work in India",
          quote,
        },
      ],
    });
  });

  // Review Focus 5.
  it("an H-1B holder is blocked from a US job that won't sponsor", () => {
    const facts = quiet({
      sponsorship: { value: "no", quote: "We do not sponsor visas" },
      workAuthorization: {
        value: ["United States"],
        quote: "must be authorized to work in the United States",
      },
    });

    const out = judgeEligibility(facts, H1B, "Austin, TX");
    expect(out.status).toBe("blocked");
    expect(out.reasons.map((r) => r.kind)).toEqual(["sponsorship"]);
  });

  // Review Focus 3.
  it("Remote (EMEA) is a check, never blocked, for an Indian citizen", () => {
    const facts = quiet({
      sponsorship: CANT_SPONSOR,
      remoteScope: { value: ["EMEA"], quote: "Remote within EMEA" },
    });

    for (const location of ["Remote (EMEA)", null]) {
      const out = judgeEligibility(facts, IN, location);
      expect(out.status, String(location)).toBe("check");
      expect(out.reasons).toContainEqual({
        kind: "remote",
        level: "check",
        text: "Remote, EMEA only",
        quote: "Remote within EMEA",
      });
      expect(out.reasons).toContainEqual({
        kind: "sponsorship",
        level: "check",
        text: "Can't sponsor visas",
        quote: CANT_QUOTE,
      });
    }
  });

  // NB-1: a region phrase lists its regions with commas as well as "and".
  it("reads 'Europe, Middle East and Africa' as regions, so an Indian citizen gets a check", () => {
    const written = "Europe, Middle East and Africa";
    const one = judgeEligibility(remoteTo([written]), IN, null);
    expect(one).toEqual({
      status: "check",
      reasons: [
        { kind: "remote", level: "check", text: `Remote, ${written} only`, quote: REMOTE_QUOTE },
      ],
    });

    const quote = `Open to applicants across ${written}`;
    const parsed = parseEligibility(
      `## ELIGIBILITY\n- SPONSORSHIP: YES — none\n- REMOTE_SCOPE: ${written} — "${quote}"\n`,
      `We hire remotely.\n${quote}.`,
    ) as EligibilityFacts;
    expect(parsed.remoteScope).toEqual({ value: ["Europe", "Middle East and Africa"], quote });
    for (const location of [null, "Remote (EMEA)"]) {
      expect(judgeEligibility(parsed, IN, location).status, String(location)).toBe("check");
    }
    // A German citizen lives inside the region, so the limit fits.
    expect(judgeEligibility(parsed, ctx(EU, ["DE"]), null)).toEqual({ status: "ok", reasons: [] });

    // A limit to part of the list is named by the quote too: the comma splits like "and".
    const part = parseEligibility(
      `## ELIGIBILITY\n- SPONSORSHIP: YES — none\n- REMOTE_SCOPE: Middle East and Africa — "${quote}"\n`,
      `We hire remotely.\n${quote}.`,
    ) as EligibilityFacts;
    expect(part.remoteScope).toEqual({ value: ["Middle East and Africa"], quote });
    expect(judgeEligibility(part, IN, null).status).toBe("check");
  });

  // Review Focus 1.
  it("never blocks a user the profile says nothing about", () => {
    const remote = { value: ["US"], quote: "Remote, US only" };
    const work = { value: ["US"], quote: "Must be authorized to work in the US" };
    const postings: Record<string, EligibilityFacts> = {
      "can't sponsor": quiet({ sponsorship: CANT_SPONSOR }),
      "Remote, US only": quiet({ remoteScope: remote }),
      "authorized to work in the US": quiet({ workAuthorization: work }),
      "all three": quiet({
        sponsorship: CANT_SPONSOR,
        remoteScope: remote,
        workAuthorization: work,
      }),
    };

    for (const [label, facts] of Object.entries(postings)) {
      for (const location of ["Austin, TX", null]) {
        const out = judgeEligibility(facts, unknownEligibilityContext(), location);
        expect(out.status, `${label} at ${location}`).not.toBe("blocked");
      }
    }

    const noHome = ctx({ countries: ["IN"], known: true }, []);
    for (const label of ["Remote, US only", "authorized to work in the US"]) {
      for (const location of ["Austin, TX", null]) {
        const out = judgeEligibility(postings[label] as EligibilityFacts, noHome, location);
        expect(out.status, `${label} at ${location}`).not.toBe("blocked");
      }
    }
  });

  // Review Focus 2.
  it("an unreadable job location is a check for someone who can work somewhere", () => {
    const facts = quiet({ sponsorship: CANT_SPONSOR });
    for (const location of [null, "", "TBD", "Multiple Locations", "Remote - Bay Area"]) {
      expect(judgeEligibility(facts, IN, location).status, String(location)).toBe("check");
      expect(judgeEligibility(facts, H1B, location).status, String(location)).toBe("blocked");
    }
  });

  it("a remote limit fits a work country, the home country, or a region holding either", () => {
    const remoteReason = (facts: EligibilityFacts, user: EligibilityContext) =>
      judgeEligibility(facts, user, null).reasons.find((reason) => reason.kind === "remote");

    expect(remoteReason(remoteTo(["US"]), H1B)).toBeUndefined();
    expect(remoteReason(remoteTo(["APAC"]), IN)).toBeUndefined();
    expect(remoteReason(remoteTo(["Germany", "Netherlands"]), ctx(EU, ["DE"]))).toBeUndefined();
  });

  it("a remote limit blocks only when every entry is a pinned country", () => {
    expect(judgeEligibility(remoteTo(["United Kingdom"]), IN, null).status).toBe("blocked");
    expect(judgeEligibility(remoteTo(["United Kingdom", "EMEA"]), IN, null).status).toBe("check");
    expect(judgeEligibility(remoteTo(["UK time zones"]), IN, null).status).toBe("check");
  });

  it("a time-zone limit written with the user's country fits, and never blocks", () => {
    for (const entry of [
      "US time zones",
      "U.S. time zones",
      "US (Pacific hours)",
      "US Pacific Time",
    ]) {
      for (const user of [H1B, USC, { ...unknownEligibilityContext(), home: ["US"] }]) {
        expect(judgeEligibility(remoteTo([entry]), user, null), entry).toEqual({
          status: "ok",
          reasons: [],
        });
      }
      expect(judgeEligibility(remoteTo([entry]), IN, null).status, entry).toBe("check");
    }
    // A time-zone code is never read as a country: "PT" here is Pacific Time, not Portugal.
    const portuguese = ctx({ countries: ["PT"], known: true }, ["PT"]);
    expect(judgeEligibility(remoteTo(["Remote (PT)"]), portuguese, null).status).toBe("check");
  });

  it("a territory fits only through a country the user can work in, as jobNeed reads it", () => {
    // An H-1B holder living in the US still needs a sponsor in Puerto Rico, as before.
    expect(judgeEligibility(remoteTo(["Puerto Rico"]), H1B, null).status).toBe("blocked");
  });

  it("a remote limit to a territory fits a citizen of its sovereign", () => {
    expect(judgeEligibility(remoteTo(["Puerto Rico"]), USC, null)).toEqual({
      status: "ok",
      reasons: [],
    });
  });

  it("work authorization fits when any listed country is a work or home country", () => {
    const CA = ctx({ countries: ["CA"], known: true }, ["CA"]);
    expect(judgeEligibility(authorizedIn(["United States", "Canada"]), CA, null)).toEqual({
      status: "ok",
      reasons: [],
    });
    // A region is never a reason to block.
    expect(judgeEligibility(authorizedIn(["European Union"]), IN, null)).toEqual({
      status: "ok",
      reasons: [],
    });
    // Nothing blocks without a quote found in the posting.
    expect(judgeEligibility(authorizedIn(["United States"], null), IN, null)).toEqual({
      status: "ok",
      reasons: [],
    });
    expect(judgeEligibility(authorizedIn(["UK"]), IN, null)).toEqual({
      status: "blocked",
      reasons: [
        {
          kind: "work_authorization",
          level: "blocked",
          text: "Needs existing right to work in United Kingdom",
          quote: WORK_QUOTE,
        },
      ],
    });
    expect(judgeEligibility(authorizedIn(["US", "Canada"]), IN, null).reasons).toEqual([
      {
        kind: "work_authorization",
        level: "blocked",
        text: "Needs existing right to work in United States or Canada",
        quote: WORK_QUOTE,
      },
    ]);
  });

  describe("a required right to work, when the user hasn't said where they can work", () => {
    const at = (home: string[]) => ({ ...unknownEligibilityContext(), home });
    const SINGAPORE_QUOTE = "Only Singapore citizens and permanent residents can apply";
    const singaporeOnly = authorizedIn(["Singapore"], SINGAPORE_QUOTE);

    it("is something to check when they live in another country", () => {
      for (const home of [["IN"], ["US"], ["NG"], ["DE"]]) {
        expect(judgeEligibility(singaporeOnly, at(home), "Singapore"), home.join()).toEqual({
          status: "check",
          reasons: [
            {
              kind: "work_authorization",
              level: "check",
              text: "Needs existing right to work in Singapore",
              quote: SINGAPORE_QUOTE,
            },
          ],
        });
      }
      expect(judgeEligibility(authorizedIn(["US", "Canada"]), at(["IN"]), null)).toMatchObject({
        status: "check",
        reasons: [{ text: "Needs existing right to work in United States or Canada" }],
      });
    });

    it("says nothing when they live there, or haven't said where they live", () => {
      const ok = { status: "ok", reasons: [] };
      expect(judgeEligibility(singaporeOnly, at(["SG"]), "Singapore")).toEqual(ok);
      expect(judgeEligibility(singaporeOnly, unknownEligibilityContext(), "Singapore")).toEqual(ok);
      expect(judgeEligibility(authorizedIn(["US"]), at(["US"]), "Austin, TX")).toEqual(ok);
      expect(judgeEligibility(authorizedIn(["US", "Canada"]), at(["CA"]), null)).toEqual(ok);
      // A territory and its sovereign are one place here, either way round.
      expect(judgeEligibility(authorizedIn(["US"]), at(["PR"]), null)).toEqual(ok);
      expect(judgeEligibility(authorizedIn(["Puerto Rico"]), at(["US"]), null)).toEqual(ok);
    });

    it("says nothing without a quote, or when it doesn't name a country outright", () => {
      const ok = { status: "ok", reasons: [] };
      expect(judgeEligibility(authorizedIn(["Singapore"], null), at(["IN"]), null)).toEqual(ok);
      expect(judgeEligibility(authorizedIn(["European Union"]), at(["IN"]), null)).toEqual(ok);
      expect(judgeEligibility(authorizedIn(["US", "EMEA"]), at(["IN"]), null)).toEqual(ok);
    });

    it("never changes what someone with known rights sees", () => {
      expect(judgeEligibility(singaporeOnly, IN, "Singapore").status).toBe("blocked");
      const noHome = ctx({ countries: ["IN"], known: true }, []);
      expect(judgeEligibility(singaporeOnly, noHome, "Singapore").status).toBe("ok");
    });

    it("reads a real profile: a home country, and work text that settles nothing", () => {
      const profile = (location: object) => eligibilityContext({ location } as unknown as Profile);
      expect(
        judgeEligibility(singaporeOnly, profile({ country: "India" }), "Singapore").status,
      ).toBe("check");
      expect(judgeEligibility(singaporeOnly, profile({}), "Singapore").status).toBe("ok");
    });
  });

  it("lists the work authorization block after the remote block", () => {
    const facts = quiet({
      sponsorship: CANT_SPONSOR,
      remoteScope: { value: ["US"], quote: "Remote, US only" },
      workAuthorization: { value: ["US"], quote: "Must be authorized to work in the US" },
    });
    const out = judgeEligibility(facts, IN, null);
    expect(out.status).toBe("blocked");
    expect(out.reasons.map((r) => r.kind)).toEqual(["sponsorship", "remote", "work_authorization"]);
  });
});

describe("judgeEligibility, worldwide limits and time zones written with a country", () => {
  const TORONTO = "Toronto, ON";
  const LONDON = "London, UK";
  const GREEN_CARD = eligibilityContext({
    location: { country: "United States", visa_status: "Green card holder" },
  } as unknown as Profile);
  const usHours = quiet({
    sponsorship: CANT_SPONSOR,
    remoteScope: { value: ["Remote", "US time zones only"], quote: "Remote, US time zones only" },
  });
  const limitedTo = (value: string[]) =>
    quiet({ sponsorship: CANT_SPONSOR, remoteScope: { value, quote: REMOTE_QUOTE } });

  it("a green-card holder reads as able to work in the US", () => {
    expect(GREEN_CARD.rights).toEqual({ countries: ["US"], known: true });
  });

  it("'Remote, US time zones only' at a Toronto office fits a US citizen or green-card holder", () => {
    for (const user of [USC, GREEN_CARD]) {
      expect(judgeEligibility(usHours, user, TORONTO)).toEqual({ status: "ok", reasons: [] });
    }
  });

  it("'Remote, US time zones only' at a Toronto office still blocks an H-1B holder", () => {
    const out = judgeEligibility(usHours, H1B, TORONTO);
    expect(out.status).toBe("blocked");
    expect(out.reasons[0]).toMatchObject({ kind: "sponsorship", level: "blocked" });
  });

  it("'Remote, US time zones only' at a Toronto office is a check, never blocked, for an Indian citizen", () => {
    const out = judgeEligibility(usHours, IN, TORONTO);
    expect(out.status).toBe("check");
    expect(out.reasons.some((reason) => reason.level === "blocked")).toBe(false);
    expect(out.reasons).toContainEqual({
      kind: "sponsorship",
      level: "check",
      text: "Can't sponsor visas",
      quote: CANT_QUOTE,
    });
  });

  it("a worldwide limit at a London office fits a US citizen in the US and an Indian citizen at home", () => {
    for (const user of [USC, IN]) {
      expect(judgeEligibility(limitedTo(["Worldwide"]), user, LONDON)).toEqual({
        status: "ok",
        reasons: [],
      });
    }
  });

  it("a limit made only of worldwide or remote words reads as REMOTE_SCOPE ANYWHERE", () => {
    const anywhere = quiet({
      sponsorship: CANT_SPONSOR,
      remoteScope: { value: "anywhere", quote: null },
    });
    const users = [
      USC,
      IN,
      H1B,
      unknownEligibilityContext(),
      { ...unknownEligibilityContext(), home: ["US"] },
    ];
    for (const value of [
      ["Worldwide"],
      ["Global"],
      ["International"],
      ["Remote"],
      ["(remote)"],
      [""],
      ["Anywhere"],
      ["Worldwide", "Remote"],
    ]) {
      expect(jobPlaces(limitedTo(value), LONDON), JSON.stringify(value)).toEqual(
        jobPlaces(anywhere, LONDON),
      );
      for (const user of users) {
        expect(judgeEligibility(limitedTo(value), user, LONDON), JSON.stringify(value)).toEqual(
          judgeEligibility(anywhere, user, LONDON),
        );
      }
    }
  });

  it("a limit with a place beside a remote word is still a limit", () => {
    expect(judgeEligibility(limitedTo(["Remote", "US"]), IN, LONDON).status).toBe("blocked");
    for (const value of [["Remote", "US"], ["Remote (US)"], ["Worldwide", "EMEA"]]) {
      expect(jobPlaces(limitedTo(value), null).anywhere, JSON.stringify(value)).toBe(false);
    }
  });

  it.each([
    ["US time zones", "US"],
    ["U.S. time zones", "US"],
    ["US time zones only", "US"],
    ["Eastern timezone (US)", "US"],
    ["US Pacific Time", "US"],
    ["UK time zones", "GB"],
  ])(
    "a time zone written with a country (%s) opens a Toronto job to that country",
    (zone, code) => {
      const local = ctx({ countries: [code], known: true }, [code]);
      expect(jobNeed(limitedTo([zone]), local, TORONTO)).toEqual({
        need: "no_need",
        country: null,
      });
      expect(judgeEligibility(limitedTo([zone]), local, TORONTO)).toEqual({
        status: "ok",
        reasons: [],
      });
      // It never pins the job there: someone who can work in neither country isn't blocked.
      expect(jobNeed(limitedTo([zone]), IN, TORONTO).need, zone).toBe("unknown");
      // Nor does it place the job: jobPlaces reads only the office.
      expect(jobPlaces(limitedTo([zone]), TORONTO)).toEqual(jobPlaces(null, TORONTO));
    },
  );

  it.each(["EST", "PST hours", "CET", "IST"])(
    "a time zone with no country (%s) adds nothing",
    (zone) => {
      for (const user of [USC, IN]) {
        expect(jobNeed(limitedTo([zone]), user, TORONTO)).toEqual(jobNeed(null, user, TORONTO));
      }
    },
  );

  it("a time zone written with the office's own country opens the job to nowhere else", () => {
    expect(jobNeed(limitedTo(["US time zones"]), IN, "Austin, TX")).toEqual({
      need: "needs",
      country: "US",
    });
    expect(judgeEligibility(limitedTo(["US time zones"]), IN, "Austin, TX").status).toBe("blocked");
    const german = ctx(EU, ["DE"]);
    expect(jobNeed(limitedTo(["UK time zones"]), german, LONDON)).toEqual({
      need: "needs",
      country: "GB",
    });
    // A second time zone in another country still opens it.
    expect(jobNeed(limitedTo(["US time zones", "UK time zones"]), IN, LONDON).need).toBe("unknown");
  });
});

describe("judgeEligibility, a state in a limit, an exclusion, twin towns (fix round 1)", () => {
  const FOUND = "Remote within these places only";
  const DE_CITIZEN = ctx(EU, ["DE"]);
  const BR_CITIZEN = ctx({ countries: ["BR"], known: true }, ["BR"]);
  const GREEN_CARD = eligibilityContext({
    location: { country: "United States", visa_status: "Green card holder" },
  } as unknown as Profile);
  const stateCodes = SUBDIVISIONS.filter((s) => s.country === "US").flatMap((s) => s.codes);
  const limited = (value: string[], quote: string | null, sponsorship = CANT_SPONSOR) =>
    quiet({ sponsorship, remoteScope: { value, quote } });
  const SPONSORS = { value: "yes" as const, quote: "We sponsor visas" };

  it("reads every US state code as a US state code", () => {
    expect(stateCodes).toContain("CA");
    expect(stateCodes).toContain("GA");
    expect(stateCodes.length).toBeGreaterThanOrEqual(51);
  });

  it("a US state name or code in a remote limit never blocks a US citizen or green-card holder", () => {
    const entries = ["Georgia", "Remote (CA)", "Remote - CA", "Remote (GA)", ...stateCodes];
    for (const entry of entries) {
      for (const user of [USC, GREEN_CARD]) {
        for (const quote of [FOUND, null]) {
          for (const sponsorship of [CANT_SPONSOR, SPONSORS]) {
            for (const location of [null, "Atlanta, GA"]) {
              const out = judgeEligibility(limited([entry], quote, sponsorship), user, location);
              expect(out.status, `${entry} ${quote} ${sponsorship.value} ${location}`).not.toBe(
                "blocked",
              );
            }
          }
        }
      }
    }
  });

  it("a US state name or code in a remote limit never blocks an Indian, German or Brazilian user", () => {
    for (const entry of [
      "Georgia",
      "CA",
      "Remote (CA)",
      "GA",
      "PA",
      "DE",
      "IL",
      "MA",
      "TN",
      "VA",
    ]) {
      for (const user of [IN, DE_CITIZEN, BR_CITIZEN]) {
        for (const sponsorship of [CANT_SPONSOR, SPONSORS]) {
          const out = judgeEligibility(limited([entry], FOUND, sponsorship), user, null);
          expect(out.status, `${entry} ${sponsorship.value}`).not.toBe("blocked");
        }
      }
    }
  });

  it("a guessed country in a limit pins nothing", () => {
    for (const entry of ["Georgia", "CA", "Remote (CA)", "GA", "us"]) {
      expect(jobPlaces(limited([entry], FOUND), null).pinned, entry).toEqual([]);
    }
    // A country written out still pins, as before.
    expect(jobPlaces(limited(["Canada"], FOUND), null).pinned).toEqual(["CA"]);
    expect(jobPlaces(limited(["UK"], FOUND), null).pinned).toEqual(["GB"]);
    // A posting that sponsors, limited to "Georgia": a check for a US citizen, as at ba91700.
    expect(judgeEligibility(limited(["Georgia"], FOUND, SPONSORS), USC, null).status).toBe("check");
    expect(judgeEligibility(limited(["Georgia"], FOUND, SPONSORS), USC, "Atlanta, GA").status).toBe(
      "check",
    );
  });

  const EXCLUSIONS = [
    "Remote (Anywhere but India)",
    "Anywhere but India",
    "LATAM (not Brazil)",
    "Remote (not available in Brazil)",
    "Remote (Non-US)",
    "International (non-US)",
    "Remote, ex-US",
    "Remote (no US)",
    "Remote - Non-USA",
    "Remote (Non-Canada)",
    "Remote, not available in Germany",
    "Remote (outside the US)",
    "Remote, excluding Brazil",
    "Remote - LATAM (excluding Brazil)",
  ];

  it.each(EXCLUSIONS)("an exclusion never blocks anyone, as a location or a limit: %j", (text) => {
    for (const user of [USC, GREEN_CARD, DE_CITIZEN, BR_CITIZEN, IN]) {
      for (const sponsorship of [CANT_SPONSOR, SPONSORS]) {
        const asLocation = judgeEligibility(quiet({ sponsorship }), user, text);
        expect(asLocation.status, `location, ${sponsorship.value}`).not.toBe("blocked");
        const asLimit = judgeEligibility(limited([text], FOUND, sponsorship), user, null);
        expect(asLimit.status, `limit, ${sponsorship.value}`).not.toBe("blocked");
      }
    }
  });

  it.each([
    ["Remote (Anywhere but India)", "IN"],
    ["LATAM (not Brazil)", "BR"],
    ["Remote (not available in Brazil)", "BR"],
    ["Remote (Non-US)", "US"],
    ["International (non-US)", "US"],
    ["Remote, ex-US", "US"],
    ["Remote (no US)", "US"],
    ["Remote - Non-USA", "US"],
    ["Remote (Non-Canada)", "CA"],
    ["Remote, not available in Germany", "DE"],
    ["Remote (outside the US)", "US"],
  ])("an exclusion is never read as the excluded country: %j", (text, excluded) => {
    expect(jobPlaces(null, text).pinned).not.toContain(excluded);
    expect(jobPlaces(limited([text], FOUND), null).pinned).not.toContain(excluded);
    expect(jobPlaces(limited([text], FOUND), null).countries).not.toContain(excluded);
  });

  it("a remote job not available in one country is ok for a US citizen", () => {
    for (const sponsorship of [CANT_SPONSOR, SPONSORS]) {
      expect(
        judgeEligibility(quiet({ sponsorship }), USC, "Remote (not available in Brazil)"),
      ).toEqual({ status: "ok", reasons: [] });
    }
  });

  it("'not' before a word that names no place is no exclusion", () => {
    // Round 3's safety net: a place anywhere after "not" is read, but never pinned.
    expect(jobPlaces(null, "Not remote - Austin, TX")).toMatchObject({
      countries: ["US"],
      pinned: [],
      anywhere: false,
    });
    expect(jobPlaces(null, "Austin, TX (no relocation)").pinned).toEqual(["US"]);
  });

  it("a twin town on its own pins no country, and a hub's name pins the hub", () => {
    const canadian = ctx({ countries: ["CA"], known: true }, ["CA"]);
    const pakistani = ctx({ countries: ["PK"], known: true }, ["PK"]);
    const british = ctx({ countries: ["GB"], known: true }, ["GB"]);
    const cant = quiet({ sponsorship: CANT_SPONSOR });
    expect(judgeEligibility(cant, canadian, "Kingston").status).not.toBe("blocked");
    expect(judgeEligibility(cant, canadian, "Victoria").status).not.toBe("blocked");
    // Bare "Perth" and "Hyderabad" are the hubs, Australia's and India's.
    expect(judgeEligibility(cant, british, "Perth").status).toBe("blocked");
    expect(judgeEligibility(cant, pakistani, "Hyderabad").status).toBe("blocked");
    expect(jobPlaces(null, "Perth").pinned).toEqual(["AU"]);
    expect(jobPlaces(null, "Hyderabad").pinned).toEqual(["IN"]);
    expect(judgeEligibility(cant, IN, "Hyderabad")).toEqual({ status: "ok", reasons: [] });
    expect(judgeEligibility(cant, pakistani, "Hyderabad, Sindh")).toEqual({
      status: "ok",
      reasons: [],
    });
    expect(jobPlaces(null, "Hyderabad, Telangana").pinned).toEqual(["IN"]);
    expect(jobPlaces(null, "Kingston, ON").pinned).toEqual(["CA"]);
    expect(jobPlaces(null, "Victoria, BC").pinned).toEqual(["CA"]);
    expect(jobPlaces(null, "Perth, WA").pinned).toEqual(["AU"]);
  });

  it("a limit to 'IN' is India, not the filler word 'in'", () => {
    const india = limited(["IN"], FOUND, SPONSORS);
    expect(jobPlaces(india, null).anywhere).toBe(false);
    expect(judgeEligibility(india, USC, null).status).toBe("check");
    expect(judgeEligibility(india, IN, null)).toEqual({ status: "ok", reasons: [] });
  });
});

describe("judgeEligibility, an exclusion of several places (fix round 2)", () => {
  const user = (code: string) => ctx({ countries: [code], known: true }, [code]);
  const USERS: Record<string, EligibilityContext> = {
    US: USC,
    IN,
    DE: ctx(EU, ["DE"]),
    BR: user("BR"),
    CA: user("CA"),
    GB: user("GB"),
    MX: user("MX"),
    IE: ctx({ countries: freeMovementCountries("IE"), known: true }, ["IE"]),
    NG: user("NG"),
  };
  const parse = (value: string, quote: string) =>
    parseEligibility(
      `## ELIGIBILITY\n- SPONSORSHIP: NO — "${CANT_QUOTE}"\n- REMOTE_SCOPE: ${value} — "${quote}"\n`,
      `${CANT_QUOTE}.\n${quote}.`,
    ) as EligibilityFacts;

  // [REMOTE_SCOPE value, the countries it excludes, the same value as a list split on its commas]
  const EXCLUDING: ReadonlyArray<readonly [string, readonly string[], readonly string[]]> = [
    ["Worldwide except US, Canada", ["US", "CA"], ["Worldwide except US", "Canada"]],
    ["Worldwide except US or Canada", ["US", "CA"], ["Worldwide except US", "Canada"]],
    ["Global (excluding US, Canada)", ["US", "CA"], ["Global (excluding US", "Canada)"]],
    ["Outside US/Canada", ["US", "CA"], ["Outside US", "Canada"]],
    ["Remote (Non-US/Canada)", ["US", "CA"], ["Remote (Non-US", "Canada)"]],
    ["Remote - non US or Canada", ["US", "CA"], ["Remote - non US", "Canada"]],
    ["Europe (except UK, Ireland)", ["GB", "IE"], ["Europe (except UK", "Ireland)"]],
    ["LATAM (excluding Brazil, Mexico)", ["BR", "MX"], ["LATAM (excluding Brazil", "Mexico)"]],
  ];

  it.each(EXCLUDING)("keeps %j as one entry, which pins nothing", (value, excluded) => {
    const quote = `Remote: open to candidates ${value}`;
    const facts = parse(value, quote);
    expect(facts.remoteScope).toEqual({ value: [value], quote });
    const places = jobPlaces(facts, null);
    expect(places.pinned).toEqual([]);
    for (const country of excluded) expect(places.countries).not.toContain(country);
  });

  it.each(EXCLUDING)(
    "%j never blocks anyone, and no excluded user is ok",
    (value, excluded, split) => {
      const parsed = parse(value, `Remote: open to candidates ${value}`);
      const stored = quiet({
        sponsorship: CANT_SPONSOR,
        remoteScope: { value: [...split], quote: REMOTE_QUOTE },
      });
      for (const facts of [parsed, stored]) {
        for (const [code, who] of Object.entries(USERS)) {
          for (const location of [null, "Remote"]) {
            const out = judgeEligibility(facts, who, location);
            const label = `${facts === stored ? "stored split" : "parsed"} ${code} ${location}`;
            expect(out.status, label).not.toBe("blocked");
            // An Irish citizen can still work elsewhere in Europe through free movement, so only
            // an excluded user who can work in their own country alone is checked here.
            if (excluded.includes(code) && who.rights.countries.length === 1) {
              expect(out.status, label).not.toBe("ok");
            }
          }
        }
      }
    },
  );

  it("still reads an exclusion's quote by the places it names", () => {
    const quote = "Open to candidates worldwide except the US and Canada";
    const facts = parse("Worldwide except US, Canada", quote);
    expect(facts.remoteScope).toEqual({ value: ["Worldwide except US, Canada"], quote });
  });

  it("splits a list with no exclusion as before", () => {
    const quote = "Remote: open to candidates in the US or Canada";
    expect(parse("US, Canada", quote).remoteScope.value).toEqual(["US", "Canada"]);
    expect(parse("US/Canada", quote).remoteScope.value).toEqual(["US", "Canada"]);
  });

  it("shows the exclusion whole in the reason", () => {
    const facts = parse("Worldwide except US, Canada", "Remote: open worldwide except US, Canada");
    expect(judgeEligibility(facts, IN, null).reasons[0]).toMatchObject({
      kind: "remote",
      level: "check",
      text: "Remote, Worldwide except US, Canada only",
    });
  });
});

describe("judgeEligibility, a negation is an exclusion only right before a place (fix round 2)", () => {
  const cant = quiet({ sponsorship: CANT_SPONSOR });

  it("'Non-profit in Austin, TX' is a job in the US", () => {
    // Round 3's safety net: read as the US, but never pinned, so an Indian citizen gets a check.
    expect(jobPlaces(null, "Non-profit in Austin, TX")).toMatchObject({
      countries: ["US"],
      pinned: [],
    });
    expect(judgeEligibility(cant, IN, "Non-profit in Austin, TX").status).toBe("check");
    expect(judgeEligibility(cant, USC, "Non-profit in Austin, TX")).toEqual({
      status: "ok",
      reasons: [],
    });
  });

  it.each<[string, string[]]>([
    // placeInfo reads no place in "Not remote US"; it is never anywhere but the US.
    ["Not remote US", []],
    ["Remote not possible in Berlin", ["DE"]],
    ["Not eligible for remote in NY, New York", ["US"]],
  ])("%j is no exclusion: it reads %j and is never remote anywhere", (location, countries) => {
    const places = jobPlaces(null, location);
    // Round 3's safety net: a place after "not" is never pinned.
    expect(places.countries).toEqual(countries);
    expect(places.pinned).toEqual([]);
    expect(places.anywhere).toBe(false);
    expect(judgeEligibility(cant, IN, location).status).not.toBe("ok");
  });

  it.each([
    ["Remote (Non-US)", "US"],
    ["Remote, not US", "US"],
    ["Remote (non-U.S.)", "US"],
    ["Remote (no UK)", "GB"],
    ["LATAM ex-Brazil", "BR"],
    ["Remote, not available in Germany", "DE"],
    ["Remote (Non-New Zealand)", "NZ"],
  ])("a place right after the negation is still excluded: %j", (location, country) => {
    expect(jobPlaces(null, location).pinned).not.toContain(country);
    expect(jobPlaces(null, location).countries).not.toContain(country);
  });
});

describe("judgeEligibility, an exclusion never pins (fix round 3)", () => {
  const user = (code: string) => ctx({ countries: [code], known: true }, [code]);
  const CA_USER = user("CA");
  const MX_USER = user("MX");
  const OK = { status: "ok", reasons: [] };
  const SPONSORS = { value: "yes" as const, quote: "We sponsor visas" };
  const parse = (value: string, sponsors: boolean) => {
    const quote = `Remote: open to candidates in the ${value}`;
    const sponsorLine = sponsors ? "SPONSORSHIP: YES — none" : `SPONSORSHIP: NO — "${CANT_QUOTE}"`;
    return parseEligibility(
      `## ELIGIBILITY\n- ${sponsorLine}\n- REMOTE_SCOPE: ${value} — "${quote}"\n`,
      `${CANT_QUOTE}.\n${quote}.`,
    ) as EligibilityFacts;
  };
  const stored = (value: readonly string[], sponsors: boolean) =>
    quiet({
      sponsorship: sponsors ? SPONSORS : CANT_SPONSOR,
      remoteScope: { value: [...value], quote: REMOTE_QUOTE },
    });
  const both = (value: string, split: readonly string[], sponsors: boolean) => [
    parse(value, sponsors),
    stored(split, sponsors),
  ];

  // R1: a carve-out from one country never swallows the next country.
  it.each([
    ["US except Alaska and Hawaii, Canada", ["US except Alaska and Hawaii", "Canada"]],
    ["US excluding AK/HI, Canada", ["US excluding AK", "HI", "Canada"]],
  ])("%j is ok for a Canadian and a US citizen", (value, split) => {
    for (const facts of both(value, split, true)) {
      expect(judgeEligibility(facts, CA_USER, null)).toEqual(OK);
      expect(judgeEligibility(facts, USC, null)).toEqual(OK);
    }
    for (const facts of both(value, split, false)) {
      expect(judgeEligibility(facts, CA_USER, null).status).not.toBe("blocked");
      expect(judgeEligibility(facts, USC, null)).toEqual(OK);
      expect(judgeEligibility(facts, IN, null).status).not.toBe("blocked");
    }
  });

  it("keeps a carve-out apart from the next country when it parses", () => {
    expect(parse("US except Alaska and Hawaii, Canada", true).remoteScope.value).toEqual([
      "US except Alaska and Hawaii",
      "Canada",
    ]);
    expect(parse("US excluding AK/HI, Canada", true).remoteScope.value).toEqual([
      "US excluding AK/HI",
      "Canada",
    ]);
    expect(parse("Worldwide except US, Canada", true).remoteScope.value).toEqual([
      "Worldwide except US, Canada",
    ]);
  });

  it.each([
    [
      "Continental US, excluding Hawaii, Canada",
      ["Continental US", "excluding Hawaii", "Canada"],
      [CA_USER],
    ],
    [
      "US except California, Canada, Mexico",
      ["US except California", "Canada", "Mexico"],
      [CA_USER, MX_USER],
    ],
    ["US, Europe except UK, Canada", ["US", "Europe except UK", "Canada"], [CA_USER]],
  ])("%j is ok for the included countries' citizens", (value, split, users) => {
    for (const facts of both(value, split, true)) {
      for (const who of users) expect(judgeEligibility(facts, who, null)).toEqual(OK);
    }
    for (const facts of both(value, split, false)) {
      for (const who of [...users, USC, IN]) {
        expect(judgeEligibility(facts, who, null).status).not.toBe("blocked");
      }
    }
  });

  // R2: a word between the negation and the place.
  const NEGATED = [
    ["not the UK", "GB"],
    ["not available in the US", "US"],
    ["not open to the UK", "GB"],
    ["Remote (not the US)", "US"],
    ["Remote - not available in the United States", "US"],
    ["Remote (not open to candidates based in the UK)", "GB"],
    ["Remote (not available to residents of the US)", "US"],
  ] as const;

  it.each(NEGATED)("%j never blocks a US or an Indian citizen", (text) => {
    for (const who of [USC, IN]) {
      for (const sponsors of [true, false]) {
        const sponsorship = sponsors ? SPONSORS : CANT_SPONSOR;
        const asLocation = judgeEligibility(quiet({ sponsorship }), who, text);
        expect(asLocation.status, `location ${sponsors}`).not.toBe("blocked");
        const asLimit = judgeEligibility(stored([text], sponsors), who, null);
        expect(asLimit.status, `limit ${sponsors}`).not.toBe("blocked");
        expect(
          judgeEligibility(parse(text, sponsors), who, null).status,
          `parsed ${sponsors}`,
        ).not.toBe("blocked");
      }
    }
  });

  it.each(NEGATED)("%j never reads the country it excludes", (text, excluded) => {
    expect(jobPlaces(null, text).countries).not.toContain(excluded);
    expect(jobPlaces(stored([text], true), null).countries).not.toContain(excluded);
  });

  it("an exclusion word before a place never pins it, as a location or a limit", () => {
    for (const text of [
      "Remote, but US only",
      "Not remote - Austin, TX",
      "Austin, TX - no relocation, no visa sponsorship outside the US",
      "US (excluding Puerto Rico)",
    ]) {
      expect(jobPlaces(null, text).pinned, text).toEqual([]);
      expect(jobPlaces(stored([text], true), null).pinned, text).toEqual([]);
      expect(
        judgeEligibility(quiet({ sponsorship: CANT_SPONSOR }), IN, text).status,
        text,
      ).not.toBe("blocked");
      expect(judgeEligibility(stored([text], false), IN, null).status, text).not.toBe("blocked");
    }
  });

  it("nothing in a remote limit that holds an exclusion is pinned", () => {
    const facts = stored(["US", "Canada (excluding Quebec)"], false);
    expect(jobPlaces(facts, null).pinned).toEqual([]);
    expect(judgeEligibility(facts, IN, null).status).toBe("check");
    expect(judgeEligibility(facts, CA_USER, null)).toEqual(OK);
  });

  it("an exclusion word with no place after it changes nothing", () => {
    expect(jobPlaces(null, "Austin, TX (no relocation)").pinned).toEqual(["US"]);
    expect(jobPlaces(stored(["US (not remote)"], true), null).pinned).toEqual(["US"]);
    expect(parse("Outside IR35, UK", true).remoteScope.value).toEqual(["Outside IR35", "UK"]);
  });
});

describe("judgeEligibility, an exclusion in any dash or language never pins (fix round 4)", () => {
  const user = (code: string) => ctx({ countries: [code], known: true }, [code]);
  const CA_USER = user("CA");
  const DE_USER = ctx(EU, ["DE"]);
  const SPONSORS = { value: "yes" as const, quote: "We sponsor visas" };
  const parse = (value: string, sponsors: boolean) => {
    const quote = `Remote: open to candidates in the ${value}`;
    const sponsorLine = sponsors ? "SPONSORSHIP: YES — none" : `SPONSORSHIP: NO — "${CANT_QUOTE}"`;
    return parseEligibility(
      `## ELIGIBILITY\n- ${sponsorLine}\n- REMOTE_SCOPE: ${value} — "${quote}"\n`,
      `${CANT_QUOTE}.\n${quote}.`,
    ) as EligibilityFacts;
  };
  const stored = (value: readonly string[], sponsors: boolean) =>
    quiet({
      sponsorship: sponsors ? SPONSORS : CANT_SPONSOR,
      remoteScope: { value: [...value], quote: REMOTE_QUOTE },
    });
  /** The repeated unit is read in linear time as a location, for a judgement and as a remote limit. */
  const expectLinear = (unit: string): void => {
    const cant = quiet({ sponsorship: CANT_SPONSOR });
    const reads: Array<readonly [string, (text: string) => unknown]> = [
      ["jobPlaces", (text) => jobPlaces(null, text)],
      ["judgeEligibility", (text) => judgeEligibility(cant, IN, text)],
      ["judgeEligibility, limit", (text) => judgeEligibility(stored([text], false), IN, null)],
    ];
    for (const [name, read] of reads) {
      const slowdown = growth((size) => {
        read(unit.repeat(Math.ceil(size / unit.length)).slice(0, size));
      }, 1_250);
      expect(slowdown, name).toBeLessThan(LINEAR);
    }
  };
  /** The text as the job's location, as a stored limit and as a parsed one, for both sponsorship answers. */
  const neverBlocks = (text: string, users: readonly EligibilityContext[]) => {
    for (const who of users) {
      for (const sponsors of [true, false]) {
        const sponsorship = sponsors ? SPONSORS : CANT_SPONSOR;
        const ways = [
          ["location", judgeEligibility(quiet({ sponsorship }), who, text)],
          ["stored limit", judgeEligibility(stored([text], sponsors), who, null)],
          ["parsed limit", judgeEligibility(parse(text, sponsors), who, null)],
        ] as const;
        for (const [way, judged] of ways) {
          expect(judged.status, `${way}, sponsors ${sponsors}, ${who.home[0]}`).not.toBe("blocked");
        }
      }
    }
  };
  const pinsNothing = (text: string) => {
    expect(jobPlaces(null, text).pinned, text).toEqual([]);
    expect(jobPlaces(stored([text], true), null).pinned, text).toEqual([]);
    expect(jobPlaces(parse(text, true), null).pinned, text).toEqual([]);
  };

  // I1: any dash after "non" or "ex".
  it.each(["Remote (Non–India)", "Non‑UK", "ex–UK", "non—Canada"])(
    "%j never blocks a US, Indian, German or Canadian user",
    (text) => {
      neverBlocks(text, [USC, IN, DE_USER, CA_USER]);
      pinsNothing(text);
    },
  );

  it("reads every dash, and the minus sign, after non or ex as a hyphen", () => {
    const dashes = Array.from({ length: 0x110000 }, (_, code) => code)
      .filter((code) => code < 0xd800 || code > 0xdfff)
      .map((code) => String.fromCodePoint(code))
      .filter((character) => /\p{Pd}/u.test(character));
    expect(dashes.length).toBeGreaterThan(20);
    for (const dash of [...dashes, "\u2212"]) {
      for (const [text, excluded] of [
        [`Remote (Non${dash}India)`, "IN"],
        [`Remote, ex${dash}UK`, "GB"],
      ] as const) {
        const label = `${text} (U+${dash.codePointAt(0)?.toString(16)})`;
        expect(jobPlaces(null, text).countries, label).not.toContain(excluded);
        expect(jobPlaces(stored([text], true), null).countries, label).not.toContain(excluded);
        const judged = judgeEligibility(quiet({ sponsorship: CANT_SPONSOR }), USC, text);
        expect(judged.status, label).not.toBe("blocked");
      }
    }
  });

  // I2: the exclusion words beyond English, and the English ones the list lacked.
  const WORDS = [
    "besides",
    "excepting",
    "barring",
    "aside from",
    "apart from",
    "w/o",
    "without",
    "ex.",
    "außer",
    "ausgenommen",
    "nicht",
    "sauf",
    "hors",
    "excepto",
    "salvo",
    "menos",
    "fora do",
    "fora da",
    "exceto",
    "tranne",
    "eccetto",
    "behalve",
    "uitgezonderd",
    "oprócz",
    "кроме",
    "除く",
    "除外",
    "以外",
    "除了",
    "제외",
  ];

  it.each(WORDS)("%j before a place never blocks a US or an Indian citizen", (word) => {
    for (const text of [`Remote (${word} India)`, `Remote, ${word} Canada`]) {
      neverBlocks(text, [USC, IN]);
      pinsNothing(text);
    }
  });

  it.each([
    "India excluded",
    "UK: not available",
    "Remote (India excluded)",
    "Remote (USA excluded)",
    "Remote (UK: not available)",
    "Remote - India not eligible",
    "Remote (Canada not open)",
    "Remote (India: n/a)",
    "リモート（日本を除く）",
    "远程（中国除外）",
    "원격 (인도 제외)",
    "中国以外",
  ])("%j, a place and then a word that takes it out, never blocks or pins", (text) => {
    neverBlocks(text, [USC, IN, CA_USER]);
    pinsNothing(text);
  });

  it("keeps a word written with a slash whole when a limit parses", () => {
    expect(parse("Remote w/o India", true).remoteScope.value).toEqual(["Remote w/o India"]);
    expect(parse("Remote (India: n/a)", true).remoteScope.value).toEqual(["Remote (India: n/a)"]);
    // Stored before that, split on its slash, it still pins nothing.
    expect(jobPlaces(stored(["Remote w", "o India"], true), null).pinned).toEqual([]);
  });

  it("unpinning only ever loosens: a place with no exclusion word reads as before", () => {
    expect(jobPlaces(null, "Austin, TX")).toEqual({
      countries: ["US"],
      pinned: ["US"],
      anywhere: false,
    });
    const cant = quiet({ sponsorship: CANT_SPONSOR });
    expect(judgeEligibility(cant, USC, "Austin, TX")).toEqual({ status: "ok", reasons: [] });
    expect(judgeEligibility(cant, IN, "Austin, TX").status).toBe("blocked");
    expect(jobPlaces(null, "Austin, TX (without relocation)").pinned).toEqual(["US"]);
    expect(jobPlaces(null, "Remote - Salvo, NC").pinned).toEqual(["US"]);
  });

  it("stores the exclusion words folded, once", () => {
    for (const words of [EXCLUSION_CUE_WORDS.before, EXCLUSION_CUE_WORDS.after]) {
      for (const word of words) expect(word).toBe(foldText(word));
      expect(new Set(words).size).toBe(words.length);
    }
  });

  it.each([
    ["not ", "not "],
    ["a dashed exclusion", "Remote (Non–India) "],
    ["an exclusion after the place", "India excluded "],
    ["a Japanese exclusion", "日本を除く"],
    ["an exclusion word", "besides the "],
    ["one letter", "a"],
    ["a list", "Austin, TX; "],
  ])("reads a hostile location in linear time: %s", (_name, unit) => {
    jobPlaces(null, "Remote (Non–India), Austin, TX");
    expectLinear(unit);
  });

  // Task 4 re-review: more ways to write an exclusion, each of which still pinned a country.
  it.each(["save", "minus", "ex", "w/out"])(
    "%j before a place never blocks a US or an Indian citizen (re-review)",
    (word) => {
      for (const text of [`Remote (${word} India)`, `Remote, ${word} Canada`]) {
        neverBlocks(text, [USC, IN]);
        pinsNothing(text);
      }
    },
  );

  it.each(["ineligible", "not allowed", "not permitted", "not supported", "excl.", "exempted"])(
    "a place and then %j never blocks a US or an Indian citizen, or pins (re-review)",
    (word) => {
      for (const text of [`Remote (India ${word})`, `Remote, Canada ${word}`]) {
        neverBlocks(text, [USC, IN]);
        pinsNothing(text);
      }
    },
  );

  // 除…外: 除 before the place and 外 after it, "除中国外" (except China).
  it.each(["Remote (除中国外)", "除印度外", "远程（除美国外）"])(
    "%j, a place inside 除…外, never blocks a US or an Indian citizen, or pins",
    (text) => {
      neverBlocks(text, [USC, IN]);
      pinsNothing(text);
    },
  );

  // Fix round 1: 外 alone is part of many place names, and 除 already catches 除…外.
  it.each([
    ["上海外滩", "CN"],
    ["上海市浦东新区外高桥", "CN"],
    ["北京 外企", "CN"],
    ["東京都千代田区外神田", "JP"],
    ["東京（海外出張あり）", "JP"],
  ])("%j, with 外 and no exclusion, still pins %s", (text, country) => {
    expect(jobPlaces(null, text).pinned).toEqual([country]);
    expect(jobPlaces(stored([text], true), null).pinned).toEqual([country]);
    const cant = quiet({ sponsorship: CANT_SPONSOR });
    expect(judgeEligibility(cant, USC, text).status).toBe("blocked");
    expect(judgeEligibility(cant, IN, text).status).toBe("blocked");
  });

  it("keeps 'w/out' whole when a limit parses", () => {
    expect(parse("Remote w/out India", true).remoteScope.value).toEqual(["Remote w/out India"]);
    expect(jobPlaces(stored(["Remote w", "out India"], true), null).pinned).toEqual([]);
  });

  it("reads 'Austin, TX', with no exclusion word, exactly as before the re-review words", () => {
    const cant = quiet({ sponsorship: CANT_SPONSOR });
    const limited = quiet({
      sponsorship: CANT_SPONSOR,
      remoteScope: { value: ["Austin, TX"], quote: REMOTE_QUOTE },
    });
    const place = { countries: ["US"], pinned: ["US"], anywhere: false };
    expect(jobPlaces(null, "Austin, TX")).toEqual(place);
    expect(jobPlaces(limited, null)).toEqual(place);
    expect(jobNeed(cant, USC, "Austin, TX")).toEqual({ need: "no_need", country: null });
    expect(judgeEligibility(cant, USC, "Austin, TX")).toEqual({ status: "ok", reasons: [] });
    expect(judgeEligibility(limited, USC, null)).toEqual({ status: "ok", reasons: [] });
    const cantSponsor = {
      kind: "sponsorship",
      level: "blocked",
      text: "Can't sponsor visas",
      quote: CANT_QUOTE,
    };
    expect(judgeEligibility(cant, H1B, "Austin, TX")).toEqual({
      status: "blocked",
      reasons: [cantSponsor],
    });
    expect(judgeEligibility(cant, IN, "Austin, TX")).toEqual({
      status: "blocked",
      reasons: [cantSponsor],
    });
  });

  it.each([
    ["save", "save the "],
    ["an exclusion after the place", "India not allowed "],
    ["除…外", "除中国外"],
    ["w/out", "w/out "],
  ])("reads a hostile text of a re-review word in linear time: %s", (_name, unit) => {
    jobPlaces(null, "Remote (save India), Austin, TX");
    expectLinear(unit);
  });
});

describe("judgeEligibility, required languages", () => {
  const LANGUAGE_QUOTE = "Fluency in these languages is required";
  const speaking = (languages: string[]) => ctx(IN.rights, IN.home, languages);
  const asking = (value: string[]) => quiet({ languages: { value, quote: LANGUAGE_QUOTE } });
  const needs = (text: string) => [
    { kind: "languages", level: "check", text, quote: LANGUAGE_QUOTE },
  ];
  /** Rows of [the user's languages, the posting's required languages, the reasons expected]. */
  type Row = [string[], string[], ReturnType<typeof needs> | []];
  const judgedAll = (rows: readonly Row[]) => {
    for (const [spoken, required, reasons] of rows) {
      expect(
        judgeEligibility(asking(required), speaking(spoken), "Bengaluru"),
        `speaks ${JSON.stringify(spoken)}, asked for ${JSON.stringify(required)}`,
      ).toEqual({ status: reasons.length > 0 ? "check" : "ok", reasons });
    }
  };

  it("judges required languages against the user's", () => {
    judgedAll([
      // English is assumed when the user lists no languages.
      [[], ["English"], []],
      [[], ["English", "German"], needs("Needs German")],
      [["de"], ["English"], needs("Needs English")],
      [["en", "de"], ["German", "Business English"], []],
      // Shown as written.
      [["hi"], ["Deutsch"], needs("Needs Deutsch")],
      // A language that can't be read counts as missing.
      [["en"], ["Klingon"], needs("Needs Klingon")],
      // One per language.
      [[], ["German", "Deutsch"], needs("Needs German")],
      // Facts stored before English was kept judge as they did.
      [[], ["German", "French"], needs("Needs German and French")],
    ]);
  });

  // Fix round 1: "or" inside a bracketed note splits nothing.
  it("never splits a note in brackets into a language", () => {
    judgedAll([
      [["en"], ["English (C1 or higher)"], []],
      [[], ["English (B2 or above)"], []],
      [["en"], ["German (B2 or above)", "English"], needs("Needs German")],
      [["en"], ["German (B2 or above), English"], needs("Needs German")],
      [["es"], ["Spanish (Latin America or Spain)"], []],
      [["en"], ["Fluent English (IELTS 7.0 or equivalent)"], []],
      [["ja", "en"], ["Japanese [JLPT N2 or above], English"], []],
      [["en"], ["Japanese [JLPT N2 or above], English"], needs("Needs Japanese")],
      [["en"], ["English（C1 or higher）"], []],
      [["en"], ["中文（普通话或粤语）, English"], needs("Needs 中文")],
      // Facts stored before this fix, split inside the bracket, are read whole again.
      [[], ["English (C1", "higher)"], []],
      [["en"], ["German (B2", "above)", "English"], needs("Needs German")],
      // A bracket that never closes is no note, and isn't shown.
      [["en"], ["German (B2", "French"], needs("Needs German and French")],
    ]);
    const report = (value: string) =>
      parseEligibility(
        `## ELIGIBILITY\n- LANGUAGES: ${value} — "${LANGUAGE_QUOTE}"\n`,
        LANGUAGE_QUOTE,
      ) as EligibilityFacts;
    expect(judgeEligibility(report("English (C1 or higher)"), USC, "Austin, TX")).toEqual({
      status: "ok",
      reasons: [],
    });
    expect(
      judgeEligibility(report("German (B2 or above), English"), speaking(["en"]), "Bengaluru"),
    ).toEqual({ status: "check", reasons: needs("Needs German") });
    expect(
      judgeEligibility(report("Spanish (Latin America or Spain)"), speaking(["es"]), "Bengaluru"),
    ).toEqual({ status: "ok", reasons: [] });
  });

  it("reads each listed language on its own, so a list never reads as its last language", () => {
    judgedAll([
      [["en"], ["Spanish/English"], needs("Needs Spanish")],
      [["es"], ["Spanish/English"], needs("Needs English")],
      [["en"], ["Spanish or English"], needs("Needs Spanish")],
      [["en"], ["German; French"], needs("Needs German and French")],
      [["es", "en"], ["Spanish, English"], []],
    ]);
  });

  const REGIONS = [
    "Latin America",
    "LatAm",
    "LATAM",
    "Europe",
    "EMEA",
    "APAC",
    "Americas",
    "North America",
    "Asia",
  ];

  it.each(REGIONS)("skips %j beside a language: it names where, not which", (region) => {
    judgedAll([
      [["pt"], ["Portuguese", region], []],
      [["en"], ["Portuguese", region], needs("Needs Portuguese")],
      [["pt"], [`Portuguese, ${region}`], []],
    ]);
  });

  it("never reads 'Latin America' as Latin", () => {
    judgedAll([
      [["es"], ["Spanish", "Latin America"], []],
      [["en"], ["Spanish", "Latin America"], needs("Needs Spanish")],
    ]);
    const parsed = parseEligibility(
      `## ELIGIBILITY\n- LANGUAGES: Spanish, Latin America — "${LANGUAGE_QUOTE}"\n`,
      LANGUAGE_QUOTE,
    ) as EligibilityFacts;
    expect(parsed.languages.value).toEqual(["Spanish", "Latin America"]);
    expect(judgeEligibility(parsed, speaking(["es"]), "Bengaluru")).toEqual({
      status: "ok",
      reasons: [],
    });
  });

  it.each(LANGUAGE_VARIANT_WORDS)("skips the variant word %j beside a language", (word) => {
    judgedAll([
      [["es", "zh", "pt"], ["Spanish", word], []],
      [["en"], ["Spanish", word], needs("Needs Spanish")],
    ]);
  });

  it("skips a country, or a level alone, written beside a language", () => {
    judgedAll([
      [["pt"], ["Portuguese", "Brazil"], []],
      [["es"], ["Spanish", "Mexico"], []],
      [["en"], ["English", "US"], []],
      [["de"], ["German", "C1 level"], []],
      [["de"], ["German", "fluent"], []],
      // A language named like a country is still a language.
      [["en"], ["Georgian"], needs("Needs Georgian")],
    ]);
  });

  it("never skips a language's own English name", () => {
    for (const { code, name } of languageOptions()) {
      if (code === "en") continue;
      const judged = judgeEligibility(asking([name]), speaking(["en"]), "Bengaluru");
      expect(judged.reasons, `${code} ${name}`).toEqual(needs(`Needs ${name}`));
    }
  });

  it("stores the variant words as table keys, once", () => {
    for (const word of LANGUAGE_VARIANT_WORDS) expect(word).toBe(nameKey(word));
    expect(new Set(LANGUAGE_VARIANT_WORDS).size).toBe(LANGUAGE_VARIANT_WORDS.length);
  });
});

describe("final review: a region beside a pinned place", () => {
  const INDIAN = eligibilityContext({
    location: { country: "India", visa_status: "Indian citizen; need sponsorship abroad" },
  } as unknown as Profile);
  const cantSponsor = quiet({ sponsorship: CANT_SPONSOR });
  const blocked = {
    status: "blocked",
    reasons: [
      { kind: "sponsorship", level: "blocked", text: "Can't sponsor visas", quote: CANT_QUOTE },
    ],
  };

  it.each(["Singapore (APAC)", "Sydney, Australia (APAC)", "Tokyo (APAC)", "Singapore"])(
    "an Indian citizen can't take %j from a posting that can't sponsor",
    (location) => {
      expect(judgeEligibility(cantSponsor, INDIAN, location)).toEqual(blocked);
    },
  );

  it("a region alone still opens the job to its members", () => {
    expect(judgeEligibility(cantSponsor, INDIAN, "APAC")).toEqual({ status: "ok", reasons: [] });
    expect(judgeEligibility(cantSponsor, INDIAN, "Remote - APAC")).toEqual({
      status: "ok",
      reasons: [],
    });
  });

  it("a region that is a remote option opens the job to its members", () => {
    const irish = ctx({ countries: ["IE"], known: true }, ["IE"]);
    expect(judgeEligibility(cantSponsor, irish, "Paris, France or Remote (EU)")).toEqual({
      status: "ok",
      reasons: [],
    });
    expect(judgeEligibility(cantSponsor, irish, "Paris, France (EU)")).toEqual(blocked);
    // The Indian citizen is blocked from both, as before.
    expect(judgeEligibility(cantSponsor, INDIAN, "Paris, France or Remote (EU)")).toEqual(blocked);
  });

  it("a remote limit's region is a remote option", () => {
    const remoteApac = quiet({
      sponsorship: CANT_SPONSOR,
      remoteScope: { value: ["APAC"], quote: "Remote anywhere in APAC" },
    });
    expect(judgeEligibility(remoteApac, INDIAN, "Singapore (APAC)")).toEqual({
      status: "ok",
      reasons: [],
    });
  });

  it("jobNeed names the pinned country as the sponsor country", () => {
    expect(jobNeed(cantSponsor, INDIAN, "Singapore (APAC)")).toEqual({
      need: "needs",
      country: "SG",
    });
  });
});

describe("final review: Italian provincial capitals written with their province code", () => {
  const ITALIAN = eligibilityContext({
    location: { country: "Italy", visa_status: "Italian citizen" },
  } as unknown as Profile);
  const cantSponsor = quiet({ sponsorship: CANT_SPONSOR });

  it.each([
    "Palermo, PA",
    "Cagliari, CA",
    "Como, CO",
    "Trento, TN",
    "Brescia, BS",
    "Monza, MB",
    "Ancona, AN",
    "Perugia, PG",
  ])("never blocks an Italian citizen in Italy at %j", (location) => {
    expect(judgeEligibility(cantSponsor, ITALIAN, location).status).not.toBe("blocked");
    expect(jobPlaces(cantSponsor, location).pinned).toEqual([]);
  });

  it("reads the city on its own, or with its country, as Italy", () => {
    for (const location of ["Palermo", "Monza, Italy", "Perugia (Italia)"]) {
      expect(jobPlaces(cantSponsor, location).countries, location).toEqual(["IT"]);
      expect(judgeEligibility(cantSponsor, ITALIAN, location), location).toEqual({
        status: "ok",
        reasons: [],
      });
    }
  });
});

describe("final review: a saved list adds to the visa status, per job", () => {
  const cantSponsor = quiet({ sponsorship: CANT_SPONSOR });
  const withList = (visa_status: string) =>
    eligibilityContext({
      location: { country: "United States", visa_status, work_countries: ["IN"] },
    } as unknown as Profile);

  it("a green card holder who also saved India can take a US job", () => {
    expect(judgeEligibility(cantSponsor, withList("Green card holder"), "Austin, TX")).toEqual({
      status: "ok",
      reasons: [],
    });
  });

  it("an H-1B holder who saved India is still blocked from a US job that can't sponsor", () => {
    expect(judgeEligibility(cantSponsor, withList("H-1B"), "Austin, TX").status).toBe("blocked");
  });
});

describe("re-review minor 1: an added Italian city on its own is a guess", () => {
  const cantSponsor = quiet({ sponsorship: CANT_SPONSOR });
  const verdict = (country: string, location: string): string =>
    judgeEligibility(cantSponsor, ctx({ countries: [country], known: true }, [country]), location)
      .status;

  it.each(["Ravenna", "Mantua", "Palermo", "Como", "Siena", "Modena", "Bergamo"])(
    "a bare %j pins nothing: a US citizen gets a check, an Italian no block",
    (location) => {
      expect(jobPlaces(cantSponsor, location)).toMatchObject({ countries: ["IT"], pinned: [] });
      expect(verdict("US", location)).toBe("check");
      expect(verdict("IT", location)).not.toBe("blocked");
    },
  );

  it.each([
    ["Palermo Soho", "AR"],
    ["Palermo", "AR"],
    ["Pavia, Iloilo", "PH"],
    ["Remoto Como Contratista", "MX"],
    ["REMOTO COMO CONTRATISTA", "MX"],
  ])("%j never blocks a citizen of %s", (location, country) => {
    expect(verdict(country, location)).not.toBe("blocked");
  });

  it.each(["Palermo, Italy", "Como, IT", "Bergamo (Italia)", "Milan, Bergamo"])(
    "%j, with Italy or a city that is certain beside it, still pins Italy",
    (location) => {
      expect(jobPlaces(cantSponsor, location).pinned).toEqual(["IT"]);
      expect(verdict("US", location)).toBe("blocked");
    },
  );

  it("the cities the table had before still pin Italy on their own", () => {
    for (const location of ["Rome", "Milan", "Turin", "Bologna", "Florence", "Naples", "Genoa"]) {
      expect(jobPlaces(cantSponsor, location).pinned, location).toEqual(["IT"]);
    }
  });
});

describe("re-review minor 2: Venice is in Italy and the US", () => {
  const cantSponsor = quiet({ sponsorship: CANT_SPONSOR });
  const italian = ctx({ countries: ["IT"], known: true }, ["IT"]);

  it("never blocks an Italian citizen at Venice's own province code", () => {
    for (const location of [
      "Venice, VE",
      "Venice (VE)",
      "Venezia, VE",
      "Venice",
      "Venice, Italy",
    ]) {
      expect(judgeEligibility(cantSponsor, italian, location).status, location).not.toBe("blocked");
    }
    expect(jobPlaces(cantSponsor, "Venice, Italy").pinned).toEqual(["IT"]);
  });

  it.each(["Venice, CA", "Venice, FL"])("%j still reads as the US", (location) => {
    expect(jobPlaces(cantSponsor, location).countries).toEqual(["US"]);
    expect(judgeEligibility(cantSponsor, USC, location)).toEqual({ status: "ok", reasons: [] });
  });
});

describe("re-review N2: a region beside a place it doesn't hold is another place", () => {
  const cantSponsor = quiet({ sponsorship: CANT_SPONSOR });
  const german = ctx({ countries: ["DE"], known: true }, ["DE"]);

  it.each([
    "London, UK; North America",
    "London, UK or North America",
    "UK, North America",
    "London or North America",
  ])("a US citizen can take %j", (location) => {
    expect(judgeEligibility(cantSponsor, USC, location)).toEqual({ status: "ok", reasons: [] });
  });

  it.each(["US/EU", "US, EMEA", "United States; Europe", "New York, NY; EMEA"])(
    "a German citizen can take %j",
    (location) => {
      expect(judgeEligibility(cantSponsor, german, location)).toEqual({
        status: "ok",
        reasons: [],
      });
    },
  );

  it("a country named beside a region stays open", () => {
    expect(judgeEligibility(cantSponsor, USC, "Toronto, Canada; US or EMEA").status).toBe("ok");
  });

  it.each(["Singapore (APAC)", "Sydney, Australia (APAC)", "Tokyo (APAC)", "Singapore; US; APAC"])(
    "a region that holds the pinned place says where it is: %j",
    (location) => {
      expect(judgeEligibility(cantSponsor, IN, location).status).toBe("blocked");
    },
  );

  it("a remote option stays open, whatever place it holds", () => {
    expect(judgeEligibility(cantSponsor, german, "Paris, France or Remote (EU)").status).toBe("ok");
    expect(judgeEligibility(cantSponsor, german, "Paris, France (EU)").status).toBe("blocked");
  });
});

describe("final review: Verona, Parma and Lodi are US towns that hire too", () => {
  const cantSponsor = quiet({ sponsorship: CANT_SPONSOR });
  const citizenOf = (country: string, visa_status: string): EligibilityContext =>
    eligibilityContext({ location: { country, visa_status } } as unknown as Profile);
  const ITALIAN = citizenOf("Italy", "Italian citizen");
  const AMERICAN = citizenOf("United States", "US citizen");

  it.each(["Verona", "Parma", "Lodi"])(
    "a bare %j pins nothing, so it blocks neither a US nor an Italian citizen",
    (location) => {
      expect(jobPlaces(cantSponsor, location).pinned).toEqual([]);
      expect(judgeEligibility(cantSponsor, AMERICAN, location).status).not.toBe("blocked");
      expect(judgeEligibility(cantSponsor, ITALIAN, location).status).not.toBe("blocked");
    },
  );

  it.each(["Verona, VR", "Parma, PR", "Lodi, LO", "Verona (VR)", "Parma (PR)", "Lodi (LO)"])(
    "never blocks an Italian citizen in Italy at %j",
    (location) => {
      expect(judgeEligibility(cantSponsor, ITALIAN, location).status).not.toBe("blocked");
    },
  );

  it.each(["Verona, Italy", "Parma, Italia", "Lodi (Italy)"])(
    "%j, with its country, is still Italy",
    (location) => {
      expect(jobPlaces(cantSponsor, location).pinned).toEqual(["IT"]);
    },
  );

  it.each(["Verona, WI", "Parma, OH", "Lodi, CA"])("%j still reads as the US", (location) => {
    expect(jobPlaces(cantSponsor, location).countries).toEqual(["US"]);
    expect(judgeEligibility(cantSponsor, AMERICAN, location)).toEqual({
      status: "ok",
      reasons: [],
    });
  });
});

describe("final review: an added Italian name that is a word, or a place, elsewhere", () => {
  const cantSponsor = quiet({ sponsorship: CANT_SPONSOR });
  const MX = ctx({ countries: ["MX"], known: true }, ["MX"]);
  const AR = ctx({ countries: ["AR"], known: true }, ["AR"]);

  it.each([
    "Remoto como contratista",
    "Trabajo como freelance",
    "Remoto (como PJ)",
    "Contratação em massa",
    "Remoto, prato principal",
  ])("%j, where the name is an ordinary word, names no place, so it never blocks", (location) => {
    expect(jobPlaces(cantSponsor, location).countries).toEqual([]);
    expect(judgeEligibility(cantSponsor, MX, location).status).toBe("check");
  });

  it.each(["Como", "COMO", "Como, Lombardia", "Lake Como", "Massa", "Prato"])(
    "%j, capitalised, is still the Italian city",
    (location) => {
      expect(jobPlaces(cantSponsor, location).countries).toEqual(["IT"]);
    },
  );

  it("never blocks an Argentine citizen at Buenos Aires's Palermo", () => {
    for (const location of ["Palermo, CABA", "Palermo, Buenos Aires", "CABA"]) {
      expect(judgeEligibility(cantSponsor, AR, location).status, location).toBe("ok");
    }
  });
});

describe("final review: '&' and '+' split a required-languages list outside brackets", () => {
  const QUOTE = "Fluent English & Spanish required";
  const speaksEnglish = ctx(IN.rights, IN.home, ["en"]);

  it.each(["English & Spanish", "English + Spanish", "English+Spanish"])(
    "%j is two languages, so an English speaker needs Spanish",
    (value) => {
      const facts = quiet({ languages: { value: [value], quote: QUOTE } });
      expect(judgeEligibility(facts, speaksEnglish, "Bengaluru")).toEqual({
        status: "check",
        reasons: [{ kind: "languages", level: "check", text: "Needs Spanish", quote: QUOTE }],
      });
    },
  );

  it("reads a stored LANGUAGES line with '&' as two languages", () => {
    const parsed = parseEligibility(
      `## ELIGIBILITY\nLANGUAGES: English & Spanish — "${QUOTE}"`,
      `The role: ${QUOTE}.`,
    );
    expect(parsed?.languages.value).toEqual(["English", "Spanish"]);
  });

  it("never splits inside brackets, nor a level written with '+'", () => {
    for (const value of ["German (B2+ & fluent)", "German (C1 & above)", "German B2+"]) {
      const facts = quiet({ languages: { value: [value], quote: QUOTE } });
      expect(judgeEligibility(facts, ctx(IN.rights, IN.home, ["de"]), "Bengaluru"), value).toEqual({
        status: "ok",
        reasons: [],
      });
    }
  });
});
