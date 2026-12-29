import { afterEach, describe, expect, it, vi, type Mock } from "vitest";

import { companiesSafeToRetire, scanCompany } from "../src/lib/scanner.js";
import { SOURCES, boardFor } from "../src/lib/sources/index.js";
import {
  WORKDAY_MAX_PAGES,
  WORKDAY_PAGE_SIZE,
  fetchWorkdayDescription,
  workday,
  workdayLocation,
  workdayPostedOn,
} from "../src/lib/sources/workday.js";
import type { Company } from "../src/types.js";
import { routeFetch } from "./helpers/fetch-routes.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const API = "https://acme.wd3.myworkdayjobs.com/wday/cxs/acme/AcmeCareers/jobs";
const SITE = "https://acme.wd3.myworkdayjobs.com/AcmeCareers";
const company: Company = {
  name: "Acme",
  careers_url: "https://acme.wd3.myworkdayjobs.com/en-US/AcmeCareers",
};

/** One posting as Workday lists it; `over` replaces any of its fields. */
function posting(n: number, over: Record<string, unknown> = {}) {
  return {
    title: `Engineer ${n}`,
    externalPath: `/job/Berlin/Engineer-${n}_JR${n}`,
    locationsText: "Berlin, Germany",
    postedOn: "Posted Today",
    bulletFields: [`JR${n}`],
    ...over,
  };
}

/** One page of `count` postings starting at `offset`, saying `total` for the board. */
function page(offset: number, count: number, total: number) {
  return {
    total,
    jobPostings: Array.from({ length: count }, (_, i) => posting(offset + i)),
    facets: [],
  };
}

/** Routes the API URL to `answer(offset)`, the offset being the one in the request's body. */
function serve(answer: (offset: number) => unknown): Mock {
  return routeFetch({
    [API]: {
      body: (init) => answer((JSON.parse(String(init?.body)) as { offset: number }).offset),
    },
  });
}

/** The offsets the calls asked for, in order. */
function offsetsOf(mock: Mock): number[] {
  return mock.mock.calls.map(
    (call) => (JSON.parse(String((call[1] as RequestInit).body)) as { offset: number }).offset,
  );
}

