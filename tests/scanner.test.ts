import { afterEach, describe, expect, it, vi } from "vitest";

import {
  BROWSER_JOB_CAP,
  companiesSafeToRetire,
  hasStructuredApi,
  parsePublishDate,
  scanCompany,
  scanCompanyBrowser,
  slugFromAshby,
  slugFromLever,
} from "../src/lib/scanner.js";
import type { Job, ScanResult } from "../src/types.js";

describe("slugFromAshby", () => {
  it("extracts the board slug", () => {
    expect(slugFromAshby("https://jobs.ashbyhq.com/acme")).toBe("acme");
    expect(slugFromAshby("https://jobs.ashbyhq.com/acme/123?x=1")).toBe("acme");
  });

  it("returns null for non-ashby urls", () => {
    expect(slugFromAshby("https://example.com")).toBeNull();
    expect(slugFromAshby(undefined)).toBeNull();
  });
});

describe("slugFromLever", () => {
  it("extracts the board slug", () => {
    expect(slugFromLever("https://jobs.lever.co/initech")).toBe("initech");
  });

  it("returns null for non-lever urls", () => {
    expect(slugFromLever("https://example.com")).toBeNull();
  });
});

describe("hasStructuredApi", () => {
  it("is true for explicit api, ashby, or lever", () => {
    expect(hasStructuredApi({ name: "a", api: "https://x" })).toBe(true);
    expect(hasStructuredApi({ name: "b", careers_url: "https://jobs.ashbyhq.com/b" })).toBe(true);
    expect(hasStructuredApi({ name: "c", careers_url: "https://jobs.lever.co/c" })).toBe(true);
  });

  it("is false for unsupported boards", () => {
    expect(hasStructuredApi({ name: "d", careers_url: "https://careers.d.com" })).toBe(false);
  });
});

describe("companiesSafeToRetire", () => {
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
    error = "",
  ): ScanResult {
    return { company: { name }, method, jobs: jobs(name, count), error };
  }

  it("retires a company whose structured board was read without error", () => {
    expect(companiesSafeToRetire([result("Acme", "greenhouse", 12)], [])).toEqual(["Acme"]);
    expect(companiesSafeToRetire([result("Acme", "lever", 0)], [])).toEqual(["Acme"]);
  });

  it("never retires a company whose structured call failed, even when the browser fallback worked", () => {
    const structured = [result("Acme", "greenhouse", 0, "503 Service Unavailable")];
    const browser = [result("Acme", "browser", 5)];

    expect(companiesSafeToRetire(structured, browser)).toEqual([]);
  });

  it("skips a structured result for a board that isn't supported", () => {
    expect(companiesSafeToRetire([result("Acme", "unsupported", 0)], [])).toEqual([]);
  });

  it("skips a browser-only company whose page returned no jobs", () => {
    expect(companiesSafeToRetire([], [result("Globex", "browser", 0)])).toEqual([]);
  });

  it("skips a browser-only company whose results hit the cap, since the list may be cut off", () => {
    expect(companiesSafeToRetire([], [result("Globex", "browser", BROWSER_JOB_CAP)])).toEqual([]);
    expect(companiesSafeToRetire([], [result("Globex", "browser", BROWSER_JOB_CAP - 1)])).toEqual([
      "Globex",
    ]);
  });

  it("retires a browser-only company with some jobs under the cap and no error", () => {
    expect(companiesSafeToRetire([], [result("Globex", "browser", 5)])).toEqual(["Globex"]);
  });

  it("skips a browser-only company whose scrape failed", () => {
    expect(companiesSafeToRetire([], [result("Globex", "browser", 5, "timeout")])).toEqual([]);
  });

  it("returns each company once, mixing structured and browser-only", () => {
    const structured = [
      result("Acme", "ashby", 3),
      result("Initech", "lever", 0, "429 Too Many Requests"),
    ];
    const browser = [
      result("Initech", "browser", 8),
      result("Globex", "browser", 5),
      result("Hooli", "browser", 0),
    ];

    expect(companiesSafeToRetire(structured, browser)).toEqual(["Acme", "Globex"]);
  });
});

