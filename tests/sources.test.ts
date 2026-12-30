import { afterEach, describe, expect, it, vi } from "vitest";

import { placeInfo } from "../src/lib/geo/places.js";
import { companiesSafeToRetire, scanCompany } from "../src/lib/scanner.js";
import { ashby } from "../src/lib/sources/ashby.js";
import { greenhouse } from "../src/lib/sources/greenhouse.js";
import { HttpError, fetchJson, fetchText } from "../src/lib/sources/http.js";
import { SOURCES, boardFor, readBoard, readGreenhouseApi } from "../src/lib/sources/index.js";
import { lever } from "../src/lib/sources/lever.js";
import {
  arr,
  boardLocation,
  countryCodeOf,
  joinDistinct,
  rec,
  safeDecode,
  str,
} from "../src/lib/sources/shared.js";
import type { JobSource } from "../src/lib/sources/types.js";
import type { Company, Job, ScanResult } from "../src/types.js";
import { routeFetch } from "./helpers/fetch-routes.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("job boards", () => {
  it.each([
    ["https://job-boards.greenhouse.io/acme", "greenhouse", "acme"],
    ["https://boards.greenhouse.io/acme/jobs/4012345", "greenhouse", "acme"],
    ["https://jobs.lever.co/acme/6ed76ce8", "lever", "acme"],
    ["https://jobs.ashbyhq.com/acme?utm_source=x", "ashby", "acme"],
    ["HTTPS://JOBS.ASHBYHQ.COM/acme", "ashby", "acme"],
    ["https://jobs.ashbyhq.com/caf%C3%A9", "ashby", "café"],
    ["https://jobs.ashbyhq.com/%E0%A4%A", "ashby", "%E0%A4%A"],
  ])("finds the board and key in a careers URL: %s", (url, id, slug) => {
    const board = boardFor(url);
    expect(board && { id: board.source.id, slug: board.slug }).toEqual({ id, slug });
  });

  it("finds no board in a page that is not one", () => {
    expect(boardFor("https://careers.acme.com/jobs")).toBeNull();
    expect(boardFor("")).toBeNull();
    expect(boardFor(undefined)).toBeNull();
  });
});

describe("job board API URLs", () => {
  it("builds each board's API URL", () => {
    expect(greenhouse.apiUrl("acme")).toBe("https://boards-api.greenhouse.io/v1/boards/acme/jobs");
    expect(lever.apiUrl("acme")).toBe("https://api.lever.co/v0/postings/acme?mode=json");
    expect(ashby.apiUrl("acme")).toBe("https://api.ashbyhq.com/posting-api/job-board/acme");
  });
});

describe("job board discovery order", () => {
  it("keeps today's discovery order", () => {
    expect(SOURCES.slice(0, 3).map((s) => s.id)).toEqual(["ashby", "lever", "greenhouse"]);
  });
});

describe("a board read in part", () => {
  function jobs(company: string, count: number): Job[] {
    return Array.from({ length: count }, (_, i) => ({
      company,
      title: `Engineer ${i}`,
      url: `https://example.com/${company}/${i}`,
      location: "Remote",
      source: "test",
    }));
  }
  function result(
    name: string,
    method: ScanResult["method"],
    count: number,
    complete?: boolean,
  ): ScanResult {
    return {
      company: { name },
      method,
      jobs: jobs(name, count),
      error: "",
      ...(complete === undefined ? {} : { complete }),
    };
  }

  it("a board read only in part is never proof a posting is gone", () => {
    expect(
      companiesSafeToRetire(
        [result("Acme", "greenhouse", 3, false)],
        [result("Globex", "greenhouse", 5, false)],
      ),
    ).toEqual([]);
    expect(
      companiesSafeToRetire([result("Acme", "greenhouse", 3)], [result("Globex", "greenhouse", 5)]),
    ).toEqual(["Acme", "Globex"]);
  });

  it("holds back only the company that was read in part", () => {
    expect(
      companiesSafeToRetire(
        [result("Acme", "greenhouse", 3, false), result("Initech", "lever", 2, true)],
        [],
      ),
    ).toEqual(["Initech"]);
  });
});

