import { afterEach, describe, expect, it, vi } from "vitest";

import { placeInfo } from "../src/lib/geo/places.js";
import { locationMatch, normalizeMatchingPrefs } from "../src/lib/matching.js";
import { companiesSafeToRetire, scanCompany } from "../src/lib/scanner.js";
import { SOURCES, boardFor } from "../src/lib/sources/index.js";
import { isSafeBoardKey } from "../src/lib/sources/shared.js";
import {
  fetchSmartRecruitersDescription,
  SMARTRECRUITERS_MAX_PAGES,
  SMARTRECRUITERS_PAGE_SIZE,
  smartrecruiters,
} from "../src/lib/sources/smartrecruiters.js";
import { workable } from "../src/lib/sources/workable.js";
import type { Company } from "../src/types.js";
import { routeFetch } from "./helpers/fetch-routes.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

const srApi = "https://api.smartrecruiters.com/v1/companies/DeliveryHero/postings";
const srCompany: Company = {
  name: "Delivery Hero",
  careers_url: "https://careers.smartrecruiters.com/DeliveryHero",
};
const wkApi = "https://apply.workable.com/api/v1/widget/accounts/qdrant";
const wkCompany: Company = { name: "Qdrant", careers_url: "https://apply.workable.com/qdrant" };

function srPage(offset: number, count: number, totalFound: number) {
  return {
    offset,
    limit: 100,
    totalFound,
    content: Array.from({ length: count }, (_, i) => ({
      id: String(744000000000000 + offset + i),
      name: `Engineer ${offset + i}`,
      location: { city: "Berlin", country: "de", remote: false },
    })),
  };
}

describe("SmartRecruiters and Workable boards", () => {
  it.each([
    ["https://careers.smartrecruiters.com/BoschGroup", "smartrecruiters", "BoschGroup"],
    [
      "https://jobs.smartrecruiters.com/DeliveryHero/744000012345678-backend-engineer",
      "smartrecruiters",
      "DeliveryHero",
    ],
    ["HTTPS://JOBS.SMARTRECRUITERS.COM/Acme-Corp_1", "smartrecruiters", "Acme-Corp_1"],
    ["https://apply.workable.com/qdrant", "workable", "qdrant"],
    ["https://apply.workable.com/qdrant/j/AB12CD34EF/", "workable", "qdrant"],
    ["https://acme.workable.com/", "workable", "acme"],
    ["https://ACME.workable.com/j/AB12CD34EF", "workable", "acme"],
  ])("finds the board and key in a careers URL: %s", (url, id, slug) => {
    const board = boardFor(url);
    expect(board && { id: board.source.id, slug: board.slug }).toEqual({ id, slug });
  });

  it.each([
    "https://www.smartrecruiters.com/",
    "https://jobs.smartrecruiters.com/",
    "https://jobs.smartrecruiters.com/api/v1/companies/x/postings",
    "https://jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/744000012345678",
    "https://jobs.smartrecruiters.com/ONECLICK-UI/company/Acme",
    "https://jobs.smartrecruiters.com/-bad",
    "https://notjobs.smartrecruiters.com/Acme",
    "https://www.workable.com/pricing",
    "https://apply.workable.com/",
    "https://apply.workable.com/api/v1/widget/accounts/qdrant",
    "https://apply.workable.com/j/AB12CD34EF",
    "https://help.workable.com/hc/en-us",
    "https://resources.workable.com/",
    "https://jobs.workable.com/",
  ])("finds no board in %s", (url) => {
    expect(boardFor(url)).toBeNull();
  });

  it("adds both boards after the first three, so today's discovery order holds", () => {
    expect(SOURCES.slice(0, 5).map((s) => s.id)).toEqual([
      "ashby",
      "lever",
      "greenhouse",
      "smartrecruiters",
      "workable",
    ]);
  });

  it("builds each board's API URL", () => {
    expect(smartrecruiters.apiUrl("DeliveryHero")).toBe(srApi);
    expect(workable.apiUrl("qdrant")).toBe(wkApi);
    expect(SMARTRECRUITERS_PAGE_SIZE).toBe(100);
    expect(SMARTRECRUITERS_MAX_PAGES).toBe(10);
  });

  it.each([
    ["BoschGroup", true],
    ["Acme-Corp_1", true],
    ["7eleven", true],
    ["", false],
    ["-bad", false],
    ["_bad", false],
    ["a.b", false],
    ["a/b", false],
    ["a b", false],
    ["caf\u00e9", false],
  ])("a board key that is safe in a URL path: %j is %s", (key, safe) => {
    expect(isSafeBoardKey(key)).toBe(safe);
  });
});

