import { describe, expect, it } from "vitest";

import {
  judgeEligibility,
  parseEligibility,
  unknownEligibilityContext,
  type EligibilityContext,
  type EligibilityFacts,
} from "../src/lib/eligibility.js";
import { freeMovementCountries } from "../src/lib/geo/free-movement.js";
import type { WorkRights } from "../src/lib/work-rights.js";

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