describe("reading a board through its adapter", () => {
  const company: Company = { name: "Acme", careers_url: "https://jobs.lever.co/acme" };

  function stubSource(read: JobSource["fetchJobs"]): JobSource {
    return {
      id: "lever",
      slugFrom: () => "acme",
      apiUrl: (slug) => `https://api.example.test/${slug}`,
      fetchJobs: read,
    };
  }
  const one: Job = {
    company: "Acme",
    title: "Engineer",
    url: "https://example.com/1",
    location: "Remote",
    source: "test",
  };

  it("reports an adapter failure as the board's error and status, with no jobs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("down", { status: 503, statusText: "Service Unavailable" })),
    );
    const r = await scanCompany(company);
    expect(r).toEqual({
      company,
      method: "lever",
      jobs: [],
      error: "503 Service Unavailable: down",
      status: 503,
    });
  });

  it("never throws: whatever an adapter throws becomes the error", async () => {
    const r = await readBoard(
      company,
      stubSource(async () => {
        throw new Error("boom");
      }),
      "acme",
    );
    expect(r).toEqual({ company, method: "lever", jobs: [], error: "boom" });
    const odd = await readBoard(
      company,
      stubSource(async () => {
        throw "not an Error";
      }),
      "acme",
    );
    expect(odd.error).toBe("not an Error");
    expect(odd.jobs).toEqual([]);
  });

  it("marks a partial read, and says nothing for a full one", async () => {
    const partial = await readBoard(
      company,
      stubSource(async () => ({ jobs: [one], complete: false })),
      "acme",
    );
    expect(partial).toEqual({ company, method: "lever", jobs: [one], error: "", complete: false });

    const full = await readBoard(
      company,
      stubSource(async () => ({ jobs: [one], complete: true })),
      "acme",
    );
    expect(full).toEqual({ company, method: "lever", jobs: [one], error: "" });
    expect("complete" in full).toBe(false);
  });

  it("gives the adapter its key and the company", async () => {
    const read = vi.fn(async () => ({ jobs: [], complete: true }));
    await readBoard(company, stubSource(read), "the-key");
    expect(read).toHaveBeenCalledWith("the-key", company);
  });

  it("an explicit API URL wins over the careers URL", async () => {
    const api = "https://boards-api.greenhouse.io/v1/boards/acme/jobs";
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ jobs: [] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const r = await scanCompany({
      name: "Acme",
      api,
      careers_url: "https://jobs.ashbyhq.com/acme",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(api);
    expect(r.method).toBe("greenhouse");
    expect(r.error).toBe("");
  });

  it("reads an explicit Greenhouse API URL, stamping it as each job's source", async () => {
    const api = "https://boards-api.greenhouse.io/v1/boards/acme/jobs";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              jobs: [
                {
                  title: "Engineer",
                  absolute_url: "https://acme.test/jobs/1",
                  location: { name: " Remote " },
                },
              ],
            }),
            { status: 200 },
          ),
      ),
    );
    const r = await readGreenhouseApi({ name: "Acme", api }, api);
    expect(r.method).toBe("greenhouse");
    expect(r.jobs).toEqual([
      {
        company: "Acme",
        title: "Engineer",
        url: "https://acme.test/jobs/1",
        location: "Remote",
        source: api,
        postedAt: null,
      },
    ]);
  });

  it("falls back to the careers URL and job id for an Ashby job with no link", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ jobs: [{ id: "abc", title: "Designer", location: "" }] }), {
            status: 200,
          }),
      ),
    );
    const r = await scanCompany({ name: "Acme", careers_url: "https://jobs.ashbyhq.com/acme" });
    expect(r.jobs[0]).toMatchObject({
      url: "https://jobs.ashbyhq.com/acme/abc",
      location: "",
      source: "https://api.ashbyhq.com/posting-api/job-board/acme",
    });
  });

  it("is unsupported when the company has neither an API URL nor a known board", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const r = await scanCompany({ name: "Acme", careers_url: "https://careers.acme.com" });
    expect(r).toEqual({
      company: { name: "Acme", careers_url: "https://careers.acme.com" },
      method: "unsupported",
      jobs: [],
      error: "",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("HTTP helpers", () => {
  it("sends the user agent on a GET and parses the JSON", async () => {
    const fetchMock = vi.fn(async () => new Response('{"a":1}', { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchJson("https://x.test/a")).resolves.toEqual({ a: 1 });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://x.test/a");
    expect(init.method).toBeUndefined();
    expect(init.body).toBeUndefined();
    expect(init.headers).toEqual({ "user-agent": "career-ops-scan/1.0" });
  });

  it("POSTs a JSON body with JSON headers and the user agent", async () => {
    const fetchMock = vi.fn(async () => new Response("[]", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await fetchJson("https://x.test/search", { method: "POST", json: { limit: 20 } });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe("POST");
    expect(init.body).toBe('{"limit":20}');
    expect(init.headers).toEqual({
      "user-agent": "career-ops-scan/1.0",
      "content-type": "application/json",
      accept: "application/json",
    });
  });

  it("throws an HttpError carrying the status and the first 80 characters of the body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () => new Response("x".repeat(200), { status: 429, statusText: "Too Many Requests" }),
      ),
    );
    const err = await fetchJson("https://x.test/a").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toBeInstanceOf(Error);
    expect((err as HttpError).status).toBe(429);
    expect((err as HttpError).message).toBe(`429 Too Many Requests: ${"x".repeat(80)}`);
  });

  it("reads text, and throws the same HttpError on a bad status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<xml/>", { status: 200 })),
    );
    await expect(fetchText("https://x.test/feed")).resolves.toBe("<xml/>");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("nope", { status: 404, statusText: "Not Found" })),
    );
    await expect(fetchText("https://x.test/feed")).rejects.toMatchObject({
      status: 404,
      message: "404 Not Found: nope",
    });
  });
});