describe("reading a SmartRecruiters board", () => {
  it("reads postings with the country, the remote flag and the release date", async () => {
    routeFetch({
      [`${srApi}?limit=100&offset=0`]: {
        body: {
          offset: 0,
          limit: 100,
          totalFound: 2,
          content: [
            {
              id: "744000012345678",
              name: "Backend-Entwickler (m/w/d)",
              refNumber: "REF1",
              company: { identifier: "DeliveryHero", name: "Delivery Hero" },
              releasedDate: "2026-11-03T10:12:55.123Z",
              location: {
                city: "Berlin",
                region: "Berlin",
                country: "de",
                remote: false,
                hybrid: true,
              },
            },
            {
              id: "744000087654321",
              name: "Ingeniero de Datos",
              company: { identifier: "DeliveryHero", name: "Delivery Hero" },
              releasedDate: "2026-12-01T08:00:00.000Z",
              location: { city: "", country: "es", remote: true },
            },
          ],
        },
      },
    });
    const r = await scanCompany(srCompany);
    expect(r.method).toBe("smartrecruiters");
    expect(r.error).toBe("");
    expect("complete" in r).toBe(false);
    expect(r.jobs).toEqual([
      {
        company: "Delivery Hero",
        title: "Backend-Entwickler (m/w/d)",
        url: "https://jobs.smartrecruiters.com/DeliveryHero/744000012345678",
        location: "Berlin (Hybrid)",
        source: srApi,
        postedAt: new Date("2026-11-03T10:12:55.123Z"),
      },
      {
        company: "Delivery Hero",
        title: "Ingeniero de Datos",
        url: "https://jobs.smartrecruiters.com/DeliveryHero/744000087654321",
        location: "Spain (Remote)",
        source: srApi,
        postedAt: new Date("2026-12-01T08:00:00.000Z"),
      },
    ]);
  });

  it("prefers the board's full location, and joins the city and region without repeating", async () => {
    routeFetch({
      [`${srApi}?limit=100&offset=0`]: {
        body: {
          offset: 0,
          limit: 100,
          totalFound: 3,
          content: [
            {
              id: "1",
              name: "Full",
              location: { fullLocation: "Lisbon, Portugal", city: "Porto", country: "PT" },
            },
            {
              id: "2",
              name: "Region",
              location: { city: "Kifisia", region: "Attica", country: "GR" },
            },
            { id: "3", name: "Nothing", location: "not an object" },
          ],
        },
      },
    });
    const r = await scanCompany(srCompany);
    expect(r.jobs.map((j) => j.location)).toEqual([
      "Lisbon, Portugal",
      "Kifisia, Attica, Greece",
      "",
    ]);
    expect(r.jobs.map((j) => j.postedAt)).toEqual([null, null, null]);
  });

  it("leaves out a region code that reads as another country, and empty parts", async () => {
    const at = (city: string, region: string | undefined, country: string, full: string) => ({
      id: city,
      name: "Engineer",
      location: { city, region, country, remote: false, fullLocation: full },
    });
    const content = [
      at("Amsterdam", "NH", "nl", "Amsterdam, NH, Netherlands"),
      at("Eindhoven", "NB", "nl", "Eindhoven, NB, Netherlands"),
      at("Barcelona", "CT", "es", "Barcelona, CT, Spain"),
      at("Roorkee", "UK", "in", "Roorkee, UK, India"),
      at("Geneva", "GE", "ch", "Geneva, GE, Switzerland"),
      at("Las Palmas de Gran Canaria", "CN", "es", "Las Palmas de Gran Canaria, CN, Spain"),
      // A code of the board's own country is written out, so "Tamil Nadu" still finds the job.
      at("Tiruppur", "TN", "in", "Tiruppur, TN, India"),
      at("Singapore", undefined, "sg", "Singapore, , Singapore"),
      at("Milano", "MI - Milan", "it", "Milano, MI - Milan, Italy"),
      at("Assago", "Lombardia(MI)", "it", "Assago, Lombardia(MI), Italy"),
      at("Madrid", undefined, "es", "Madrid, , Spain"),
      // A region that says where the city is stays.
      at("San Jose", "CA", "us", "San Jose, CA, United States"),
      at("Toronto", "ON", "ca", "Toronto, ON, Canada"),
      at("Columbus", "Georgia", "us", "Columbus, Georgia, United States"),
      at("Suzhou", "Jiangsu", "cn", "Suzhou, Jiangsu, China"),
    ];
    routeFetch({
      [`${srApi}?limit=100&offset=0`]: {
        body: { offset: 0, limit: 100, totalFound: content.length, content },
      },
    });
    const r = await scanCompany(srCompany);
    expect(r.jobs.map((j) => j.location)).toEqual([
      "Amsterdam, Netherlands",
      "Eindhoven, Netherlands",
      "Barcelona, Spain",
      "Roorkee, India",
      "Geneva, Switzerland",
      "Las Palmas de Gran Canaria, Spain",
      "Tiruppur, Tamil Nadu, India",
      "Singapore, Singapore",
      "Milano, Italy",
      "Assago, Italy",
      "Madrid, Spain",
      "San Jose, CA, United States",
      "Toronto, ON, Canada",
      "Columbus, Georgia, United States",
      "Suzhou, Jiangsu, China",
    ]);
    expect(r.jobs.map((j) => placeInfo(j.location).countries)).toEqual(
      content.map((c) => [c.location.country.toUpperCase()]),
    );
  });

  it("leaves such a code out of a remote job, and of one with no full location", async () => {
    const city = { city: "Tilburg", region: "NB", country: "nl" };
    const full = { ...city, remote: true, fullLocation: "Tilburg, NB, Netherlands" };
    routeFetch({
      [`${srApi}?limit=100&offset=0`]: {
        body: {
          offset: 0,
          limit: 100,
          totalFound: 2,
          content: [
            { id: "1", name: "A", location: city },
            { id: "2", name: "B", location: full },
          ],
        },
      },
    });
    const r = await scanCompany(srCompany);
    expect(r.jobs.map((j) => placeInfo(j.location).countries)).toEqual([["NL"], ["NL"]]);
    expect(r.jobs[1]?.location).toBe("Tilburg, Netherlands (Remote)");
    const canadaOnly = normalizeMatchingPrefs({
      include_titles: ["engineer"],
      preferred_locations: ["canada"],
      work_setups: ["hybrid", "on_site"],
    });
    expect(r.jobs.map((j) => locationMatch(j.location, canadaOnly).eligible)).toEqual([
      false,
      false,
    ]);
  });

  it.each([
    [{ remote: true, hybrid: true }, "Berlin (Hybrid)"],
    [{ remote: true, hybrid: false }, "Berlin (Remote)"],
    [{ remote: false, hybrid: true }, "Berlin (Hybrid)"],
    // Neither says on-site: the board leaves both off when nobody answered.
    [{ remote: false, hybrid: false }, "Berlin"],
  ])("reads SmartRecruiters' flags %j as %s", async (flags, location) => {
    const content = [{ id: "1", name: "A", location: { city: "Berlin", country: "de", ...flags } }];
    routeFetch({
      [`${srApi}?limit=100&offset=0`]: { body: { offset: 0, limit: 100, totalFound: 1, content } },
    });
    expect((await scanCompany(srCompany)).jobs.map((j) => j.location)).toEqual([location]);
  });

  it("pages through a board 100 at a time", async () => {
    const mock = routeFetch({
      [`${srApi}?limit=100&offset=0`]: { body: srPage(0, 100, 150) },
      [`${srApi}?limit=100&offset=100`]: { body: srPage(100, 50, 150) },
    });
    const r = await scanCompany(srCompany);
    expect(r.error).toBe("");
    expect(r.jobs).toHaveLength(150);
    expect("complete" in r).toBe(false);
    expect(mock.mock.calls.map((call) => call[0])).toEqual([
      `${srApi}?limit=100&offset=0`,
      `${srApi}?limit=100&offset=100`,
    ]);
  });

  it("reads one page at a time, with the scan's user agent", async () => {
    let inFlight = 0;
    let mostInFlight = 0;
    const agents: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        inFlight += 1;
        mostInFlight = Math.max(mostInFlight, inFlight);
        agents.push(new Headers(init?.headers).get("user-agent"));
        await new Promise((resolve) => setTimeout(resolve, 1));
        inFlight -= 1;
        const offset = Number(new URL(String(input)).searchParams.get("offset"));
        return new Response(JSON.stringify(srPage(offset, 100, 300)));
      }),
    );
    const r = await scanCompany(srCompany);
    expect(r.jobs).toHaveLength(300);
    expect(mostInFlight).toBe(1);
    expect(agents).toEqual(Array(3).fill("career-ops-scan/1.0"));
  });

  it("reads a board of exactly ten full pages in full", async () => {
    const routes: Record<string, { body: unknown }> = {};
    for (let page = 0; page < 10; page += 1) {
      routes[`${srApi}?limit=100&offset=${page * 100}`] = { body: srPage(page * 100, 100, 1000) };
    }
    const mock = routeFetch(routes);
    const r = await scanCompany(srCompany);
    expect(mock).toHaveBeenCalledTimes(10);
    expect(r.jobs).toHaveLength(1000);
    expect("complete" in r).toBe(false);
  });

  it("stops after 10 pages and says the read is partial", async () => {
    const routes: Record<string, { body: unknown }> = {};
    for (let page = 0; page < 12; page += 1) {
      routes[`${srApi}?limit=100&offset=${page * 100}`] = { body: srPage(page * 100, 100, 5000) };
    }
    const mock = routeFetch(routes);
    const r = await scanCompany(srCompany);
    expect(mock).toHaveBeenCalledTimes(10);
    expect(r.error).toBe("");
    expect(r.jobs).toHaveLength(1000);
    expect(new Set(r.jobs.map((j) => j.url)).size).toBe(1000);
    expect(r.complete).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual([]);
  });

  it("stops at a page with no items, and reads on while the total is unknown", async () => {
    const mock = routeFetch({
      [`${srApi}?limit=100&offset=0`]: { body: { ...srPage(0, 100, 0), totalFound: undefined } },
      [`${srApi}?limit=100&offset=100`]: { body: { ...srPage(100, 20, 0), totalFound: "many" } },
      [`${srApi}?limit=100&offset=200`]: { body: { offset: 200, limit: 100, content: [] } },
    });
    const r = await scanCompany(srCompany);
    expect(mock).toHaveBeenCalledTimes(3);
    expect(r.jobs).toHaveLength(120);
    expect("complete" in r).toBe(false);
  });

  it("an empty page before the board's own total leaves the read partial", async () => {
    const mock = routeFetch({
      [`${srApi}?limit=100&offset=0`]: { body: srPage(0, 100, 500) },
      [`${srApi}?limit=100&offset=100`]: {
        body: { offset: 100, limit: 100, totalFound: 500, content: [] },
      },
    });
    const r = await scanCompany(srCompany);
    expect(mock).toHaveBeenCalledTimes(2);
    expect(r.error).toBe("");
    expect(r.jobs).toHaveLength(100);
    expect(r.complete).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual([]);
  });

  it("an empty first page of a board that counts postings is partial too", async () => {
    routeFetch({
      [`${srApi}?limit=100&offset=0`]: {
        body: { offset: 0, limit: 100, totalFound: 40, content: [] },
      },
    });
    const r = await scanCompany(srCompany);
    expect(r.error).toBe("");
    expect(r.jobs).toEqual([]);
    expect(r.complete).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual([]);
  });

  it("an empty page at or past the board's own total is the end of a full read", async () => {
    routeFetch({
      [`${srApi}?limit=100&offset=0`]: { body: srPage(0, 100, 100) },
    });
    const full = await scanCompany(srCompany);
    expect("complete" in full).toBe(false);

    routeFetch({
      [`${srApi}?limit=100&offset=0`]: { body: srPage(0, 60, 150) },
      [`${srApi}?limit=100&offset=100`]: {
        body: { offset: 100, limit: 100, totalFound: 60, content: [] },
      },
    });
    const shrunk = await scanCompany(srCompany);
    expect(shrunk.jobs).toHaveLength(60);
    expect("complete" in shrunk).toBe(false);
  });

  it("stops at the page cap with the total unknown, and says the read is partial", async () => {
    const routes: Record<string, { body: unknown }> = {};
    for (let page = 0; page < 12; page += 1) {
      routes[`${srApi}?limit=100&offset=${page * 100}`] = {
        body: { ...srPage(page * 100, 100, 0), totalFound: "many" },
      };
    }
    const mock = routeFetch(routes);
    const r = await scanCompany(srCompany);
    expect(mock).toHaveBeenCalledTimes(10);
    expect(r.error).toBe("");
    expect(r.jobs).toHaveLength(1000);
    expect(r.complete).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual([]);
  });

  it("puts a posting's id in its link as one path segment", async () => {
    routeFetch({
      [`${srApi}?limit=100&offset=0`]: {
        body: {
          offset: 0,
          limit: 100,
          totalFound: 2,
          content: [
            { id: "744000/12 3", name: "Odd id" },
            { id: "744000012345678", name: "Plain id" },
          ],
        },
      },
    });
    const r = await scanCompany(srCompany);
    expect(r.jobs.map((j) => j.url)).toEqual([
      "https://jobs.smartrecruiters.com/DeliveryHero/744000%2F12%203",
      "https://jobs.smartrecruiters.com/DeliveryHero/744000012345678",
    ]);
  });

  it("an empty board is read in full", async () => {
    routeFetch({
      [`${srApi}?limit=100&offset=0`]: {
        body: { offset: 0, limit: 100, totalFound: 0, content: [] },
      },
    });
    const r = await scanCompany(srCompany);
    expect(r.error).toBe("");
    expect(r.jobs).toEqual([]);
    expect("complete" in r).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual(["Delivery Hero"]);
  });

  it("keeps a posting that has a link but no title, and skips one with no link or no shape", async () => {
    routeFetch({
      [`${srApi}?limit=100&offset=0`]: {
        body: {
          offset: 0,
          limit: 100,
          totalFound: 6,
          content: [
            { id: "1", name: "Good", location: { city: "Berlin" } },
            { id: "2", location: { city: "Berlin" } },
            { id: "3", name: "   ", location: { city: "Paris" } },
            { name: "No id", location: { city: "Berlin" } },
            null,
            { id: "6", name: "Also good", location: { city: "Paris" } },
          ],
        },
      },
    });
    const r = await scanCompany(srCompany);
    expect(r.error).toBe("");
    expect(r.jobs.map((j) => [j.url, j.title])).toEqual([
      ["https://jobs.smartrecruiters.com/DeliveryHero/1", "Good"],
      ["https://jobs.smartrecruiters.com/DeliveryHero/2", ""],
      ["https://jobs.smartrecruiters.com/DeliveryHero/3", ""],
      ["https://jobs.smartrecruiters.com/DeliveryHero/6", "Also good"],
    ]);
    // The posting with no id and the one that is no posting are skipped: the read is partial.
    expect(r.complete).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual([]);
  });

  it("a board whose postings all have links is read in full even when some have no title", async () => {
    routeFetch({
      [`${srApi}?limit=100&offset=0`]: {
        body: {
          offset: 0,
          limit: 100,
          totalFound: 2,
          content: [
            { id: "1", name: "Good", location: { city: "Berlin" } },
            { id: "2", location: { city: "Berlin" } },
          ],
        },
      },
    });
    const r = await scanCompany(srCompany);
    expect(r.jobs.map((j) => j.title)).toEqual(["Good", ""]);
    expect("complete" in r).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual(["Delivery Hero"]);
  });

  it("is an error when no posting can be read", async () => {
    routeFetch({
      [`${srApi}?limit=100&offset=0`]: {
        body: { offset: 0, limit: 100, totalFound: 2, content: [{ name: "No id" }, null] },
      },
    });
    const r = await scanCompany(srCompany);
    expect(r.error).toBe("2 postings unreadable");
    expect(r.jobs).toEqual([]);
  });

  it("a later page of the wrong shape is an error and keeps none of the earlier pages", async () => {
    const mock = routeFetch({
      [`${srApi}?limit=100&offset=0`]: { body: srPage(0, 100, 300) },
      [`${srApi}?limit=100&offset=100`]: { body: { message: "Rate limited" } },
    });
    const r = await scanCompany(srCompany);
    expect(r.error).toBe("unexpected SmartRecruiters response");
    expect(r.jobs).toEqual([]);
    expect(mock).toHaveBeenCalledTimes(2);
  });
});