describe("Workday boards", () => {
  it.each([
    ["https://acme.wd3.myworkdayjobs.com/en-US/AcmeCareers", "acme.wd3/AcmeCareers"],
    [
      "https://acme.wd3.myworkdayjobs.com/AcmeCareers/job/Berlin/Engineer_JR1",
      "acme.wd3/AcmeCareers",
    ],
    [
      "https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite",
      "nvidia.wd5/NVIDIAExternalCareerSite",
    ],
    ["https://ACME.WD3.MyWorkdayJobs.com/AcmeCareers", "acme.wd3/AcmeCareers"],
    ["http://acme.wd3.myworkdayjobs.com/AcmeCareers", "acme.wd3/AcmeCareers"],
    ["acme.wd3.myworkdayjobs.com/AcmeCareers", "acme.wd3/AcmeCareers"],
    ["https://acme.wd3.myworkdayjobs.com/fr-FR/AcmeCareers/login?next=x", "acme.wd3/AcmeCareers"],
    ["https://acme.wd1.myworkdayjobs.com/zh-Hans/Ext/job/x", "acme.wd1/Ext"],
    ["https://acme.wd3.myworkdayjobs.com/AcmeCareers?q=1#top", "acme.wd3/AcmeCareers"],
    ["https://acme-hr.wd12.myworkdayjobs.com/Acme_Jobs-2", "acme-hr.wd12/Acme_Jobs-2"],
    ["https://acme.wd3.myworkdayjobs.com/%41cmeCareers", "acme.wd3/AcmeCareers"],
  ])("finds the Workday board in %s", (url, slug) => {
    const board = boardFor(url);
    expect(board && { id: board.source.id, slug: board.slug }).toEqual({ id: "workday", slug });
  });

  it.each([
    "https://acme.wd3.myworkdayjobs.com/",
    "https://acme.wd3.myworkdayjobs.com",
    "https://acme.wd3.myworkdayjobs.com/en-US",
    "https://acme.wd3.myworkdayjobs.com/en-US/",
    "https://wd3.myworkdaysite.com/recruiting/acme/External",
    "https://www.myworkday.com/acme",
    "https://notwd.myworkdayjobs.com/Site",
    "https://myworkdayjobs.com/Site",
    "https://acme.wd3.myworkdayjobs.com/job/Berlin/Engineer_JR1",
    "https://acme.wd3.myworkdayjobs.com/en-US/job/Berlin/Engineer_JR1",
    "https://acme.wd3.myworkdayjobs.com/JOB/x",
    "https://acme.wd3.myworkdayjobs.com/details/x",
    "https://acme.wd3.myworkdayjobs.com/wday/cxs/acme/AcmeCareers/jobs",
    "https://acme.wd3.myworkdayjobs.com/login",
    "https://acme.wd3.myworkdayjobs.com/en-US/login",
    "https://acme.wd3.myworkdayjobs.com.evil.example/AcmeCareers",
    "https://acme.wd3.myworkdayjobs.com@evil.example/AcmeCareers",
    "https://evil.example/?next=//acme.wd3.myworkdayjobs.com/AcmeCareers",
    "https://evil.example/acme.wd3.myworkdayjobs.com/AcmeCareers",
    "https://-acme.wd3.myworkdayjobs.com/AcmeCareers",
    "https://acme.wd3.myworkdayjobs.com/-bad",
    "https://acme.wd3.myworkdayjobs.com/a%20b",
    "https://acme.wd3.myworkdayjobs.com/a%2Fb",
    "https://acme.wd3.myworkdayjobs.com/Caf%C3%A9",
    "https://acme.wd3.myworkdayjobs.com//AcmeCareers",
  ])("finds no Workday board in %s", (url) => {
    expect(workday.slugFrom(url)).toBeNull();
  });

  it("finds no board without a URL", () => {
    expect(workday.slugFrom(undefined)).toBeNull();
    expect(workday.slugFrom("")).toBeNull();
  });

  it("is added after the other boards, so today's discovery order holds", () => {
    expect(SOURCES.map((s) => s.id)).toEqual([
      "ashby",
      "lever",
      "greenhouse",
      "smartrecruiters",
      "workable",
      "recruitee",
      "personio",
      "workday",
    ]);
  });

  it("builds the job search URL", () => {
    expect(workday.apiUrl("acme.wd3/AcmeCareers")).toBe(API);
    expect(workday.apiUrl("nvidia.wd5/NVIDIAExternalCareerSite")).toBe(
      "https://nvidia.wd5.myworkdayjobs.com/wday/cxs/nvidia/NVIDIAExternalCareerSite/jobs",
    );
  });

  it("pins the page size and the page cap", () => {
    expect(WORKDAY_PAGE_SIZE).toBe(20);
    expect(WORKDAY_MAX_PAGES).toBe(50);
  });
});