describe("shared readers", () => {
  it("str collapses whitespace, keeps finite numbers, and drops anything else", () => {
    expect(str("  Senior \n  Engineer\t")).toBe("Senior Engineer");
    expect(str(42)).toBe("42");
    expect(str(0)).toBe("0");
    for (const v of [NaN, Infinity, null, undefined, {}, [], true]) expect(str(v)).toBe("");
  });

  it("rec gives the object, or an empty one", () => {
    const o = { a: 1 };
    expect(rec(o)).toBe(o);
    for (const v of ["x", 3, null, undefined, [1]]) expect(rec(v)).toEqual({});
  });

  it("arr gives the array, or an empty one", () => {
    const a = [1, 2];
    expect(arr(a)).toBe(a);
    for (const v of ["x", 3, null, undefined, {}]) expect(arr(v)).toEqual([]);
  });

  it("safeDecode decodes, and returns malformed input unchanged", () => {
    expect(safeDecode("caf%C3%A9")).toBe("café");
    expect(safeDecode("%E0%A4%A")).toBe("%E0%A4%A");
  });
});

describe("EU job boards", () => {
  it.each([
    ["https://job-boards.eu.greenhouse.io/bitpanda", "greenhouse", "eu:bitpanda"],
    ["https://boards.eu.greenhouse.io/acme/jobs/9", "greenhouse", "eu:acme"],
    ["https://jobs.eu.lever.co/acme/a1", "lever", "eu:acme"],
  ])("finds the board and key in a careers URL: %s", (url, id, slug) => {
    const board = boardFor(url);
    expect(board && { id: board.source.id, slug: board.slug }).toEqual({ id, slug });
  });

  it("builds an EU Lever board's API URL on its own host, and an EU Greenhouse board's on the US host", () => {
    // Greenhouse has no EU API host (boards-api.eu.greenhouse.io has no DNS record); the US host serves
    // EU boards, and the "eu:" in the key only keeps the two boards apart.
    expect(greenhouse.apiUrl("eu:x")).toBe("https://boards-api.greenhouse.io/v1/boards/x/jobs");
    expect(greenhouse.apiUrl("x")).toBe("https://boards-api.greenhouse.io/v1/boards/x/jobs");
    expect(lever.apiUrl("eu:x")).toBe("https://api.eu.lever.co/v0/postings/x?mode=json");
  });

  const US_API = "https://boards-api.greenhouse.io/v1/boards/acme/jobs";
  const euCompany: Company = {
    name: "Acme",
    careers_url: "https://job-boards.eu.greenhouse.io/acme",
  };
  const greenhouseJob = {
    absolute_url: "https://stripe.com/jobs/search?gh_jid=8332467",
    id: 8332467,
    location: { name: "San Francisco, CA" },
    title: "Account Executive, AI Sales",
    first_published: "2026-11-06T10:32:55-05:00",
  };

  it("reads an EU Greenhouse board through the US API host, in one request", async () => {
    const fetched = routeFetch({ [US_API]: { body: { jobs: [greenhouseJob] } } });
    const eu = await scanCompany(euCompany);
    expect(eu.method).toBe("greenhouse");
    expect(eu.error).toBe("");
    expect(eu.jobs.map((j) => j.title)).toEqual(["Account Executive, AI Sales"]);
    expect(eu.jobs.map((j) => j.source)).toEqual([US_API]);
    expect(fetched.mock.calls.map((call) => call[0])).toEqual([US_API]);
  });

  it("never builds a request for an EU API host, and reports the one error it gets", async () => {
    const missing = routeFetch({});
    const r = await scanCompany(euCompany);
    expect(r.jobs).toEqual([]);
    expect(r.error).toMatch(/^404/);
    expect(missing.mock.calls.map((call) => call[0])).toEqual([US_API]);

    const down = routeFetch({ [US_API]: { status: 503, body: "down" } });
    const failed = await scanCompany(euCompany);
    expect(failed.error).toMatch(/^503/);
    expect(down.mock.calls.map((call) => call[0])).toEqual([US_API]);
  });

  it("reads an EU Lever board", async () => {
    const api = "https://api.eu.lever.co/v0/postings/acme?mode=json";
    routeFetch({
      [api]: {
        body: [
          {
            text: "Backend Engineer",
            categories: { location: "Berlin" },
            country: "DE",
            workplaceType: "hybrid",
            hostedUrl: "https://jobs.eu.lever.co/acme/a1",
          },
        ],
      },
    });
    const r = await scanCompany({ name: "Acme", careers_url: "https://jobs.eu.lever.co/acme" });
    expect(r.method).toBe("lever");
    expect(r.error).toBe("");
    expect(r.jobs).toMatchObject([
      { title: "Backend Engineer", location: "Berlin (Hybrid)", source: api },
    ]);
  });
});