describe("reading a Workable board", () => {
  const widget = {
    name: "Qdrant",
    description: null,
    jobs: [
      {
        title: "Senior Rust Engineer",
        shortcode: "AB12CD34EF",
        telecommuting: true,
        url: "https://apply.workable.com/j/AB12CD34EF",
        application_url: "https://apply.workable.com/j/AB12CD34EF/apply",
        published_on: "2026-11-20",
        created_at: "2026-11-18",
        country: "Germany",
        city: "Berlin",
        state: "Berlin",
        locations: [
          {
            country: "Germany",
            countryCode: "DE",
            city: "Berlin",
            region: "Berlin",
            hidden: false,
          },
          { country: "Portugal", countryCode: "PT", city: null, region: null, hidden: false },
          { country: "Cyprus", countryCode: "CY", city: "Limassol", region: null, hidden: true },
        ],
      },
      {
        title: "Account Executive",
        shortcode: "ZZ99",
        telecommuting: false,
        published_on: "2026-12-01",
        country: "Greece",
        city: "Kifisia",
        state: "Attica",
        locations: [],
      },
    ],
  };

  it("reads jobs with every location, the remote flag and the publish date", async () => {
    routeFetch({ [wkApi]: { body: widget } });
    const r = await scanCompany(wkCompany);
    expect(r.method).toBe("workable");
    expect(r.error).toBe("");
    expect("complete" in r).toBe(false);
    expect(r.jobs).toEqual([
      {
        company: "Qdrant",
        title: "Senior Rust Engineer",
        url: "https://apply.workable.com/qdrant/j/AB12CD34EF/",
        location: "Berlin (Remote); Portugal (Remote)",
        source: wkApi,
        postedAt: new Date("2026-11-20T00:00:00.000Z"),
      },
      {
        company: "Qdrant",
        title: "Account Executive",
        url: "https://apply.workable.com/qdrant/j/ZZ99/",
        location: "Kifisia, Attica, Greece",
        source: wkApi,
        postedAt: new Date("2026-12-01T00:00:00.000Z"),
      },
    ]);
  });

  it("keeps every city of a job the board lists once per city", async () => {
    const row = (city: string, country: string, countryCode: string, published_on: string) => ({
      title: "Data Analyst",
      shortcode: "FF89E2BB80",
      telecommuting: false,
      published_on,
      country,
      city,
      state: "",
      locations: [{ country, countryCode, city, region: "", hidden: false }],
    });
    routeFetch({
      [wkApi]: {
        body: {
          jobs: [
            row("Johannesburg", "South Africa", "ZA", "2026-10-13"),
            { title: "Other", shortcode: "O1", city: "Kifisia", country: "Greece" },
            row("Nairobi", "Kenya", "KE", "2026-10-13"),
            row("Nairobi", "Kenya", "KE", "2026-10-13"),
            row("London", "United Kingdom", "GB", "2026-10-01"),
          ],
        },
      },
    });
    const r = await scanCompany(wkCompany);
    expect(r.jobs.map((j) => j.title)).toEqual(["Data Analyst", "Other"]);
    expect(r.jobs[0]?.location.split("; ")).toHaveLength(3);
    for (const city of ["Johannesburg", "Nairobi", "London"]) {
      expect(r.jobs[0]?.location).toContain(city);
      const prefs = normalizeMatchingPrefs({
        include_titles: ["analyst"],
        preferred_locations: [city],
        work_setups: ["hybrid", "on_site"],
      });
      expect(locationMatch(r.jobs[0]?.location, prefs).preferred, city).toBe(true);
    }
    // The earliest date the board gives: a later one would make an old job look new.
    expect(r.jobs[0]?.postedAt).toEqual(new Date("2026-10-01T00:00:00.000Z"));
    expect("complete" in r).toBe(false);
  });

  it("says remote only for the cities a repeated job is remote in", async () => {
    const row = (city: string, telecommuting: boolean) => ({
      title: "Engineer",
      shortcode: "R1",
      telecommuting,
      locations: [{ city, countryCode: "DE" }],
    });
    routeFetch({ [wkApi]: { body: { jobs: [row("Berlin", false), row("Hamburg", true)] } } });
    const r = await scanCompany(wkCompany);
    expect(r.jobs.map((j) => j.location)).toEqual(["Berlin; Hamburg (Remote)"]);
  });

  it("reads a board on its own subdomain through the same API", async () => {
    const mock = routeFetch({
      "https://apply.workable.com/api/v1/widget/accounts/acme": {
        body: { name: "Acme", jobs: [{ title: "Engineer", shortcode: "X1" }] },
      },
    });
    const r = await scanCompany({ name: "Acme", careers_url: "https://acme.workable.com/" });
    expect(r.jobs.map((j) => j.url)).toEqual(["https://apply.workable.com/acme/j/X1/"]);
    expect(mock).toHaveBeenCalledTimes(1);
    expect(new Headers(mock.mock.calls[0]?.[1]?.headers).get("user-agent")).toBe(
      "career-ops-scan/1.0",
    );
  });

  it("reads a remote job that names no place as Remote, and a place with no country as it is", async () => {
    routeFetch({
      [wkApi]: {
        body: {
          jobs: [
            { title: "Anywhere", shortcode: "A1", telecommuting: true },
            {
              title: "Hidden only",
              shortcode: "A2",
              locations: [{ city: "Limassol", hidden: true }],
            },
            {
              title: "Country code",
              shortcode: "A3",
              locations: [{ countryCode: "ZZ", country: "Greece" }],
            },
            { title: "Empty entry", shortcode: "A4", city: "Zurich", locations: [{}, "x"] },
          ],
        },
      },
    });
    const r = await scanCompany(wkCompany);
    expect(r.jobs.map((j) => j.location)).toEqual(["Remote", "", "Greece", "Zurich"]);
  });

  it("builds job links in the careers-page form", async () => {
    routeFetch({
      [wkApi]: {
        body: {
          jobs: [
            { title: "A", shortcode: "AB12CD34EF", url: "https://apply.workable.com/j/OTHER" },
            { title: "B", url: "https://apply.workable.com/j/XY1" },
            {
              title: "C",
              application_url: "https://apply.workable.com/j/XY2/apply",
            },
            { title: "D" },
          ],
        },
      },
    });
    const r = await scanCompany(wkCompany);
    expect(r.jobs.map((j) => j.url)).toEqual([
      "https://apply.workable.com/qdrant/j/AB12CD34EF/",
      "https://apply.workable.com/j/XY1",
      "https://apply.workable.com/j/XY2/apply",
    ]);
    expect(r.complete).toBe(false);
  });

  it("keeps a job that has a link but no title, and skips one with no link or no shape", async () => {
    routeFetch({
      [wkApi]: {
        body: {
          jobs: [
            { title: "Good", shortcode: "G1" },
            { shortcode: "NT" },
            { title: "   ", shortcode: "WS" },
            { title: "No link" },
            42,
            { title: "Also good", shortcode: "G2" },
          ],
        },
      },
    });
    const r = await scanCompany(wkCompany);
    expect(r.error).toBe("");
    expect(r.jobs.map((j) => [j.url, j.title])).toEqual([
      ["https://apply.workable.com/qdrant/j/G1/", "Good"],
      ["https://apply.workable.com/qdrant/j/NT/", ""],
      ["https://apply.workable.com/qdrant/j/WS/", ""],
      ["https://apply.workable.com/qdrant/j/G2/", "Also good"],
    ]);
    // The job with no link and the one that is no job are skipped: the read is partial.
    expect(r.complete).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual([]);
  });

  it("a board whose jobs all have links is read in full even when some have no title", async () => {
    routeFetch({
      [wkApi]: { body: { jobs: [{ title: "Good", shortcode: "G1" }, { shortcode: "NT" }] } },
    });
    const r = await scanCompany(wkCompany);
    expect(r.jobs.map((j) => j.title)).toEqual(["Good", ""]);
    expect("complete" in r).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual(["Qdrant"]);
  });

  it("is an error when no job can be read, and an empty board is read in full", async () => {
    routeFetch({ [wkApi]: { body: { jobs: [{ title: "No link" }, null] } } });
    const broken = await scanCompany(wkCompany);
    expect(broken.error).toBe("2 postings unreadable");
    expect(broken.jobs).toEqual([]);

    routeFetch({ [wkApi]: { body: { name: "Qdrant", jobs: [] } } });
    const empty = await scanCompany(wkCompany);
    expect(empty.error).toBe("");
    expect(empty.jobs).toEqual([]);
    expect("complete" in empty).toBe(false);
  });
});