describe("publish dates", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const GREENHOUSE = {
    jobs: [
      {
        absolute_url: "https://stripe.com/jobs/search?gh_jid=8332467",
        id: 8332467,
        internal_job_id: 3601697,
        location: { name: "San Francisco, CA" },
        title: "Account Executive, AI Sales",
        company_name: "Stripe",
        updated_at: "2026-12-15T17:31:50-05:00",
        first_published: "2026-11-06T10:32:55-05:00",
        requisition_id: "See Opening ID",
        metadata: null,
        language: "en",
      },
      // Same real job, `first_published` removed: older or custom Greenhouse-style boards omit it.
      {
        absolute_url: "https://stripe.com/jobs/search?gh_jid=6209187",
        id: 6209187,
        location: { name: "Bangalore" },
        title: "Legal Entity Controller",
        updated_at: "2026-12-01T09:00:00-05:00",
      },
    ],
    meta: { total: 2 },
  };
  const LEVER = [
    {
      id: "6ed76ce8-4156-4b60-b120-403538bd66cd",
      text: "Administrative Business Partner",
      categories: {
        commitment: "Full-time",
        location: "Singapore, Singapore",
        team: "Administrative",
        allLocations: ["Singapore, Singapore"],
      },
      country: "SG",
      workplaceType: "hybrid",
      createdAt: 1786469891368,
      hostedUrl: "https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd",
      applyUrl: "https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd/apply",
    },
  ];
  const ASHBY = {
    apiVersion: "1",
    jobs: [
      {
        id: "d3bc1ced-3ce4-4086-a050-555055dbb1ff",
        title: "Senior / Staff Fullstack Engineer",
        department: "Product",
        team: "Engineering",
        employmentType: "FullTime",
        location: "Europe",
        secondaryLocations: [],
        publishedAt: "2021-04-27T20:13:45.158+00:00",
        isListed: true,
        isRemote: true,
        workplaceType: "Remote",
        jobUrl: "https://jobs.ashbyhq.com/linear/d3bc1ced-3ce4-4086-a050-555055dbb1ff",
        applyUrl:
          "https://jobs.ashbyhq.com/linear/d3bc1ced-3ce4-4086-a050-555055dbb1ff/application",
      },
    ],
  };

  function stubFetch(body: unknown) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })),
    );
  }

  it("keeps Greenhouse's first_published, and null when a board omits it", async () => {
    stubFetch(GREENHOUSE);
    const r = await scanCompany({
      name: "Stripe",
      careers_url: "https://boards.greenhouse.io/stripe",
    });
    expect(r.jobs).toEqual([
      {
        company: "Stripe",
        title: "Account Executive, AI Sales",
        url: "https://stripe.com/jobs/search?gh_jid=8332467",
        location: "San Francisco, CA",
        source: "https://boards-api.greenhouse.io/v1/boards/stripe/jobs",
        postedAt: new Date("2026-11-06T15:32:55.000Z"),
      },
      expect.objectContaining({ title: "Legal Entity Controller", postedAt: null }),
    ]);
  });

  it("keeps Lever's createdAt", async () => {
    stubFetch(LEVER);
    const r = await scanCompany({
      name: "Palantir",
      careers_url: "https://jobs.lever.co/palantir",
    });
    expect(r.jobs[0]).toEqual({
      company: "Palantir",
      title: "Administrative Business Partner",
      url: "https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd",
      location: "Singapore, Singapore",
      source: "https://api.lever.co/v0/postings/palantir?mode=json",
      postedAt: new Date("2026-08-11T17:38:11.368Z"),
    });
  });

  it("keeps Ashby's publishedAt", async () => {
    stubFetch(ASHBY);
    const r = await scanCompany({ name: "Linear", careers_url: "https://jobs.ashbyhq.com/linear" });
    expect(r.jobs[0]).toEqual({
      company: "Linear",
      title: "Senior / Staff Fullstack Engineer",
      url: "https://jobs.ashbyhq.com/linear/d3bc1ced-3ce4-4086-a050-555055dbb1ff",
      location: "Europe (Remote)",
      source: "https://api.ashbyhq.com/posting-api/job-board/linear",
      postedAt: new Date("2021-04-27T20:13:45.158Z"),
    });
  });

  it("ignores publish dates it can't trust", () => {
    for (const v of [
      undefined,
      null,
      "",
      "not a date",
      {},
      [],
      "1999-12-31T00:00:00Z",
      1786469891 /* seconds */,
      NaN,
      1e16 /* past the largest Date */,
      Infinity,
      "9999-12-31T00:00:00Z",
    ])
      expect(parsePublishDate(v), String(v)).toBeNull();
  });
});

describe("scanCompanyBrowser: a job list that loads late", () => {
  const company = { name: "Acme", careers_url: "https://acme.com/careers" };
  const anchor = (title: string, href: string) => ({
    href,
    lines: [title],
    parentText: title,
    samePage: false,
    listLevels: [],
  });
  const menu = anchor("Turn on Job Alerts", "https://acme.com/careers/JobAlerts");
  const job = anchor("Platform Engineer", "https://acme.com/jobs/platform-engineer");

  /** A browser whose page shows `shown(loads, waits)`: page loads so far, waits since the last one. */
  function browserShowing(shown: (loads: number, waits: number) => unknown[]) {
    let loads = 0;
    let waits = 0;
    const page = {
      goto: vi.fn(async () => {
        loads += 1;
        waits = 0;
      }),
      waitForTimeout: vi.fn(async () => {
        waits += 1;
      }),
      // The page reader runs two functions in the page: one gathers the links, the other only
      // their addresses, to look for a job board.
      evaluate: vi.fn(async (read: () => unknown) =>
        String(read).includes("parentText")
          ? { pageUrl: company.careers_url, anchors: shown(loads, waits) }
          : [],
      ),
      close: vi.fn(async () => {}),
    };
    return { browser: { newPage: async () => page } as never, page };
  }
  const titles = (result: ScanResult) => result.jobs.map((j) => j.title);

  it("reads the page once when it isn't asked to be patient", async () => {
    const { browser, page } = browserShowing((_loads, waits) => (waits > 1 ? [menu, job] : [menu]));
    expect(titles(await scanCompanyBrowser(browser, company))).toEqual(["Turn on Job Alerts"]);
    expect(page.goto).toHaveBeenCalledTimes(1);
  });

  it("waits for the list when asked to be patient", async () => {
    const { browser, page } = browserShowing((_loads, waits) => (waits > 4 ? [menu, job] : [menu]));
    const result = await scanCompanyBrowser(browser, company, { patient: true });
    expect(titles(result)).toContain("Platform Engineer");
    expect(page.goto).toHaveBeenCalledTimes(1);
  });

  it("loads the page a second time when the list never comes, then gives up", async () => {
    const late = browserShowing((loads) => (loads === 2 ? [menu, job] : [menu]));
    const result = await scanCompanyBrowser(late.browser, company, { patient: true });
    expect(titles(result)).toContain("Platform Engineer");

    const never = browserShowing(() => [menu]);
    await scanCompanyBrowser(never.browser, company, { patient: true });
    expect(never.page.goto).toHaveBeenCalledTimes(2);
    expect(never.page.close).toHaveBeenCalledTimes(1);
  });
});
