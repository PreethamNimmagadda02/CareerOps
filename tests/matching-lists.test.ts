import { describe, expect, it } from "vitest";

import { locationMatch, normalizeMatchingPrefs } from "../src/lib/matching.js";

/** What a user with these preferred places, who takes remote roles, gets for a job there. */
function match(preferred: string[], job: string, eligible: string[] = []) {
  return locationMatch(
    job,
    normalizeMatchingPrefs({
      preferred_locations: preferred,
      eligible_locations: eligible,
      remote_ok: true,
    }),
  );
}

describe("a country listed with one of its places", () => {
  it.each([
    [
      ["austin", "tx", "united states"],
      ["New York, NY", "Seattle, WA", "Boston, MA", "Chicago"],
    ],
    [
      ["new york", "usa"],
      ["Austin, TX", "San Francisco, CA"],
    ],
    [
      ["texas", "us"],
      ["New York, NY", "Boston"],
    ],
    [
      ["san francisco, ca", "united states"],
      ["Austin, TX", "New York City"],
    ],
    [
      ["bengaluru", "india"],
      ["Mumbai", "Hyderabad, Telangana", "Pune, Maharashtra"],
    ],
    [
      ["karnataka", "india"],
      ["Mumbai", "Chennai"],
    ],
    [
      ["berlin", "germany"],
      ["München", "Hamburg", "Köln"],
    ],
    [
      ["東京", "日本"],
      ["大阪", "京都市"],
    ],
    [
      ["toronto", "on", "canada"],
      ["Vancouver, BC", "Montréal"],
    ],
    [
      ["london", "england", "united kingdom"],
      ["Manchester, UK", "Leeds"],
    ],
    // Any order, and any spelling of the country.
    [["Deutschland", "Berlin"], ["Munich"]],
    // A town the tables don't know, written with its country.
    [["nashik, india", "india"], ["Mumbai"]],
    // Only the code of a state says the town is there.
    [["cedar park", "tx", "united states"], ["New York, NY"]],
  ])("%j doesn't take the rest of the country", (preferred, jobs) => {
    for (const job of jobs) {
      expect(match(preferred, job), job).toEqual({
        eligible: false,
        preferred: false,
        remote: false,
      });
    }
  });

  it.each([
    [
      ["austin", "tx", "united states"],
      ["Austin, TX", "Austin", "Dallas, TX"],
    ],
    [
      ["austin", "tx", "united states"],
      ["New York, United States", "United States"],
    ],
    [
      ["berlin", "germany"],
      ["Berlin", "Berlin, Deutschland", "Munich, Germany", "Germany"],
    ],
    [
      ["東京", "日本"],
      ["東京都", "Tokyo, Japan", "日本", "大阪, 日本"],
    ],
  ])("%j keeps the place, and text that says the country's name", (preferred, jobs) => {
    for (const job of jobs) expect(match(preferred, job).preferred, job).toBe(true);
  });

  it.each([
    [
      ["austin", "tx", "united states"],
      ["Remote - US", "Remote (New York, NY)", "Remote"],
    ],
    [
      ["berlin", "germany"],
      ["Remote - Germany", "Homeoffice, Deutschland", "Remote (EMEA)"],
    ],
    [
      ["bengaluru", "india"],
      ["Remote, India", "Remote - Mumbai"],
    ],
  ])("%j still takes a role remote in the country", (preferred, jobs) => {
    for (const job of jobs) expect(match(preferred, job).eligible, job).toBe(true);
  });

  it.each([
    [["germany"], ["Berlin", "Köln"]],
    [
      ["austin", "canada"],
      ["Toronto", "Vancouver, BC"],
    ],
    [
      ["berlin", "germany", "france"],
      ["Lyon", "Paris"],
    ],
    [
      ["berlin", "germany", "europe"],
      ["München", "Lyon"],
    ],
    [
      ["berlin", "DACH"],
      ["München", "Wien"],
    ],
    [["remote", "united states"], ["New York, NY"]],
    [
      ["england", "united kingdom"],
      ["Edinburgh", "London"],
    ],
    [["singapore"], ["Singapore"]],
  ])("%j takes the whole of what is listed without one of its places", (preferred, jobs) => {
    for (const job of jobs) expect(match(preferred, job).preferred, job).toBe(true);
  });

  it("reads Georgia beside the United States as the state", () => {
    const user = ["Georgia", "United States"];
    expect(match(user, "Atlanta, Georgia").preferred).toBe(true);
    expect(match(user, "New York, NY").preferred).toBe(false);
    expect(match(user, "Tbilisi").preferred).toBe(false);
    expect(match(["Georgia"], "Tbilisi").preferred).toBe(true);
  });

  it("counts for the places a user may work in too, where only remote limits are asked", () => {
    expect(match(["berlin"], "Remote - Germany", ["munich", "germany"]).eligible).toBe(true);
    expect(match(["berlin"], "Munich", ["munich", "germany"]).eligible).toBe(false);
  });
});