describe("reading a Workday board", () => {
  it("says with which status the board refused", async () => {
    routeFetch({ [API]: { status: 429, body: "<!DOCTYPE html>" } });
    expect(await scanCompany(company)).toMatchObject({ method: "workday", jobs: [], status: 429 });
  });

  it("posts Workday's job search and reads each posting", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-20T12:00:00Z"));
    const mock = routeFetch({
      [API]: {
        body: {
          total: 2,
          jobPostings: [
            {
              title: "Software Engineer II",
              externalPath: "/job/Bengaluru-India/Software-Engineer-II_JR10042",
              locationsText: "Bengaluru, India",
              postedOn: "Posted 3 Days Ago",
              bulletFields: ["JR10042"],
            },
            {
              title: "Data Analyst",
              externalPath: "/job/Sao-Paulo/Data-Analyst_JR10077",
              locationsText: "2 Locations",
              postedOn: "Posted 30+ Days Ago",
              bulletFields: ["JR10077"],
            },
          ],
          facets: [],
        },
      },
    });
    const r = await scanCompany(company);
    expect(r.method).toBe("workday");
    expect(r.error).toBe("");
    expect("complete" in r).toBe(false);
    expect(r.jobs).toEqual([
      {
        company: "Acme",
        title: "Software Engineer II",
        url: `${SITE}/job/Bengaluru-India/Software-Engineer-II_JR10042`,
        location: "Bengaluru, India",
        source: API,
        postedAt: new Date("2026-12-17T12:00:00Z"),
      },
      {
        company: "Acme",
        title: "Data Analyst",
        url: `${SITE}/job/Sao-Paulo/Data-Analyst_JR10077`,
        location: "Sao Paulo",
        source: API,
        postedAt: null,
      },
    ]);
    expect(mock).toHaveBeenCalledTimes(1);
    const [url, init] = mock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(API);
    expect(init.method).toBe("POST");
    const headers = new Headers(init.headers);
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("accept")).toBe("application/json");
    expect(headers.get("user-agent")).toBe("career-ops-scan/1.0");
    expect(init.body).toBe('{"limit":20,"offset":0,"searchText":"","appliedFacets":{}}');
    expect(JSON.parse(String(init.body))).toEqual({
      limit: 20,
      offset: 0,
      searchText: "",
      appliedFacets: {},
    });
  });

  it("links a posting to the site and its path as Workday gives it", async () => {
    serve(() => ({
      total: 1,
      jobPostings: [posting(1, { externalPath: "/job/M%C3%BCnchen/Software-Engineer_JR1-1" })],
    }));
    const r = await scanCompany(company);
    expect(r.jobs.map((j) => j.url)).toEqual([`${SITE}/job/M%C3%BCnchen/Software-Engineer_JR1-1`]);
  });

  it("posts the same search to a board on another data center", async () => {
    const nvidia =
      "https://nvidia.wd5.myworkdayjobs.com/wday/cxs/nvidia/NVIDIAExternalCareerSite/jobs";
    const mock = routeFetch({ [nvidia]: { body: { total: 1, jobPostings: [posting(1)] } } });
    const r = await scanCompany({
      name: "Nvidia",
      careers_url: "https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite",
    });
    expect(r.error).toBe("");
    expect(r.jobs.map((j) => j.url)).toEqual([
      "https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite/job/Berlin/Engineer-1_JR1",
    ]);
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("reads each posting's date from the time of the read", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-20T12:00:00Z"));
    serve(() => ({
      total: 3,
      jobPostings: [
        posting(1, { postedOn: "Posted Today" }),
        posting(2, { postedOn: "Posted Yesterday" }),
        posting(3, { postedOn: undefined }),
      ],
    }));
    const r = await scanCompany(company);
    expect(r.jobs.map((j) => j.postedAt)).toEqual([
      new Date("2026-12-20T12:00:00Z"),
      new Date("2026-12-19T12:00:00Z"),
      null,
    ]);
  });

  it("pages 20 at a time, trusting the first page's total", async () => {
    const mock = serve((offset) =>
      offset === 0
        ? page(0, 20, 45)
        : offset === 20
          ? page(20, 20, 0)
          : offset === 40
            ? page(40, 5, 0)
            : { total: 0, jobPostings: [] },
    );
    const r = await scanCompany(company);
    expect(r.error).toBe("");
    expect(offsetsOf(mock)).toEqual([0, 20, 40]);
    expect(r.jobs).toHaveLength(45);
    expect(new Set(r.jobs.map((j) => j.url)).size).toBe(45);
    expect("complete" in r).toBe(false);
    for (const call of mock.mock.calls) {
      expect(JSON.parse(String((call[1] as RequestInit).body))).toMatchObject({ limit: 20 });
    }
  });

  it("stops at the first page when its total is reached", async () => {
    const mock = serve((offset) => page(offset, 20, 20));
    const r = await scanCompany(company);
    expect(offsetsOf(mock)).toEqual([0]);
    expect(r.jobs).toHaveLength(20);
    expect("complete" in r).toBe(false);
  });

  it("a short page ends the read, and before the first page's total the read is partial", async () => {
    const mock = serve((offset) => (offset === 0 ? page(0, 20, 100) : page(offset, 5, 0)));
    const r = await scanCompany(company);
    expect(offsetsOf(mock)).toEqual([0, 20]);
    expect(r.error).toBe("");
    expect(r.jobs).toHaveLength(25);
    expect(r.complete).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual([]);
  });

  it("an empty page before the first page's total leaves the read partial", async () => {
    const mock = serve((offset) => (offset === 0 ? page(0, 20, 100) : page(offset, 0, 0)));
    const r = await scanCompany(company);
    expect(offsetsOf(mock)).toEqual([0, 20]);
    expect(r.jobs).toHaveLength(20);
    expect(r.complete).toBe(false);
  });

  it("an empty first page of a board that counts postings is partial too", async () => {
    serve(() => ({ total: 40, jobPostings: [] }));
    const r = await scanCompany(company);
    expect(r.error).toBe("");
    expect(r.jobs).toEqual([]);
    expect(r.complete).toBe(false);
  });

  it("a short page ends a read whose first page gave no total, and the read is complete", async () => {
    const mock = serve((offset) => (offset === 0 ? page(0, 20, 0) : page(offset, 5, 0)));
    const r = await scanCompany(company);
    expect(offsetsOf(mock)).toEqual([0, 20]);
    expect(r.error).toBe("");
    expect(r.jobs).toHaveLength(25);
    expect("complete" in r).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual([company.name]);
  });

  it("reads on while the first page gives no total, and ends at a short page", async () => {
    const mock = serve((offset) => {
      if (offset === 0) return { jobPostings: page(0, 20, 0).jobPostings };
      if (offset === 20) return { total: "many", jobPostings: page(20, 20, 0).jobPostings };
      return page(offset, 3, 0);
    });
    const r = await scanCompany(company);
    expect(offsetsOf(mock)).toEqual([0, 20, 40]);
    expect(r.jobs).toHaveLength(43);
    expect("complete" in r).toBe(false);
  });

  it("an empty board is read in full", async () => {
    const mock = serve(() => ({ total: 0, jobPostings: [], facets: [] }));
    const r = await scanCompany(company);
    expect(mock).toHaveBeenCalledTimes(1);
    expect(r.error).toBe("");
    expect(r.jobs).toEqual([]);
    expect("complete" in r).toBe(false);
  });

  it("reads one page at a time", async () => {
    let inFlight = 0;
    let mostInFlight = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        inFlight += 1;
        mostInFlight = Math.max(mostInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 1));
        inFlight -= 1;
        const { offset } = JSON.parse(String(init?.body)) as { offset: number };
        return new Response(JSON.stringify(page(offset, 20, offset === 0 ? 60 : 0)));
      }),
    );
    const r = await scanCompany(company);
    expect(r.jobs).toHaveLength(60);
    expect(mostInFlight).toBe(1);
  });

  it("reads a board of exactly 50 full pages in full", async () => {
    const mock = serve((offset) => page(offset, 20, offset === 0 ? 1000 : 0));
    const r = await scanCompany(company);
    expect(mock).toHaveBeenCalledTimes(50);
    expect(r.jobs).toHaveLength(1000);
    expect("complete" in r).toBe(false);
  });

  it("stops after 50 pages and says the read is partial", async () => {
    const mock = serve((offset) => page(offset, 20, offset === 0 ? 5000 : 0));
    const r = await scanCompany(company);
    expect(mock).toHaveBeenCalledTimes(50);
    expect(offsetsOf(mock)).toEqual(Array.from({ length: 50 }, (_, i) => i * 20));
    expect(r.error).toBe("");
    expect(r.jobs).toHaveLength(1000);
    expect(new Set(r.jobs.map((j) => j.url)).size).toBe(1000);
    expect(r.complete).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual([]);
  });

  it("stops at the page cap with no total, and says the read is partial", async () => {
    const mock = serve((offset) => page(offset, 20, 0));
    const r = await scanCompany(company);
    expect(mock).toHaveBeenCalledTimes(50);
    expect(r.jobs).toHaveLength(1000);
    expect(r.complete).toBe(false);
  });

  it("keeps a posting that has a path but no title, and skips one with no usable path", async () => {
    serve(() => ({
      total: 5,
      jobPostings: [
        posting(1, { title: undefined }),
        posting(2, { title: "  " }),
        posting(3, { title: 42 }),
        posting(4, { externalPath: undefined }),
        null,
      ],
    }));
    const r = await scanCompany(company);
    expect(r.error).toBe("");
    expect(r.jobs.map((j) => [j.title, j.url])).toEqual([
      ["", `${SITE}/job/Berlin/Engineer-1_JR1`],
      ["", `${SITE}/job/Berlin/Engineer-2_JR2`],
      ["42", `${SITE}/job/Berlin/Engineer-3_JR3`],
    ]);
    expect(r.complete).toBe(false);
  });

  it("a board whose postings all have paths is read in full even when some have no title", async () => {
    serve(() => ({
      total: 2,
      jobPostings: [posting(1, { title: "" }), posting(2, { title: null })],
    }));
    const r = await scanCompany(company);
    expect(r.jobs.map((j) => j.title)).toEqual(["", ""]);
    expect("complete" in r).toBe(false);
  });

  it.each([
    ["a host of its own", "//evil.example/x"],
    ["a scheme", "https://evil.example/x"],
    ["a scheme without slashes", "javascript:alert(1)"],
    ["no leading slash", "job/Berlin/Engineer_JR1"],
    ["a backslash", "/\\evil.example/x"],
    ["a backslash inside", "/job/Berlin\\x"],
    ["a query", "/job/Berlin/Engineer_JR1?next=//evil.example"],
    ["a fragment", "/job/Berlin/Engineer_JR1#top"],
    ["a space", "/job/Berlin/Engineer JR1"],
    ["a line break", "/job/Berlin/Engineer\nJR1"],
    ["a leading space", " /job/Berlin/Engineer_JR1"],
    ["a control character", "/job/Berlin/Engineer\u0000JR1"],
    ["nothing after the slash", "/"],
    ["an empty path", ""],
    ["a number", 7],
  ])("skips a posting whose path has %s, and the read is partial", async (_name, externalPath) => {
    serve(() => ({
      total: 2,
      jobPostings: [posting(1), posting(2, { externalPath })],
    }));
    const r = await scanCompany(company);
    expect(r.error).toBe("");
    expect(r.jobs.map((j) => j.url)).toEqual([`${SITE}/job/Berlin/Engineer-1_JR1`]);
    expect(r.complete).toBe(false);
    expect(companiesSafeToRetire([r], [])).toEqual([]);
  });

  it("is an error when no posting can be read", async () => {
    serve(() => ({
      total: 2,
      jobPostings: [posting(1, { externalPath: "//evil.example/x" }), { title: "No path" }],
    }));
    const r = await scanCompany(company);
    expect(r.method).toBe("workday");
    expect(r.error).toBe("2 postings unreadable");
    expect(r.jobs).toEqual([]);
  });

  it("a later page of the wrong shape is an error and keeps none of the earlier pages", async () => {
    const mock = serve((offset) =>
      offset === 0 ? page(0, 20, 60) : { errorCode: "HTTP_429", message: "Rate limited" },
    );
    const r = await scanCompany(company);
    expect(r.error).toBe("unexpected Workday response");
    expect(r.jobs).toEqual([]);
    expect(offsetsOf(mock)).toEqual([0, 20]);
    expect(companiesSafeToRetire([r], [])).toEqual([]);
  });

  it("a later page that is not JSON is an error and keeps none of the earlier pages", async () => {
    const mock = routeFetch({
      [API]: {
        body: (init) =>
          (JSON.parse(String(init?.body)) as { offset: number }).offset === 0
            ? page(0, 20, 60)
            : "<html>Sign in</html>",
      },
    });
    const r = await scanCompany(company);
    expect(r.error).not.toBe("");
    expect(r.jobs).toEqual([]);
    expect(mock).toHaveBeenCalledTimes(2);
  });
});