describe("a board's country", () => {
  it.each([
    ["de", "DE"],
    ["GB", "GB"],
    ["USA", "US"],
    ["Deutschland", "DE"],
    ["Greece", "GR"],
    ["ZZ", null],
    ["XK", null],
    [49, null],
    [null, null],
    ["Remote", null],
  ])("knows a board's country however it is written: %s", (value, code) => {
    expect(countryCodeOf(value)).toBe(code);
  });
});

describe("joinDistinct", () => {
  it("joins the distinct non-empty values, in order, by folded text", () => {
    expect(joinDistinct(["Berlin", " berlin ", "", null, "Paris", 7, {}])).toBe("Berlin, Paris, 7");
    expect(joinDistinct(["Zürich", "zurich"])).toBe("Zürich");
    expect(joinDistinct([])).toBe("");
  });

  it("joins with another separator when asked", () => {
    expect(joinDistinct(["a", "b"], "; ")).toBe("a; b");
  });
});

describe("a board's location with its country and remote flag", () => {
  it.each([
    [[{ text: "Berlin", country: "DE" }], null, "Berlin"],
    [[{ text: "Bangalore", country: "in" }], null, "Bangalore"],
    [[{ text: "Houston, TX", country: "USA" }], null, "Houston, TX"],
    [[{ text: "Kifisia", country: "Greece" }], null, "Kifisia, Greece"],
    [[{ text: "", country: "de" }], "remote", "Germany (Remote)"],
    [[{ text: "Remote", country: "US" }], "remote", "Remote, United States"],
    [[{ text: "Remoto", country: "MX" }], "remote", "Remoto, Mexico"],
    [[{ text: "São Paulo", country: "BR" }], "remote", "São Paulo (Remote)"],
    [
      [
        { text: "Lisbon", country: "PT" },
        { text: "Berlin", country: "DE" },
      ],
      null,
      "Lisbon; Berlin",
    ],
    [
      [
        { text: "Berlin", country: "DE" },
        { text: "", country: "PT" },
      ],
      "remote",
      "Berlin (Remote); Portugal (Remote)",
    ],
    [[{ text: "Berlin" }, { text: " berlin " }], null, "Berlin"],
    [[{ text: "Springfield", country: "ZZ" }], null, "Springfield"],
    [[], null, ""],
    [[], "remote", "Remote"],
  ])("adds the board's country and remote flag only when missing: %j %s", (places, setup, out) => {
    expect(boardLocation(places, setup)).toBe(out);
  });

  it("marks each place of a remote job on its own, and never one that says remote", () => {
    expect(
      boardLocation(
        [
          { text: "Remote", country: "US" },
          { text: "Berlin", country: "DE" },
        ],
        "remote",
      ),
    ).toBe("Remote, United States; Berlin (Remote)");
  });
});

describe("a board's work setup", () => {
  it.each([
    [[{ text: "Berlin" }], "hybrid", "Berlin (Hybrid)"],
    [[{ text: "Berlin" }, { text: "Munich" }], "on_site", "Berlin (On-site); Munich (On-site)"],
    [[{ text: "Berlin (Hybrid)" }], "on_site", "Berlin (Hybrid)"],
    [[{ text: "Remote - Germany" }], "hybrid", "Remote - Germany"],
    [[{ text: "Berlin" }], "remote", "Berlin (Remote)"],
    [[{ text: "Berlin" }], null, "Berlin"],
    [[], "hybrid", ""],
    [[], "remote", "Remote"],
  ] as const)("boardLocation(%j, %s) is %j", (places, setup, text) => {
    expect(boardLocation(places, setup)).toBe(text);
  });
});

