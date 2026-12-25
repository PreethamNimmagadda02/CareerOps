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
    // As typed, in lower case. The code is a country's too, and the tables don't know the town.
    [
      ["naperville, il", "united states"],
      ["New York, NY", "Seattle, WA", "Chicago", "Boston, MA"],
    ],
    [["tempe, az", "usa"], ["New York, NY"]],
    [["durham, nc 27701", "us"], ["Austin, TX"]],
    [
      ["ulm, de", "germany"],
      ["Berlin", "München", "Hamburg"],
    ],
    [["nashik, in", "india"], ["Mumbai"]],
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
    [
      ["naperville, il", "united states"],
      ["Remote - US", "Remote - Texas", "Naperville", "Naperville, IL", "United States"],
    ],
    [
      ["ulm, de", "germany"],
      ["Remote - Germany", "Ulm", "Ulm, Baden-Württemberg", "Deutschland"],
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
    // The code is in neither country, or could be in both, so it settles nothing.
    [["naperville, il", "canada"], ["Toronto"]],
    [
      ["naperville, il", "united states", "israel"],
      ["New York, NY", "Tel Aviv"],
    ],
    [
      ["england", "united kingdom"],
      ["Edinburgh", "London"],
    ],
    [["singapore"], ["Singapore"]],
  ])("%j takes the whole of what is listed without one of its places", (preferred, jobs) => {
    for (const job of jobs) expect(match(preferred, job).preferred, job).toBe(true);
  });

  it.each([
    [
      ["austin", "texas", "usa"],
      ["United States", "USA", "U.S.", "United States (Hybrid)"],
    ],
    [["austin", "tx", "us"], ["United States"]],
    [
      ["london", "uk"],
      ["United Kingdom", "Great Britain"],
    ],
    [
      ["berlin", "deutschland"],
      ["Germany", "Deutschland", "Allemagne"],
    ],
    [
      ["台北", "台灣"],
      ["Taiwan", "台灣", "台湾"],
    ],
    [["東京", "日本"], ["Japan"]],
    [["madrid", "españa"], ["Spain"]],
    [
      ["são paulo", "brasil"],
      ["Brazil", "On-site, Brazil"],
    ],
  ])("%j takes a job listed as the country alone, in any spelling", (preferred, jobs) => {
    for (const job of jobs) expect(match(preferred, job).preferred, job).toBe(true);
  });

  it.each([
    // Another country, or more than the country's name.
    [
      ["austin", "texas", "usa"],
      ["Canada", "Seattle, United States", "Round Rock, United States"],
    ],
    [
      ["berlin", "deutschland"],
      ["Austria", "Munich, Germany", "Ulm, Germany"],
    ],
    // "CA" and "IN" may be states.
    [["toronto", "canada"], ["CA"]],
    [["pune", "bharat"], ["IN"]],
    // Only the city is listed.
    [["austin"], ["United States"]],
  ])("%j doesn't take %j for the country alone", (preferred, jobs) => {
    for (const job of jobs) expect(match(preferred, job).eligible, job).toBe(false);
  });

  it("doesn't take a remote job for someone who wants none", () => {
    const prefs = normalizeMatchingPrefs({
      preferred_locations: ["austin", "texas", "usa"],
      remote_ok: false,
    });
    expect(locationMatch("Remote - United States", prefs).eligible).toBe(false);
    expect(locationMatch("United States", prefs).eligible).toBe(true);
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

describe("a saved two-letter code", () => {
  it.each([
    [["tx"], ["Dallas, TX", "Round Rock TX", "US-TX-Austin", "Remote - TX", "DALLAS, TX (HYBRID)"]],
    [["on"], ["Ottawa, ON", "London, ON"]],
    [["de"], ["Munich, DE", "Wilmington, DE"]],
    [["or"], ["Portland, OR"]],
    [["TX"], ["Dallas, TX"]],
  ])("%j matches the code in capitals", (preferred, jobs) => {
    for (const job of jobs) expect(match(preferred, job).preferred, job).toBe(true);
  });

  it.each([
    [["on"], ["Berlin, on-site", "On-site, Berlin", "ON-SITE, Berlin", "On site in Munich"]],
    [["in"], ["Work in Berlin", "IN-OFFICE, Berlin", "Engineer in Paris"]],
    [["de"], ["Rio de Janeiro", "Ciudad de México", "Área de Lisboa"]],
    [["or"], ["Berlin or Munich", "Remote or Paris"]],
    [["it"], ["Milano, It", "Join it in Paris"]],
    [["me"], ["Contact me, Paris"]],
    [["tx"], ["Austintx", "TXK, Paris"]],
  ])("%j is no word", (preferred, jobs) => {
    for (const job of jobs) expect(match(preferred, job).preferred, job).toBe(false);
  });

  it("limits a remote role the same way", () => {
    const outside = match(["on"], "Remote - Based on Mars");
    expect(outside.eligible).toBe(false);
    expect(match(["mars"], "Remote - Based on Mars").eligible).toBe(true);
    expect(match(["berlin"], "Remote - ZX", ["zx"]).eligible).toBe(true);
  });

  it.each([
    [["uk"], "Leeds, UK"],
    [["uk"], "Leeds"],
    [["us"], "New York, NY"],
    [["eu"], "Berlin"],
  ])("%j still names its country or region: %s", (preferred, job) => {
    expect(match(preferred, job).preferred).toBe(true);
  });

  it("names no country, whatever case it was saved in", () => {
    expect(match(["CA"], "Vancouver, British Columbia").preferred).toBe(false);
    expect(match(["CA"], "San Diego, CA").preferred).toBe(true);
  });
});

describe("a US state's code saved beside a city that isn't in that state", () => {
  const remoteInTheUs = ["Remote - US", "Remote, United States", "US Remote"];

  // What a résumé's "Dublin, OH" fills when the résumé gives no country.
  it.each([
    [
      ["dublin", "oh"],
      ["Dublin, OH", "Dublin, Ohio"],
    ],
    [["dublin", "ca"], ["Dublin, CA"]],
    [["birmingham", "al"], ["Birmingham, AL"]],
    [["athens", "ga"], ["Athens, GA"]],
    [["warsaw", "in"], ["Warsaw, IN"]],
    [["paris", "tx"], ["Paris, TX"]],
    [["vancouver", "wa"], ["Vancouver, WA"]],
    [["milan", "tn"], ["Milan, TN"]],
  ])("%j may work in the US", (preferred, home) => {
    for (const job of [...remoteInTheUs, ...home]) {
      expect(match(preferred, job).eligible, job).toBe(true);
    }
    // Only a remote limit reads it so: no other US job on site.
    for (const job of ["New York, NY", "United States", "Hybrid - US", "Boston, Massachusetts"]) {
      expect(match(preferred, job).eligible, job).toBe(false);
    }
  });

  it.each([
    [["ulm", "de"]],
    [["nashik", "in"]],
    [["munich", "de"]],
    [["toronto", "on"]],
    [["london", "on"]],
    [["london", "uk"]],
    [["paris", "fr"]],
    [["perth", "wa"]],
    [["florianópolis", "sc"]],
    // There is a Cambridge in Massachusetts too, so the code says which one, not where to work.
    [["cambridge", "ma"]],
    // The code of the city's own province or district.
    [["milano", "mi"]],
    [["palermo", "pa"]],
    [["bogotá", "dc"]],
  ])("%j says nothing about the US", (preferred) => {
    for (const job of remoteInTheUs) expect(match(preferred, job).eligible, job).toBe(false);
  });

  it.each([[["dublin", "oh", "ireland"]], [["dublin", "oh", "europe"]]])(
    "%j lists where to work, so the code adds nothing",
    (preferred) => {
      for (const job of remoteInTheUs) expect(match(preferred, job).eligible, job).toBe(false);
      expect(match(preferred, "Remote - Ireland").eligible).toBe(true);
    },
  );

  it("counts for the places a user may work in too", () => {
    expect(match(["berlin"], "Remote - US", ["dublin", "oh"]).eligible).toBe(true);
    expect(match(["berlin"], "Dublin, OH", ["dublin", "oh"]).eligible).toBe(false);
  });
});

describe("a listed state", () => {
  it.each([
    [["texas"], ["Dallas, TX", "Cedar Park, TX", "Round Rock TX", "Remote - TX", "Plano, Texas"]],
    [["new york state"], ["Buffalo, NY", "Remote - NY", "New York, NY"]],
    [["washington state"], ["Seattle, WA", "Redmond, Washington"]],
    [["georgia, united states"], ["Savannah, GA", "Atlanta, Georgia"]],
    [["punjab, india"], ["Ludhiana, Punjab, India"]],
    [["ontario"], ["Ottawa, ON"]],
    [["louisiana"], ["New Orleans, LA", "Lafayette, LA"]],
  ])("%j takes the places written with it", (preferred, jobs) => {
    for (const job of jobs) expect(match(preferred, job).preferred, job).toBe(true);
  });

  it.each([
    [["texas"], ["New York, NY", "Remote USA (excluding TX)", "Berlin"]],
    [["washington state"], ["Washington, DC", "Perth, WA"]],
    [["washington"], ["Seattle, WA"]],
    [["louisiana"], ["LA", "LA, CA", "Los Angeles"]],
    [["ontario"], ["ON-SITE, Berlin"]],
    [["cedar park, texas"], ["Dallas, TX"]],
    [["punjab, india"], ["Lahore, Punjab, Pakistan"]],
  ])("%j takes no other place", (preferred, jobs) => {
    for (const job of jobs) expect(match(preferred, job).preferred, job).toBe(false);
  });
});

describe("a listed town no table knows", () => {
  it.each([
    [["Nashik, India"], ["Nashik", "Nashik, Maharashtra", "Nashik (Hybrid)", "Nashik, India"]],
    [["Ulm, Germany"], ["Ulm", "Ulm, Baden-Württemberg", "Remote - Ulm", "ULM"]],
    [["Springfield, IL"], ["Springfield", "Springfield, Illinois"]],
    [["Naples, FL"], ["Naples, Florida"]],
  ])("%j matches on the town's name", (preferred, jobs) => {
    for (const job of jobs) expect(match(preferred, job).preferred, job).toBe(true);
  });

  it.each([
    [["Nashik, India"], ["Pune", "Remote - Germany", "Nashikville"]],
    [["Springfield, IL"], ["Springfield, MA", "Springfield, Queensland, Australia"]],
    [["Naples, FL"], ["Naples", "Naples, Italy", "Miami, FL"]],
    // Neither part is a town: a country, a region, a code, a way of working, a known city.
    [["Georgia, USA"], ["Tbilisi"]],
    [["Europe, Germany"], ["Paris, Europe"]],
    [["TX, USA"], ["TXK"]],
    [["Remote, India"], ["Remote - Germany"]],
    [["Hybrid, India"], ["Berlin (Hybrid)"]],
    [["Portland, OR"], ["Portland, ME"]],
  ])("%j matches nothing else", (preferred, jobs) => {
    for (const job of jobs) expect(match(preferred, job).preferred, job).toBe(false);
  });

  it("counts among the places a user may work in", () => {
    expect(match(["berlin"], "Remote - Ulm", ["Ulm, Germany"]).eligible).toBe(true);
  });
});

describe("a code typed after its city", () => {
  // The profile form stores what was typed in lower case.
  it.each([
    ["dublin, oh", ["Dublin, OH", "Dublin, Ohio"], ["Dublin, Ireland", "Dublin"]],
    ["dublin, oh 43017", ["Dublin, OH"], ["Dublin, Ireland"]],
    ["paris, tx, usa", ["Paris, TX", "Remote - US"], ["Paris, France", "Remote - France"]],
    ["london, on", ["London, ON", "London, Ontario, Canada"], ["London", "London, UK"]],
    ["richmond, bc", ["Richmond, BC", "Richmond, British Columbia"], ["Richmond, VA"]],
    ["perth, wa", ["Perth", "Perth, Western Australia"], ["Seattle, WA"]],
    ["berlin, de", ["Berlin", "Remote - Germany"], ["Dover, DE", "Remote - US"]],
    ["bangalore, in", ["Bengaluru, Karnataka", "Remote - India"], ["Gary, IN", "Remote - US"]],
    ["tel aviv, il", ["Tel Aviv", "Remote - Israel"], ["Chicago, IL"]],
    // The tables don't know the town, and the code may be a country's or a state's.
    ["ulm, de", ["Ulm", "Ulm, Germany"], ["Dover, DE", "Hamburg"]],
    ["nashik, in", ["Nashik", "Nashik, Maharashtra"], ["Gary, IN", "Pune"]],
  ])("reads the code of %s", (typed, mine, others) => {
    for (const job of mine) expect(match([typed], job).eligible, job).toBe(true);
    for (const job of others) expect(match([typed], job).eligible, job).toBe(false);
  });
});

describe("a place listed with its country, and a town of that name in another", () => {
  it.each([
    [["san francisco, united states"], ["San Francisco, Córdoba, Argentina"]],
    [["san francisco, ca"], ["San Francisco, Córdoba, Argentina", "San Francisco, Argentina"]],
    [["san francisco, united states"], ["San Francisco, Heredia, Costa Rica"]],
    [["san antonio, united states"], ["San Antonio, Valparaíso, Chile"]],
    [["palermo, italy"], ["Palermo, Buenos Aires, Argentina"]],
  ])("%j doesn't match %j", (preferred, jobs) => {
    for (const job of jobs) {
      expect(match(preferred, job), job).toMatchObject({ eligible: false, preferred: false });
    }
  });

  it.each([
    [
      ["san francisco, united states"],
      [
        "San Francisco",
        "San Francisco, CA",
        "San Francisco, California, United States",
        "San Francisco / Córdoba, Argentina",
        "San Francisco, Buenos Aires, Argentina",
        "San Francisco, Toronto, Canada",
      ],
    ],
    [["london, united kingdom"], ["London, Berlin, Germany", "London, Montreal, Singapore"]],
    [["córdoba, argentina"], ["Córdoba", "San Francisco, Córdoba, Argentina"]],
  ])("%j still matches %j", (preferred, jobs) => {
    for (const job of jobs) expect(match(preferred, job).preferred, job).toBe(true);
  });
});

describe("an Indian city in its own scripts", () => {
  it.each([
    [["bangalore"], ["बेंगलुरु", "ಬೆಂಗಳೂರು, ಕರ್ನಾಟಕ", "बेंगलुरु, भारत"]],
    [["ಬೆಂಗಳೂರು"], ["Bengaluru", "Bangalore, India"]],
    [["mumbai, india"], ["मुंबई"]],
    [["சென்னை"], ["Chennai, Tamil Nadu"]],
  ])("%j matches %j", (preferred, jobs) => {
    for (const job of jobs) expect(match(preferred, job).preferred, job).toBe(true);
  });

  it("isn't another city", () => {
    expect(match(["mumbai"], "नवी मुंबई").preferred).toBe(false);
    expect(match(["pune"], "बेंगलुरु").preferred).toBe(false);
  });
});
