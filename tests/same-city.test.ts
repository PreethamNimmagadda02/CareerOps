import { describe, expect, it } from "vitest";

import { CITIES } from "../src/lib/geo/cities.js";
import { citySubdivisions, placeInfo } from "../src/lib/geo/places.js";
import { SUBDIVISIONS } from "../src/lib/geo/subdivisions.js";
import { isHighSignal, locationMatch, normalizeMatchingPrefs } from "../src/lib/matching.js";
import type { Job } from "../src/types.js";

/** Whether a job there is one of the places a user with this one preferred place asked for. */
function preferred(place: string, job: string): boolean {
  const prefs = normalizeMatchingPrefs({
    preferred_locations: [place],
    work_setups: ["hybrid", "on_site"],
  });
  const match = locationMatch(job, prefs);
  expect(match.eligible, `${place} / ${job}: eligible`).toBe(match.preferred);
  return match.preferred;
}

describe("two cities of one name in different states are different places", () => {
  it.each([
    // United States
    ["Portland, OR", "Portland, ME"],
    ["Columbus, OH", "Columbus, GA"],
    ["Kansas City, MO", "Kansas City, KS"],
    ["Arlington, VA", "Arlington, TX"],
    ["Austin, TX", "Austin, MN"],
    ["Venice, CA", "Venice, FL"],
    ["Portland, Oregon", "Portland, ME"],
    ["Portland, Oregon", "Portland, Maine, United States"],
    ["Columbus, Ohio", "Columbus, Georgia"],
    ["Portland, OR", "Portland ME"],
    ["Portland, OR", "Portland (ME)"],
    ["Portland, OR", "Portland, ME (Hybrid)"],
    ["Portland, OR", "Portland Office, ME"],
    ["Portland, OR", "Portland, US-ME"],
    // The state written before the city.
    ["Portland, OR", "US, ME, Portland"],
    ["Portland, OR", "US-ME-Portland"],
    ["Portland, OR", "United States - Maine - Portland"],
    // As a user types it.
    ["portland, or", "Portland, ME"],
    ["austin, tx", "Austin, MN"],
    // A state that shares its name with a city, before its country.
    ["Portland, OR", "Portland, New York, United States"],
    // Canada, Australia, India, Germany, Brazil, Mexico, United Kingdom
    ["Kingston, ON", "Kingston, NS"],
    ["Halifax, Nova Scotia", "Halifax, Ontario"],
    ["Newcastle, NSW", "Newcastle, WA, Australia"],
    ["Perth, Western Australia", "Perth, Tasmania"],
    ["Perth WA 6000", "Perth TAS"],
    ["Hyderabad, Telangana", "Hyderabad, Karnataka"],
    ["Bengaluru, KA", "Bangalore, West Bengal"],
    ["Frankfurt, Hesse", "Frankfurt, Brandenburg"],
    ["München, Bayern", "Munich, Saxony"],
    ["Campinas, SP", "Campinas, SC"],
    ["Joinville, Santa Catarina", "Joinville, Paraná"],
    ["Guadalajara, Jalisco", "Guadalajara, Sonora"],
    ["Newcastle upon Tyne, England", "Newcastle upon Tyne, Scotland"],
    // One state's name starts the other's, so the words of one place are in the other.
    ["Belo Horizonte, Mato Grosso", "Belo Horizonte, Mato Grosso do Sul"],
    ["Munich, Saxony", "Munich, Saxony-Anhalt"],
    ["Tijuana, Baja California", "Tijuana, Baja California Sur"],
  ])("%j and %j, either way round", (one, other) => {
    expect(preferred(one, other)).toBe(false);
    expect(preferred(other, one)).toBe(false);
  });

  it("holds for each of the countries with states, whatever the state", () => {
    for (const country of new Set(SUBDIVISIONS.map((state) => state.country))) {
      const states = SUBDIVISIONS.filter((state) => state.country === country);
      const city = CITIES.find(
        (each) =>
          each.country === country &&
          !states.some((state) => state.names.includes(each.names[0] ?? "")),
      )?.names[0];
      const cityNames = CITIES.flatMap((each) => (each.country === country ? each.names : []));
      // A state that shares its name with a city could be the next city of a list.
      const plain = states
        .flatMap((state) => state.names.slice(0, 1))
        .filter((name) => !cityNames.includes(name));
      for (const [at, state] of plain.entries()) {
        const next = plain[(at + 1) % plain.length] ?? "";
        expect(preferred(`${city}, ${state}`, `${city}, ${next}`), `${city}: ${state}`).toBe(false);
        expect(preferred(`${city}, ${state}`, `${city}, ${state}`), `${city}: ${state}`).toBe(true);
      }
    }
  });

  it("isn't let back in by the remote limit, the country or the high-signal check", () => {
    const user = normalizeMatchingPrefs({
      preferred_locations: ["Portland, OR"],
      include_titles: ["software engineer"],
      work_setups: ["remote", "hybrid", "on_site"],
      eligible_locations: ["United States", "Portland, OR"],
    });
    const none = { eligible: false, preferred: false, remote: false };
    for (const job of ["Portland, ME", "Salem, OR", "Bend, Oregon", "Austin, TX", "Oregon"]) {
      expect(locationMatch(job, user), job).toEqual(none);
    }
    const job = { title: "Software Engineer", location: "Portland, ME" } as Job;
    expect(isHighSignal(job, user)).toBe(false);
    expect(isHighSignal({ ...job, location: "Portland, OR" }, user)).toBe(true);
    // A role remote within the US is one this user can do, but not one in their city.
    expect(locationMatch("Remote - Portland, ME", user)).toEqual({
      eligible: true,
      preferred: false,
      remote: true,
    });
  });
});