describe("a body of the wrong shape is an error, not an empty board", () => {
  it.each([
    ["a message", { body: { message: "Company not found" } }],
    ["an HTML page", { body: "<html>Maintenance</html>" }],
    ["a list", { body: [] }],
  ])("SmartRecruiters: %s", async (_name, route) => {
    const mock = routeFetch({ [`${srApi}?limit=100&offset=0`]: route });
    const r = await scanCompany(srCompany);
    expect(r.method).toBe("smartrecruiters");
    expect(r.error).not.toBe("");
    expect(r.jobs).toEqual([]);
    expect(mock).toHaveBeenCalledTimes(1);
    expect(companiesSafeToRetire([r], [])).toEqual([]);
  });

  it("SmartRecruiters: content that is not a list names the problem", async () => {
    routeFetch({
      [`${srApi}?limit=100&offset=0`]: { body: { totalFound: 3, content: { id: "1" } } },
    });
    const r = await scanCompany(srCompany);
    expect(r.error).toBe("unexpected SmartRecruiters response");
  });

  it.each([
    ["no jobs list", { body: { name: "Qdrant" } }],
    ["jobs that is not a list", { body: { name: "Qdrant", jobs: "none" } }],
    ["a list", { body: [] }],
    ["an HTML page", { body: "<html>Maintenance</html>" }],
    ["a 404", { status: 404, body: "Not Found" }],
  ])("Workable: %s", async (_name, route) => {
    const mock = routeFetch({ [wkApi]: route });
    const r = await scanCompany(wkCompany);
    expect(r.method).toBe("workable");
    expect(r.error).not.toBe("");
    expect(r.jobs).toEqual([]);
    expect(mock).toHaveBeenCalledTimes(1);
    expect(companiesSafeToRetire([r], [])).toEqual([]);
  });
});