describe("a board's country is never added against the text", () => {
  it.each([
    ["Remote - Worldwide", "US", "remote", "Remote - Worldwide"],
    ["Anywhere", "US", "remote", "Anywhere"],
    ["Global", "US", "remote", "Global (Remote)"],
    ["Global", "US", null, "Global"],
    ["Remote - Europe", "US", "remote", "Remote - Europe"],
    ["Remote - Europe", "DE", "remote", "Remote - Europe"],
    ["Remote - EMEA", "GB", "remote", "Remote - EMEA"],
    ["Toronto, Canada", "US", null, "Toronto, Canada"],
    ["Remote (Canada)", "US", "remote", "Remote (Canada)"],
    ["Remote - SEA", "SG", "remote", "Remote - SEA"],
    ["Remote - EU", "DE", "remote", "Remote - EU"],
    ["Georgia", "GE", null, "Georgia"],
    ["Georgia", "US", null, "Georgia, United States"],
    ["Sea Point", "ZA", null, "Sea Point, South Africa"],
    ["Remote", "US", "remote", "Remote, United States"],
    ["Kifisia", "GR", null, "Kifisia, Greece"],
    ["Berlin", "DE", null, "Berlin"],
    ["", "DE", "remote", "Germany (Remote)"],
  ])("%j with %s (%s) is %j", (text, country, setup, out) => {
    expect(boardLocation([{ text, country }], setup)).toBe(out);
  });
});

describe("a city alone does not block the board's country", () => {
  it.each([
    ["Birmingham", "US", "Birmingham, United States", "US"],
    ["London", "CA", "London, Canada", "CA"],
    ["East London", "ZA", "East London, South Africa", "ZA"],
    ["Valencia", "VE", "Valencia, Venezuela", "VE"],
    ["Toronto", "US", "Toronto, United States", "US"],
  ])("%j with %s is %j, and reads as %s", (text, country, out, read) => {
    const location = boardLocation([{ text, country }], null);
    expect(location).toBe(out);
    expect(placeInfo(location).countries).toEqual([read]);
  });

  it("still leaves the text alone when it names another country outright", () => {
    expect(boardLocation([{ text: "Toronto, Canada", country: "US" }], null)).toBe(
      "Toronto, Canada",
    );
    expect(boardLocation([{ text: "London (Canada)", country: "US" }], null)).toBe(
      "London (Canada)",
    );
    expect(boardLocation([{ text: "Paris / Canada", country: "US" }], null)).toBe("Paris / Canada");
    expect(boardLocation([{ text: "Dallas, TX", country: "CA" }], null)).toBe("Dallas, TX");
  });

  it("counts a country the text names in any segment", () => {
    expect(boardLocation([{ text: "London, Canada; Berlin", country: "US" }], null)).toBe(
      "London, Canada; Berlin",
    );
    expect(boardLocation([{ text: "Austin, TX", country: "US" }], null)).toBe("Austin, TX");
  });
});

describe("a board location that names several places", () => {
  it.each([
    ["Berlin; Paris", "DE", "remote", "Berlin (Remote); Paris (Remote)"],
    ["Berlin | Paris", "DE", "remote", "Berlin (Remote); Paris (Remote)"],
    ["Berlin\nParis", "DE", "remote", "Berlin (Remote); Paris (Remote)"],
    ["Berlin\r\nParis", "DE", null, "Berlin; Paris"],
    ["Berlin;", "DE", "remote", "Berlin (Remote)"],
    ["; ;", "DE", "remote", "Germany (Remote)"],
    ["Berlin; berlin", "DE", null, "Berlin"],
    ["Remote (US; Canada)", "US", "remote", "Remote (US; Canada)"],
    ["Remote (US; Canada); Berlin", "US", "remote", "Remote (US; Canada); Berlin (Remote)"],
  ])("splits %j with %s (%s) into %j", (text, country, setup, out) => {
    expect(boardLocation([{ text, country }], setup)).toBe(out);
  });
});