describe("two spellings of one city are still the same place", () => {
  it.each([
    // One side names no state.
    ["Portland", "Portland, ME"],
    ["Portland, United States", "Portland, ME"],
    ["Bengaluru", "Bangalore, KA"],
    // The same state, written differently.
    ["Portland, OR", "Portland, Oregon, United States"],
    ["Portland, OR", "US, OR, Portland"],
    ["Portland, OR", "US-OR-Portland"],
    ["Portland, OR", "Portland, US-OR"],
    ["portland, or", "Portland, Oregon"],
    ["Kansas City, MO", "Kansas City, Missouri 64106"],
    ["New York, NY", "New York City, New York"],
    ["Bengaluru, Karnataka", "Bangalore, KA"],
    ["München, Bayern", "Munich, Bavaria"],
    ["Frankfurt, HE", "Frankfurt, Hessen, Germany"],
    ["Quebec City, QC", "Québec City, Québec"],
    ["Sydney, NSW", "Sydney, New South Wales, Australia"],
    ["Melbourne, Victoria", "Melbourne VIC 3000"],
    ["São Paulo, SP", "Sao Paulo, São Paulo, Brazil"],
    // A state the tables don't know, or a district.
    ["Portland, OR", "Portland, Pearl District"],
    ["Portland, Ore.", "Portland, ME"],
    ["Bengaluru, Whitefield", "Bengaluru, Karnataka"],
    // A country's own code is no state, though a state shares its letters.
    ["Bengaluru, Karnataka", "Bengaluru, IN"],
    ["Toronto, ON", "Toronto, CA"],
    ["Berlin, BE", "Berlin, DE"],
    ["Guadalajara, JAL", "Guadalajara, MEX"],
    // Time zones in brackets are no state.
    ["Austin, TX", "Austin (CT)"],
    // Telangana was part of Andhra Pradesh until 2014, and older posts still say so.
    ["Hyderabad, Telangana", "Hyderabad, Andhra Pradesh"],
    ["Hyderabad, TS", "Hyderabad, AP"],
  ])("%j and %j, either way round", (one, other) => {
    expect(preferred(one, other)).toBe(true);
    expect(preferred(other, one)).toBe(true);
  });
});

describe("a job or a list with several places matches on any that fits", () => {
  it.each([
    ["Portland, OR", "Portland, ME; Portland, OR"],
    ["Portland, OR", "Portland, ME | Portland"],
    ["Portland, OR", "Portland, OR, Austin, TX"],
    ["Austin, TX", "Portland, ME, Austin, TX"],
    ["Kansas City, KS", "Kansas City, MO/KS"],
    ["Kansas City, KS", "Kansas City, MO or KS"],
    // The next place is a city, or a place of its own, not the state of the one before it.
    ["San Francisco, CA", "San Francisco, New York"],
    ["San Francisco, CA", "Boston, San Francisco, New York, United States"],
    ["San Francisco, CA", "San Francisco or Texas"],
    ["San Francisco, CA", "San Francisco / Texas"],
    ["San Francisco, CA", "San Francisco, Nashua, NH"],
    ["San Francisco, CA", "CA, San Francisco, NY, New York"],
    ["New York, NY", "California, New York, Texas"],
    ["New York, NY", "New York, New Jersey"],
    ["New York, NY", "New York, NJ, CT"],
    ["Boston, MA", "Texas, Boston, Seattle"],
    ["Portland, OR", "Austin, TX, Portland"],
  ])("%j takes %j", (place, job) => {
    expect(preferred(place, job)).toBe(true);
  });

  it.each([
    ["Portland, OR", "Portland, ME; Austin, TX"],
    ["Portland, OR", "Portland, ME, Austin, TX"],
    ["Portland, OR", "Austin, TX, Portland, ME"],
    ["Kansas City, KS", "Kansas City, MO, Austin, TX"],
  ])("%j doesn't take %j", (place, job) => {
    expect(preferred(place, job)).toBe(false);
  });

  it("each of a user's places counts on its own", () => {
    const both = normalizeMatchingPrefs({
      preferred_locations: ["Portland, OR", "Portland, ME", "Columbus, OH"],
    });
    expect(locationMatch("Portland, Maine", both).preferred).toBe(true);
    expect(locationMatch("Portland, Oregon", both).preferred).toBe(true);
    expect(locationMatch("Portland, TX", both).preferred).toBe(false);
    expect(locationMatch("Columbus, GA", both).preferred).toBe(false);
  });
});

describe("citySubdivisions", () => {
  it.each([
    ["Portland, Oregon", ["US-OR"]],
    ["Portland, OR; Portland, ME", ["US-OR", "US-ME"]],
    ["Portland, OR; Portland", []],
    ["Portland", []],
    ["Hyderabad, Telangana", ["IN-TG", "IN-AP"]],
  ])("%j is written with %j", (text, ids) => {
    const info = placeInfo(text);
    expect(info.cities).toHaveLength(1);
    expect(citySubdivisions(info, info.cities[0] ?? "")).toEqual(ids);
  });

  it("gives none for a city the text doesn't name", () => {
    expect(citySubdivisions(placeInfo("Portland, OR"), "austin|US")).toEqual([]);
  });
});

describe("a preferred state, country or region still takes its places", () => {
  it.each([
    ["Oregon", "Portland, Oregon"],
    ["United States", "Portland, ME"],
    ["North America", "Portland, ME"],
    ["Karnataka", "Bengaluru, Karnataka"],
    ["Germany", "Frankfurt, Brandenburg"],
  ])("%j takes %j", (place, job) => {
    expect(preferred(place, job)).toBe(true);
  });
});