describe("a job's description from its Workday board", () => {
  const JOB = `${SITE}/job/Berlin/Engineer-1_JR1`;
  const JOB_API =
    "https://acme.wd3.myworkdayjobs.com/wday/cxs/acme/AcmeCareers/job/Berlin/Engineer-1_JR1";

  it("asks for the one job, and gives its title, place and text", async () => {
    const mock = routeFetch({
      [JOB_API]: {
        body: {
          jobPostingInfo: {
            title: "Engineer 1",
            location: "Berlin",
            jobDescription:
              "<p>Build <b>payment</b> services.</p><ul><li>Five years of Go</li></ul>",
          },
        },
      },
    });
    const text = await fetchWorkdayDescription(API, JOB);
    expect(text).toMatch(/^Engineer 1\nBerlin\n\nBuild payment services\./);
    expect(text).toContain("Five years of Go");
    expect(mock).toHaveBeenCalledTimes(1);
    expect((mock.mock.calls[0]![1] as RequestInit).method).toBeUndefined();
  });

  it("is null when Workday gives no text", async () => {
    routeFetch({ [JOB_API]: { body: { jobPostingInfo: { title: "Engineer 1" } } } });
    expect(await fetchWorkdayDescription(API, JOB)).toBeNull();
  });

  it.each([
    ["another board's address", "https://api.lever.co/v0/postings/acme?mode=json", JOB],
    ["a job on another host", API, "https://evil.test/AcmeCareers/job/Berlin/Engineer-1_JR1"],
    [
      "a job on another site of the same host",
      API,
      JOB.replace("AcmeCareers", "AcmeCareersInternal"),
    ],
    ["a link that isn't a job's", API, SITE],
  ])("is null, and asks nothing, for %s", async (_what, source, url) => {
    const mock = routeFetch({});
    expect(await fetchWorkdayDescription(source, url)).toBeNull();
    expect(mock).not.toHaveBeenCalled();
  });
});

