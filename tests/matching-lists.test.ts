import { describe, expect, it } from "vitest";

import { cityByOwnCode } from "../src/lib/geo/place-entries.js";
import { locationMatch, normalizeMatchingPrefs } from "../src/lib/matching.js";
import { growth, LINEAR } from "./helpers/growth.js";

/** What a user with these preferred places, who takes remote roles, gets for a job there. */
function match(preferred: string[], job: string, eligible: string[] = []) {
  return locationMatch(
    job,
    normalizeMatchingPrefs({
      preferred_locations: preferred,
      eligible_locations: eligible,
      work_setups: ["remote", "hybrid", "on_site"],
    }),
  );
}

describe("another country's place of the same name", () => {
  it.each([
    [
      ["london", "united kingdom"],
      ["New London, CT", "London, KY, USA", "London, Ontario"],
    ],
    [
      ["dublin", "ireland"],
      ["Dublin, CA", "Dublin, OH", "US-CA-Dublin"],
    ],
    [["paris", "france"], ["Paris, TX"]],
  ])("%j isn't %j", (preferred, jobs) => {
    for (const job of jobs) expect(match(preferred, job).eligible, job).toBe(false);
  });

  it.each(["La Palma, CA", "Dublin, OH", "London, Ontario", "Paris, TX"])(
    "still finds %s for a user who lists it with its state",
    (place) => {
      expect(match([place.toLowerCase()], place).preferred).toBe(true);
    },
  );

  it("keeps the listed one, however it is written", () => {
    for (const job of ["London", "GB-London", "Greater London, UK", "London / New York, NY"]) {
      expect(match(["london", "united kingdom"], job).preferred, job).toBe(true);
    }
  });
});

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
    // Naming the country as well changes nothing: a board writes the same place both ways.
    [
      ["san jose", "california", "united states"],
      ["New York, New York, United States", "New York, United States", "United States, Texas"],
    ],
    [
      ["bengaluru", "karnataka", "india"],
      ["Mumbai, India", "Pune, Maharashtra, India"],
    ],
    [
      ["berlin", "germany"],
      ["Munich, Germany", "Hamburg, Germany; Köln, Germany"],
    ],
    [["東京", "日本"], ["大阪, 日本"]],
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
      ["Dallas, Texas, United States", "United States", "New York, NY • United States"],
    ],
    [
      ["berlin", "germany"],
      [
        "Berlin",
        "Berlin, Deutschland",
        "Munich, Germany; Germany",
        "Germany",
        "Grünheide, Germany",
      ],
    ],
    [
      ["東京", "日本"],
      ["東京都", "Tokyo, Japan", "日本"],
    ],
  ])("%j keeps the place, and the country without another place in it", (preferred, jobs) => {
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
      work_setups: ["hybrid", "on_site"],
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

describe("a city typed with its own local code", () => {
  // The last column is whether "Remote - US" is taken too. A US state's code keeps its US reading,
  // since "milan, mi" is also a town in Michigan.
  it.each([
    ["milano, mi", "Milan, Italy", "Remote - Italy", true],
    ["roma, rm", "Rome, Italy", "Remote - Italy", false],
    ["torino, to", "Turin, Italy", "Remote - Italy", false],
    ["napoli, na", "Naples, Italy", "Remote - Italy", false],
    ["firenze, fi", "Florence, Italy", "Remote - Italy", false],
    ["bologna, bo", "Bologna, Italy", "Remote - Italy", false],
    ["genova, ge", "Genoa, Italy", "Remote - Italy", false],
    ["venezia, ve", "Venice, Italy", "Remote - Italy", false],
    ["bari, ba", "Bari, Italy", "Remote - Italy", false],
    ["palermo, pa", "Palermo, Italy", "Remote - Italy", true],
    ["catania, ct", "Catania, Italy", "Remote - Italy", true],
    ["verona, vr", "Verona, Italy", "Remote - Italy", false],
    ["padova, pd", "Padua, Italy", "Remote - Italy", false],
    ["trieste, ts", "Trieste, Italy", "Remote - Italy", false],
    ["milano (mi)", "Milan, Italy", "Remote - Italy", false],
    ["roma (rm)", "Rome, Italy", "Remote - Italy", false],
    ["utrecht, ut", "Utrecht, Netherlands", "Remote - Netherlands", true],
    ["amsterdam, nh", "Amsterdam, Netherlands", "Remote - Netherlands", true],
    ["rotterdam, zh", "Rotterdam, Netherlands", "Remote - Netherlands", false],
    ["eindhoven, nb", "Eindhoven, Netherlands", "Remote - Netherlands", false],
    ["bogotá, dc", "Bogota, Colombia", "Remote - Colombia", true],
    ["bogotá, d.c.", "Bogota, Colombia", "Remote - Colombia", false],
    ["caracas, dc", "Caracas, Venezuela", "Remote - Venezuela", true],
    ["buenos aires, ba", "Buenos Aires, Argentina", "Remote - Argentina", false],
    ["buenos aires, caba", "Buenos Aires, Argentina", "Remote - Argentina", false],
    ["são paulo, sp", "Sao Paulo, Brazil", "Remote - Brazil", false],
    ["florianópolis, sc", "Florianopolis, Brazil", "Remote - Brazil", false],
    ["belém, pa", "Belem, Brazil", "Remote - Brazil", false],
    ["salvador, ba", "Salvador, Brazil", "Remote - Brazil", false],
    ["cuiabá, mt", "Cuiaba, Brazil", "Remote - Brazil", false],
    ["maceió, al", "Maceio, Brazil", "Remote - Brazil", false],
    ["zürich, zh", "Zurich, Switzerland", "Remote - Switzerland", false],
    ["genève, ge", "Geneva, Switzerland", "Remote - Switzerland", false],
    ["guadalajara, jal", "Guadalajara, Mexico", "Remote - Mexico", false],
    ["méxico, cdmx", "Mexico City, Mexico", "Remote - Mexico", false],
    ["monterrey, nl", "Monterrey, Mexico", "Remote - Mexico", false],
    ["tijuana, bc", "Tijuana, Mexico", "Remote - Mexico", false],
    ["bengaluru, ka", "Bengaluru, India", "Remote - India", false],
    ["mumbai, mh", "Mumbai, India", "Remote - India", false],
    ["chennai, tn", "Chennai, India", "Remote - India", false],
    ["kochi, kl", "Kochi, India", "Remote - India", false],
    ["ahmedabad, gj", "Ahmedabad, India", "Remote - India", false],
    ["perth, wa", "Perth, Australia", "Remote - Australia", false],
    ["adelaide, sa", "Adelaide, Australia", "Remote - Australia", false],
    ["darwin, nt", "Darwin, Australia", "Remote - Australia", false],
    ["sydney, nsw", "Sydney, Australia", "Remote - Australia", false],
    ["cape town, wc", "Cape Town, South Africa", "Remote - South Africa", false],
    ["johannesburg, gp", "Johannesburg, South Africa", "Remote - South Africa", false],
    ["madrid, md", "Madrid, Spain", "Remote - Spain", true],
    ["münchen, by", "Munich, Germany", "Remote - Germany", false],
    ["wien, w", "Vienna, Austria", "Remote - Austria", false],
    ["metro manila, ncr", "Manila, Philippines", "Remote - Philippines", false],
    ["lagos, la", "Lagos, Nigeria", "Remote - Nigeria", true],
    ["london, uk", "London, UK", "Remote - UK", false],
    ["dublin, ie", "Dublin, Ireland", "Remote - Ireland", false],
    ["dublin, oh", "Dublin, OH", "Remote - US", true],
    ["naples, fl", "Naples, FL", "Remote - US", true],
    ["milan, mi", "Milan, MI", "Remote - US", true],
  ])("%s takes %s and %s (the US too: %s)", (entry, job, remote, us) => {
    expect(match([entry], job).preferred).toBe(true);
    expect(match([entry], remote).eligible).toBe(true);
    expect(match([entry], "Remote - US").eligible).toBe(us);
  });

  it.each([
    ["Roma, RM", "Rome, Italy", "Remote - Italy"],
    ["Roma (RM)", "Rome, Italy", "Remote - Italy"],
    ["Milano (MI)", "Milan, Italy", "Remote - Italy"],
    ["Milano MI", "Milan, Italy", "Remote - Italy"],
    ["Eindhoven NB", "Eindhoven, Netherlands", "Remote - Netherlands"],
    ["torino to", "Turin, Italy", "Remote - Italy"],
    ["köln (nw)", "Cologne, Germany", "Remote - Germany"],
  ])("%s is that city in any form the reader takes", (entry, job, remote) => {
    expect(match([entry], job).preferred).toBe(true);
    expect(match([entry], remote).eligible).toBe(true);
  });

  it.each([
    ["milano, mi, italia", "Milan, Italy", "Remote - Italy"],
    ["roma, rm, italia", "Rome, Italy", "Remote - Italy"],
    ["torino (to), italy", "Turin, Italy", "Remote - Italy"],
    ["genève, ge, suisse", "Geneva, Switzerland", "Remote - Switzerland"],
    ["bogotá, dc, colombia", "Bogota, Colombia", "Remote - Colombia"],
    ["eindhoven, nb, netherlands", "Eindhoven, Netherlands", "Remote - Netherlands"],
  ])("%s, with its country too, is that city only", (entry, job, remote) => {
    expect(match([entry], job).preferred).toBe(true);
    expect(match([entry], remote).eligible).toBe(true);
    expect(match([entry], "Remote - US").eligible).toBe(false);
  });

  it("believes the country when it isn't the city's", () => {
    expect(cityByOwnCode("milan, mi, united states")).toBeNull();
    expect(cityByOwnCode("roma, rm, australia")).toBeNull();
    expect(match(["milan, mi, usa"], "Remote - US").eligible).toBe(true);
    expect(match(["milan, mi, usa"], "Milan, Italy").eligible).toBe(false);
    expect(match(["paris, tx, usa"], "Paris, France").eligible).toBe(false);
  });

  it("doesn't take the rest of the country, nor the place the code means elsewhere", () => {
    expect(match(["roma, rm"], "Milan, Italy").eligible).toBe(false);
    expect(match(["torino, to"], "Rome, Italy").eligible).toBe(false);
    expect(match(["eindhoven, nb"], "Remote - Canada").eligible).toBe(false);
    expect(match(["genève, ge"], "Remote - Georgia").eligible).toBe(false);
    expect(match(["milano, mi"], "Detroit, MI").eligible).toBe(false);
  });

  it("keeps everything for the town in Michigan", () => {
    for (const job of ["Milan, MI", "Milan, Michigan", "Remote - US", "United States, Remote"]) {
      expect(match(["milan, mi"], job).eligible, job).toBe(true);
    }
  });

  it("lets a country listed beside it say which of the two is meant", () => {
    const inTheUs = ["milan, mi", "united states"];
    expect(match(inTheUs, "Milan, MI").eligible).toBe(true);
    expect(match(inTheUs, "Remote - US").eligible).toBe(true);
    expect(match(inTheUs, "Milan, Italy").eligible).toBe(false);
    expect(match(inTheUs, "Remote - Italy").eligible).toBe(false);
    const inItaly = ["milano, mi", "italia"];
    expect(match(inItaly, "Milan, Italy").eligible).toBe(true);
    expect(match(inItaly, "Remote - Italy").eligible).toBe(true);
    expect(match(inItaly, "Rome, Italy").eligible).toBe(false);
    expect(match(inItaly, "Remote - US").eligible).toBe(false);
  });

  it.each([
    ["dublin, oh", "Remote - US", "Remote - Ireland"],
    ["melbourne, fl", "Remote - US", "Remote - Australia"],
    ["rome, ga", "Remote - US", "Remote - Italy"],
    ["paris, tx", "Remote - US", "Remote - France"],
    ["vancouver, wa", "Remote - US", "Remote - Canada"],
    ["naples, fl", "Remote - US", "Remote - Italy"],
    ["london, on", "Remote - Canada", "Remote - UK"],
  ])("%s is still the other one", (entry, home, abroad) => {
    expect(match([entry], home).eligible).toBe(true);
    expect(match([entry], abroad).eligible).toBe(false);
  });

  it.each([
    ["santiago, es", "Santiago de Compostela, Spain", "Remote - Chile"],
    ["cartagena, es", "Cartagena, Spain", "Remote - Colombia"],
  ])("%s, a country's code, is no city in Latin America", (entry, job, abroad) => {
    expect(match([entry], job).eligible).toBe(true);
    expect(match([entry], abroad).eligible).toBe(false);
  });

  it.each([
    ["spaces", " "],
    ["commas", ", "],
    ["open brackets", "("],
    ["codes", " mi"],
    ["countries", ", italy"],
  ])("finds the code after a long run of %s in linear time", (_, run) => {
    const read = (size: number) => cityByOwnCode(`milano${run.repeat(size)}x, mi`);
    expect(growth(read, 4_000)).toBeLessThan(LINEAR);
  });

  it("leaves a job's own location as it is read", () => {
    expect(match(["italy"], "Milano, MI").eligible).toBe(false);
    expect(match(["milano, mi"], "Milano, MI").preferred).toBe(true);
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