describe("field mapping of the three boards", () => {
  const lever1 = "https://jobs.lever.co/acme/a1";
  const leverCompany: Company = { name: "Acme", careers_url: "https://jobs.lever.co/acme" };
  const leverApi = "https://api.lever.co/v0/postings/acme?mode=json";

  it("adds Lever's country and work setup", async () => {
    routeFetch({
      [leverApi]: {
        body: [
          {
            text: "Senior Backend Engineer",
            categories: { location: "Remote" },
            country: "DE",
            workplaceType: "remote",
            hostedUrl: lever1,
          },
          {
            text: "Account Executive",
            categories: { location: "Toronto" },
            country: "CA",
            workplaceType: "on-site",
            hostedUrl: "https://jobs.lever.co/acme/a2",
          },
          {
            text: "Office Manager",
            categories: { location: "Kifisia" },
            country: null,
            workplaceType: "unspecified",
            hostedUrl: "https://jobs.lever.co/acme/a3",
          },
        ],
      },
    });
    const r = await scanCompany(leverCompany);
    expect(r.jobs.map((j) => j.location)).toEqual([
      "Remote, Germany",
      "Toronto (On-site)",
      "Kifisia",
    ]);
    expect(r.complete).toBeUndefined();
  });

  it.each([
    ["remote", "Berlin (Remote)"],
    ["hybrid", "Berlin (Hybrid)"],
    ["onsite", "Berlin (On-site)"],
    ["on-site", "Berlin (On-site)"],
    ["unspecified", "Berlin"],
    [undefined, "Berlin"],
  ])("reads Lever's workplaceType %s as %s", async (workplaceType, location) => {
    const job = {
      text: "Cook",
      categories: { location: "Berlin" },
      workplaceType,
      hostedUrl: lever1,
    };
    routeFetch({ [leverApi]: { body: [job] } });
    expect((await scanCompany(leverCompany)).jobs.map((j) => j.location)).toEqual([location]);
  });

  it("maps a Lever posting: text, hostedUrl or applyUrl, categories.location", async () => {
    routeFetch({
      [leverApi]: {
        body: [
          {
            text: "Engineer",
            categories: { location: "  Austin, TX " },
            hostedUrl: lever1,
            applyUrl: `${lever1}/apply`,
          },
          { text: "Designer", categories: {}, applyUrl: "https://jobs.lever.co/acme/a2/apply" },
        ],
      },
    });
    const r = await scanCompany(leverCompany);
    expect(r.jobs).toEqual([
      {
        company: "Acme",
        title: "Engineer",
        url: lever1,
        location: "Austin, TX",
        source: leverApi,
        postedAt: null,
      },
      {
        company: "Acme",
        title: "Designer",
        url: "https://jobs.lever.co/acme/a2/apply",
        location: "",
        source: leverApi,
        postedAt: null,
      },
    ]);
  });

  const ashbyCompany: Company = { name: "Acme", careers_url: "https://jobs.ashbyhq.com/acme" };
  const ashbyApi = "https://api.ashbyhq.com/posting-api/job-board/acme";

  it("adds Ashby's address country and work setup, and never calls a hybrid job remote", async () => {
    routeFetch({
      [ashbyApi]: {
        body: {
          jobs: [
            {
              id: "1",
              title: "Platform Engineer",
              location: "Remote",
              workplaceType: "Remote",
              isRemote: true,
              address: { postalAddress: { addressCountry: "USA" } },
              jobUrl: "https://jobs.ashbyhq.com/acme/1",
            },
            {
              id: "2",
              title: "Data Engineer",
              location: "Berlin",
              workplaceType: "Hybrid",
              isRemote: true,
              address: { postalAddress: { addressCountry: "Germany" } },
              jobUrl: "https://jobs.ashbyhq.com/acme/2",
            },
            {
              id: "3",
              title: "Site Engineer",
              location: "Kifisia",
              workplaceType: "OnSite",
              isRemote: false,
              address: { postalAddress: { addressCountry: "Greece" } },
              jobUrl: "https://jobs.ashbyhq.com/acme/3",
            },
          ],
        },
      },
    });
    const r = await scanCompany(ashbyCompany);
    expect(r.jobs.map((j) => j.location)).toEqual([
      "Remote, United States",
      "Berlin (Hybrid)",
      "Kifisia, Greece (On-site)",
    ]);
  });

  it.each([
    ["Remote", "Berlin (Remote)"],
    ["Hybrid", "Berlin (Hybrid)"],
    ["OnSite", "Berlin (On-site)"],
    [null, "Berlin"],
  ])("reads Ashby's workplaceType %s as %s", async (workplaceType, location) => {
    const job = { id: "1", title: "Cook", location: "Berlin", workplaceType };
    routeFetch({ [ashbyApi]: { body: { jobs: [job] } } });
    expect((await scanCompany(ashbyCompany)).jobs.map((j) => j.location)).toEqual([location]);
  });

  it("maps an Ashby job: jobUrl or applyUrl or the careers URL and id, location or locationName", async () => {
    routeFetch({
      [ashbyApi]: {
        body: {
          jobs: [
            {
              id: "1",
              title: "One",
              location: "Paris",
              locationName: "Ignored",
              jobUrl: "https://jobs.ashbyhq.com/acme/1",
              applyUrl: "https://jobs.ashbyhq.com/acme/1/application",
            },
            {
              id: "2",
              title: "Two",
              location: "",
              locationName: "  Lyon ",
              applyUrl: "https://jobs.ashbyhq.com/acme/2/application",
            },
            { id: "3", title: "Three" },
          ],
        },
      },
    });
    const r = await scanCompany(ashbyCompany);
    expect(r.jobs.map((j) => [j.title, j.url, j.location, j.source])).toEqual([
      ["One", "https://jobs.ashbyhq.com/acme/1", "Paris", ashbyApi],
      ["Two", "https://jobs.ashbyhq.com/acme/2/application", "Lyon", ashbyApi],
      ["Three", "https://jobs.ashbyhq.com/acme/3", "", ashbyApi],
    ]);
  });

  it("maps a Greenhouse job: absolute_url or url, location.name", async () => {
    const api = "https://boards-api.greenhouse.io/v1/boards/acme/jobs";
    routeFetch({
      [api]: {
        body: {
          jobs: [
            { title: "One", absolute_url: "https://acme.test/1", url: "https://x.test/1" },
            { title: "Two", url: "https://acme.test/2", location: { name: " Remote " } },
          ],
        },
      },
    });
    const r = await scanCompany({ name: "Acme", careers_url: "https://boards.greenhouse.io/acme" });
    expect(r.jobs.map((j) => [j.title, j.url, j.location])).toEqual([
      ["One", "https://acme.test/1", ""],
      ["Two", "https://acme.test/2", "Remote"],
    ]);
  });
});