describe("a body of the wrong shape is an error, not an empty board", () => {
  it.each([
    ["an error code", { body: { errorCode: "HTTP_404" } }],
    ["an HTML page", { body: "<html>Sign in</html>" }],
    ["a list", { body: [] }],
    ["jobPostings that is not a list", { body: { total: 3, jobPostings: { title: "x" } } }],
    ["a server error", { status: 500, body: "Internal Server Error" }],
    ["a 404", { status: 404, body: "Not Found" }],
  ])("Workday: %s", async (_name, route) => {
    const mock = routeFetch({ [API]: route });
    const r = await scanCompany(company);
    expect(r.method).toBe("workday");
    expect(r.error).not.toBe("");
    expect(r.jobs).toEqual([]);
    expect(mock).toHaveBeenCalledTimes(1);
    expect(companiesSafeToRetire([r], [])).toEqual([]);
  });

  it("names the problem when jobPostings is missing", async () => {
    routeFetch({ [API]: { body: { errorCode: "HTTP_404" } } });
    const r = await scanCompany(company);
    expect(r.error).toBe("unexpected Workday response");
  });
});

describe("workdayPostedOn", () => {
  const now = new Date("2026-12-20T12:00:00Z");
  const daysBefore = (days: number) => new Date(now.getTime() - days * 86_400_000);

  it.each([
    ["Posted Today", now],
    ["posted yesterday", daysBefore(1)],
    ["Posted 1 Day Ago", daysBefore(1)],
    ["Posted 3 Days Ago", daysBefore(3)],
    ["POSTED 12 DAYS AGO", daysBefore(12)],
    ["  Posted 30 Days Ago  ", daysBefore(30)],
    ["Posted 30+ Days Ago", null],
    ["Publi\u00e9 il y a 3 jours", null],
    ["Posted Last Week", null],
    ["Posted 3 Days Ago Today", null],
    ["Posted 99999999999999999999 Days Ago", null],
    ["", null],
    [undefined, null],
    [null, null],
    [3, null],
    [{}, null],
  ])("reads relative posted dates: %j", (text, expected) => {
    expect(workdayPostedOn(text, now)).toEqual(expected);
  });

  it("never returns the Date it was given", () => {
    expect(workdayPostedOn("Posted Today", now)).not.toBe(now);
  });
});

