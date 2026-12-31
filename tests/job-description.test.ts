import type { Browser } from "playwright";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ fetchJD: vi.fn() }));

// The readability check and the cap are the real ones; only the page fetch is a stand-in.
vi.mock("../src/lib/jd.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/jd.js")>()),
  fetchJD: m.fetchJD,
}));

import {
  boardDescription,
  boardGivesDescription,
  readJobDescription,
  readListedDescriptions,
} from "../src/lib/job-description.js";
import { routeFetch } from "./helpers/fetch-routes.js";

const BROWSER = {} as Browser;
const launch = vi.fn(async () => BROWSER);
const BOARD = "https://boards-api.greenhouse.io/v1/boards/acme/jobs";
const LINK = "https://www.acme.test/open-positions/?gh_jid=42";
const JOB_API = `${BOARD}/42`;
const PAGE_TEXT = "The page's own text.";

/** A description long enough to read as one, as Greenhouse sends it. */
const CONTENT =
  "&lt;p&gt;About the role: you will build payment services in Go.&lt;/p&gt;" +
  "&lt;p&gt;Requirements: five years of experience with distributed systems.&lt;/p&gt;" +
  `&lt;p&gt;${"We ship weekly and review each other's work. ".repeat(6)}&lt;/p&gt;`;

beforeEach(() => {
  vi.clearAllMocks();
  m.fetchJD.mockResolvedValue(PAGE_TEXT);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("boardDescription", () => {
  it("gives a Greenhouse posting's text from its board", async () => {
    routeFetch({ [JOB_API]: { body: { title: "Backend Engineer", content: CONTENT } } });
    const text = await boardDescription({ url: LINK, source: BOARD });
    expect(text).toMatch(/^Backend Engineer\n\nAbout the role: you will build payment services/);
  });

  it.each([
    [
      "Workday",
      "https://acme.wd3.myworkdayjobs.com/wday/cxs/acme/Careers/jobs",
      "https://acme.wd3.myworkdayjobs.com/Careers/job/Berlin/Engineer_JR1",
      "https://acme.wd3.myworkdayjobs.com/wday/cxs/acme/Careers/job/Berlin/Engineer_JR1",
      { jobPostingInfo: { title: "Engineer", jobDescription: "<p>Build things.</p>" } },
    ],
    [
      "SmartRecruiters",
      "https://api.smartrecruiters.com/v1/companies/Acme/postings",
      "https://jobs.smartrecruiters.com/Acme/7440",
      "https://api.smartrecruiters.com/v1/companies/Acme/postings/7440",
      {
        name: "Engineer",
        jobAd: { sections: { jobDescription: { text: "<p>Build things.</p>" } } },
      },
    ],
  ])("gives a %s posting's text from its board", async (_board, source, url, api, body) => {
    routeFetch({ [api]: { body } });
    expect(await boardDescription({ url, source })).toBe("Engineer\n\nBuild things.");
  });

  it("cuts the text to what a prompt takes", async () => {
    const long = `&lt;p&gt;${"x".repeat(9000)}&lt;/p&gt;`;
    routeFetch({ [JOB_API]: { body: { title: "Backend Engineer", content: long } } });
    expect((await boardDescription({ url: LINK, source: BOARD }))?.length).toBe(8000);
  });

  it.each([
    ["a posting with no source", undefined],
    ["a job added by hand", null],
    ["a posting from another board", "https://api.lever.co/v0/postings/acme?mode=json"],
  ])("is null, and asks nothing, for %s", async (_what, source) => {
    const fetchMock = routeFetch({});
    expect(await boardDescription({ url: LINK, source })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is null when the board can't be read, instead of throwing", async () => {
    routeFetch({}); // 404: the job was taken down
    expect(await boardDescription({ url: LINK, source: BOARD })).toBeNull();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    );
    expect(await boardDescription({ url: LINK, source: BOARD })).toBeNull();
    routeFetch({ [JOB_API]: { body: "<html>not json</html>" } });
    expect(await boardDescription({ url: LINK, source: BOARD })).toBeNull();
  });
});

describe("boardGivesDescription", () => {
  const SMART = "https://api.smartrecruiters.com/v1/companies/Acme/postings";
  const WORKDAY = "https://acme.wd3.myworkdayjobs.com/wday/cxs/acme/Careers/jobs";

  it.each([
    [BOARD, LINK],
    [SMART, "https://jobs.smartrecruiters.com/Acme/7440"],
    [WORKDAY, "https://acme.wd3.myworkdayjobs.com/Careers/job/Berlin/Engineer_JR1"],
  ])("is true for a job on %s", (source, url) => {
    expect(boardGivesDescription({ url, source })).toBe(true);
  });

  it.each([
    ["a careers page", "https://www.acme.test/careers", LINK],
    [
      "a board that isn't asked",
      "https://api.lever.co/v0/postings/acme",
      "https://jobs.lever.co/acme/1",
    ],
    ["another company's job", SMART, "https://jobs.smartrecruiters.com/Other/7440"],
    ["a job off the board", WORKDAY, "https://www.acme.test/jobs/1"],
    ["no board", "", LINK],
    ["a job added by hand", undefined, LINK],
  ])("is false for %s", (_what, source, url) => {
    expect(boardGivesDescription({ url, source })).toBe(false);
  });
});

describe("readJobDescription", () => {
  it("uses the board's text and never opens the page", async () => {
    routeFetch({ [JOB_API]: { body: { title: "Backend Engineer", content: CONTENT } } });
    const text = await readJobDescription(launch, { url: LINK, source: BOARD });
    expect(text).toContain("Requirements: five years of experience");
    expect(m.fetchJD).not.toHaveBeenCalled();
    // A browser takes seconds to start and 300 MB, so it is asked for only when a page is opened.
    expect(launch).not.toHaveBeenCalled();
  });

  it("opens the page when the board has nothing to give", async () => {
    routeFetch({}); // the board answers 404
    expect(await readJobDescription(launch, { url: LINK, source: BOARD })).toBe(PAGE_TEXT);
    expect(m.fetchJD).toHaveBeenCalledWith(BROWSER, LINK);
  });

  it("opens the page when the board's text doesn't read as a description", async () => {
    // Too little to score: the page may say more.
    routeFetch({
      [JOB_API]: { body: { title: "Backend Engineer", content: "&lt;p&gt;TBD&lt;/p&gt;" } },
    });
    expect(await readJobDescription(launch, { url: LINK, source: BOARD })).toBe(PAGE_TEXT);
    expect(m.fetchJD).toHaveBeenCalledTimes(1);
  });

  it("opens the page of a posting no board gives text for", async () => {
    const fetchMock = routeFetch({});
    expect(await readJobDescription(launch, { url: "https://jobs.test/1" })).toBe(PAGE_TEXT);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(m.fetchJD).toHaveBeenCalledWith(BROWSER, "https://jobs.test/1");
  });

  it("hands back what the page fetch says when that fails too", async () => {
    routeFetch({});
    m.fetchJD.mockResolvedValue("(JD fetch failed: Timeout 30000ms exceeded)");
    expect(await readJobDescription(launch, { url: LINK, source: BOARD })).toBe(
      "(JD fetch failed: Timeout 30000ms exceeded)",
    );
  });
});

describe("readListedDescriptions", () => {
  const ASHBY = "https://api.ashbyhq.com/posting-api/job-board/acme";
  const OTHER = "https://boards-api.greenhouse.io/v1/boards/other/jobs";
  const TEXT =
    "About the role: you will build payment services in Go. Requirements: five years of " +
    "experience with distributed systems. " +
    "We ship weekly and review each other's work. ".repeat(6);
  const scanned = (url: string, description?: string) => ({
    company: "Acme",
    title: "Engineer",
    url,
    location: "",
    source: ASHBY,
    description,
  });
  const greenhouseJob = (url: string) => ({
    absolute_url: url,
    title: "Backend Engineer",
    content: CONTENT,
  });
  const saver = () => {
    const stored = new Map<string, string>();
    const save = vi.fn(async (texts: ReadonlyMap<string, string>) => {
      for (const [url, text] of texts) stored.set(url, text);
      return texts.size;
    });
    return { stored, save };
  };

  it("saves what the scan's own lists gave, for the postings that miss it", async () => {
    const fetchMock = routeFetch({});
    const { stored, save } = saver();
    const result = await readListedDescriptions(
      [
        { url: "https://jobs.test/1", source: ASHBY },
        { url: "https://jobs.test/3", source: ASHBY },
      ],
      [
        scanned("https://jobs.test/1", TEXT),
        scanned("https://jobs.test/2", TEXT), // has one stored already
        scanned("https://jobs.test/3"),
      ],
      save,
    );
    expect([...stored.keys()]).toEqual(["https://jobs.test/1"]);
    expect(result).toEqual({ saved: 1, failedBoards: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks each Greenhouse board once for all its postings", async () => {
    const links = ["https://acme.test/?gh_jid=1", "https://acme.test/?gh_jid=2"];
    const elsewhere = "https://other.test/?gh_jid=3";
    const fetchMock = routeFetch({
      [`${BOARD}?content=true`]: { body: { jobs: links.map(greenhouseJob) } },
      [`${OTHER}?content=true`]: { body: { jobs: [greenhouseJob(elsewhere)] } },
    });
    const { stored, save } = saver();
    const result = await readListedDescriptions(
      [
        ...links.map((url) => ({ url, source: BOARD })),
        { url: elsewhere, source: OTHER },
        { url: "https://jobs.test/by-hand" },
      ],
      [],
      save,
    );
    expect([...stored.keys()].sort()).toEqual([...links, elsewhere].sort());
    expect(result).toEqual({ saved: 3, failedBoards: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("cuts the text to what a prompt takes, and saves none that isn't a description", async () => {
    const { stored, save } = saver();
    const urls = ["https://jobs.test/long", "https://jobs.test/thin"];
    await readListedDescriptions(
      urls.map((url) => ({ url, source: ASHBY })),
      [scanned(urls[0]!, TEXT + "x".repeat(9000)), scanned(urls[1]!, "Engineer\n\nTBD")],
      save,
    );
    expect([...stored.keys()]).toEqual([urls[0]]);
    expect(stored.get(urls[0]!)).toHaveLength(8000);
  });

  it("goes on with the other boards when one can't be read, and counts it", async () => {
    const link = "https://other.test/?gh_jid=3";
    routeFetch({ [`${OTHER}?content=true`]: { body: { jobs: [greenhouseJob(link)] } } });
    const { stored, save } = saver();
    const result = await readListedDescriptions(
      [
        { url: LINK, source: BOARD },
        { url: link, source: OTHER },
      ],
      [],
      save,
    );
    expect([...stored.keys()]).toEqual([link]);
    expect(result).toEqual({ saved: 1, failedBoards: 1 });
  });
});