describe("one bad posting does not hide a company", () => {
  const leverApi = "https://api.lever.co/v0/postings/acme?mode=json";
  const greenhouseApi = "https://boards-api.greenhouse.io/v1/boards/acme/jobs";
  const ashbyApi = "https://api.ashbyhq.com/posting-api/job-board/acme";
  const leverCompany: Company = { name: "Acme", careers_url: "https://jobs.lever.co/acme" };
  const greenhouseCompany: Company = {
    name: "Acme",
    careers_url: "https://boards.greenhouse.io/acme",
  };
  const ashbyCompany: Company = { name: "Acme", careers_url: "https://jobs.ashbyhq.com/acme" };

  it("keeps a Lever posting whose location is not text, with an empty location", async () => {
    routeFetch({
      [leverApi]: {
        body: [
          {
            text: "One",
            categories: { location: "Berlin" },
            hostedUrl: "https://jobs.lever.co/a/1",
          },
          {
            text: "Odd",
            categories: { location: ["Berlin", "Paris"] },
            hostedUrl: "https://jobs.lever.co/a/2",
          },
          {
            text: "Odd remote",
            categories: { location: ["Berlin"] },
            country: "DE",
            workplaceType: "remote",
            hostedUrl: "https://jobs.lever.co/a/3",
          },
        ],
      },
    });
    const r = await scanCompany(leverCompany);
    expect(r.jobs.map((j) => [j.title, j.location])).toEqual([
      ["One", "Berlin"],
      ["Odd", ""],
      ["Odd remote", "Germany (Remote)"],
    ]);
    expect(r.error).toBe("");
    expect(r.complete).toBeUndefined();
  });

  it("skips a Lever entry that is no usable posting, keeps the rest, and says the read is partial", async () => {
    routeFetch({
      [leverApi]: {
        body: [
          {
            text: "One",
            categories: { location: "Berlin" },
            hostedUrl: "https://jobs.lever.co/a/1",
          },
          null,
          7,
          { text: "No link", categories: { location: "Berlin" } },
          {
            text: "Two",
            categories: { location: "Paris" },
            hostedUrl: "https://jobs.lever.co/a/2",
          },
        ],
      },
    });
    const r = await scanCompany(leverCompany);
    expect(r.jobs.map((j) => j.title)).toEqual(["One", "Two"]);
    expect(r.error).toBe("");
    expect(r.complete).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual([]);
  });

  it("keeps a Lever posting that has a link but no title", async () => {
    routeFetch({
      [leverApi]: {
        body: [{ categories: { location: "Berlin" }, hostedUrl: "https://jobs.lever.co/a/9" }],
      },
    });
    const r = await scanCompany(leverCompany);
    expect(r.jobs).toHaveLength(1);
    expect(r.jobs[0]?.url).toBe("https://jobs.lever.co/a/9");
    expect(r.jobs[0]?.title).toBeUndefined();
    expect(r.complete).toBeUndefined();
  });

  it("keeps a Greenhouse job whose location is not text, and skips what is no usable job", async () => {
    routeFetch({
      [greenhouseApi]: {
        body: {
          jobs: [
            { title: "One", absolute_url: "https://acme.test/1", location: { name: "Berlin" } },
            { title: "Odd", absolute_url: "https://acme.test/2", location: { name: ["Berlin"] } },
            null,
            { title: "No link", location: { name: "Berlin" } },
            { title: "Two", absolute_url: "https://acme.test/3", location: { name: "Paris" } },
            { absolute_url: "https://acme.test/4" },
          ],
        },
      },
    });
    const r = await scanCompany(greenhouseCompany);
    expect(r.jobs.map((j) => [j.title, j.location])).toEqual([
      ["One", "Berlin"],
      ["Odd", ""],
      ["Two", "Paris"],
      [undefined, ""],
    ]);
    expect(r.error).toBe("");
    expect(r.complete).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual([]);
  });

  it("keeps an Ashby job whose location is not text, and skips what is no usable job", async () => {
    routeFetch({
      [ashbyApi]: {
        body: {
          jobs: [
            { id: "1", title: "One", location: "Berlin", jobUrl: "https://jobs.ashbyhq.com/a/1" },
            { id: "2", title: "Odd", location: ["Berlin"], jobUrl: "https://jobs.ashbyhq.com/a/2" },
            {
              id: "3",
              title: "Odd with name",
              location: ["Berlin"],
              locationName: "Paris",
              jobUrl: "https://jobs.ashbyhq.com/a/3",
            },
            null,
            { title: "No link, no id", location: "Berlin" },
            { id: "4", title: "Two", location: "Paris" },
            { id: "5", location: "Rome", jobUrl: "https://jobs.ashbyhq.com/a/5" },
          ],
        },
      },
    });
    const r = await scanCompany(ashbyCompany);
    expect(r.jobs.map((j) => [j.title, j.location, j.url])).toEqual([
      ["One", "Berlin", "https://jobs.ashbyhq.com/a/1"],
      ["Odd", "", "https://jobs.ashbyhq.com/a/2"],
      ["Odd with name", "Paris", "https://jobs.ashbyhq.com/a/3"],
      ["Two", "Paris", "https://jobs.ashbyhq.com/acme/4"],
      [undefined, "Rome", "https://jobs.ashbyhq.com/a/5"],
    ]);
    expect(r.error).toBe("");
    expect(r.complete).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual([]);
  });

  it.each([
    ["Lever", leverCompany, leverApi, [null, { text: "No link" }]],
    ["Greenhouse", greenhouseCompany, greenhouseApi, { jobs: [null, { title: "No link" }] }],
    ["Ashby", ashbyCompany, ashbyApi, { jobs: [null, { title: "No link" }] }],
  ])(
    "a %s board whose postings all fail is an error, so the browser fallback runs",
    async (_name, company, api, body) => {
      routeFetch({ [api]: { body } });
      const r = await scanCompany(company);
      expect(r.jobs).toEqual([]);
      expect(r.error).toBe("2 postings unreadable");
      expect(companiesSafeToRetire([r], [])).toEqual([]);
    },
  );

  it.each([
    ["Lever", leverCompany, leverApi, [null]],
    ["Greenhouse", greenhouseCompany, greenhouseApi, { jobs: [null] }],
    ["Ashby", ashbyCompany, ashbyApi, { jobs: [null] }],
  ])("says so in the singular for one posting: %s", async (_name, company, api, body) => {
    routeFetch({ [api]: { body } });
    expect((await scanCompany(company)).error).toBe("1 posting unreadable");
  });

  it.each([
    ["Lever", leverCompany, leverApi, []],
    ["Greenhouse", greenhouseCompany, greenhouseApi, { jobs: [] }],
    ["Ashby", ashbyCompany, ashbyApi, { jobs: [] }],
  ])("an empty %s board is still a full read", async (_name, company, api, body) => {
    routeFetch({ [api]: { body } });
    const r = await scanCompany(company);
    expect(r.jobs).toEqual([]);
    expect(r.error).toBe("");
    expect(r.complete).toBeUndefined();
    expect(companiesSafeToRetire([r], [])).toEqual([company.name]);
  });

  it("an error is never empty: a throw with no message is still an error", async () => {
    const company: Company = { name: "Acme", careers_url: "https://jobs.lever.co/acme" };
    const source: JobSource = {
      id: "lever",
      slugFrom: () => "acme",
      apiUrl: (slug) => `https://api.example.test/${slug}`,
      fetchJobs: async () => {
        throw new Error();
      },
    };
    const r = await readBoard(company, source, "acme");
    expect(r.jobs).toEqual([]);
    expect(r.error).toBe("board read failed");
    expect(companiesSafeToRetire([r], [])).toEqual([]);

    const blank = await readBoard(
      company,
      { ...source, fetchJobs: () => Promise.reject("") },
      "acme",
    );
    expect(blank.error).toBe("board read failed");
  });
});