describe("workdayLocation", () => {
  it.each([
    ["2 Locations", "/job/Sao-Paulo/Data-Analyst_JR10077", "Sao Paulo"],
    ["2 Locations", "/job/M%C3%BCnchen/X_1", "M\u00fcnchen"],
    ["3 Locations", "/job/", "3 Locations"],
    ["Bengaluru, India", "/job/Bengaluru-India/X_2", "Bengaluru, India"],
    ["1 Location", "/job/Lisbon/X_3", "Lisbon"],
    ["12 locations", "/job/New-York/X_4", "New York"],
    ["2 Locations", "/job/Remote---US/X_5", "Remote US"],
    ["2 Locations", "/job/---/X_6", "2 Locations"],
    ["2 Locations", "/job//X_7", "2 Locations"],
    ["2 Locations", "/other/Paris/X_8", "2 Locations"],
    ["2 Locations", "", "2 Locations"],
    ["2 Locations", "/job/%E0%A4%A/X_9", "%E0%A4%A"],
    ["Multiple Locations", "/job/Paris/X_10", "Multiple Locations"],
    ["", "/job/Paris/X_11", ""],
  ])("names the first location when Workday says only 'N Locations': %j %j", (text, path, out) => {
    expect(workdayLocation(text, path)).toBe(out);
  });
});