describe("a job's description from its SmartRecruiters board", () => {
  const BOARD = "https://api.smartrecruiters.com/v1/companies/Acme/postings";
  const JOB = "https://jobs.smartrecruiters.com/Acme/744000169197589";
  const JOB_API = `${BOARD}/744000169197589`;
  const section = (title: string, text: string) => ({ title, text });

  it("asks for the one job; what the job is comes first, the company last", async () => {
    const mock = routeFetch({
      [JOB_API]: {
        body: {
          name: "Buyer",
          location: { fullLocation: "Shanghai, China" },
          jobAd: {
            sections: {
              companyDescription: section("Company Description", "<p>We make tools.</p>"),
              jobDescription: section("Job Description", "<ul><li>Buy chips</li></ul>"),
              qualifications: section("Qualifications", "<p>Five years of buying</p>"),
              additionalInformation: section("Additional Information", ""),
            },
          },
        },
      },
    });
    const text = (await fetchSmartRecruitersDescription(BOARD, JOB))!;
    expect(text).toMatch(/^Buyer\nShanghai, China\n\nJob Description\n/);
    const order = ["Buy chips", "Qualifications", "Five years of buying", "We make tools."];
    expect(order.map((part) => text.indexOf(part))).toEqual(
      order.map((part) => text.indexOf(part)).toSorted((a, b) => a - b),
    );
    expect(text).toContain("We make tools.");
    expect(text).not.toContain("Additional Information");
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("is null when the board gives no text", async () => {
    routeFetch({ [JOB_API]: { body: { name: "Buyer", jobAd: { sections: {} } } } });
    expect(await fetchSmartRecruitersDescription(BOARD, JOB)).toBeNull();
  });

  it.each([
    ["another board's address", "https://api.lever.co/v0/postings/acme?mode=json", JOB],
    ["another company's job", BOARD, "https://jobs.smartrecruiters.com/Other/744000169197589"],
    ["a job on another host", BOARD, "https://evil.test/Acme/744000169197589"],
    ["a link with more in it than a job's id", BOARD, `${JOB}/../../x?y=1`],
  ])("is null, and asks nothing, for %s", async (_what, source, url) => {
    const mock = routeFetch({});
    expect(await fetchSmartRecruitersDescription(source, url)).toBeNull();
    expect(mock).not.toHaveBeenCalled();
  });
});
