import type { Browser } from "playwright";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ fetchJD: vi.fn() }));

// The readability check and the cap are the real ones; only the page fetch is a stand-in.
vi.mock("../src/lib/jd.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/jd.js")>()),
  fetchJD: m.fetchJD,
}));

import { boardDescription, readJobDescription } from "../src/lib/job-description.js";
import { routeFetch } from "./helpers/fetch-routes.js";

const BROWSER = {} as Browser;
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

describe("readJobDescription", () => {
  it("uses the board's text and never opens the page", async () => {
    routeFetch({ [JOB_API]: { body: { title: "Backend Engineer", content: CONTENT } } });
    const text = await readJobDescription(BROWSER, { url: LINK, source: BOARD });
    expect(text).toContain("Requirements: five years of experience");
    expect(m.fetchJD).not.toHaveBeenCalled();
  });

  it("opens the page when the board has nothing to give", async () => {
    routeFetch({}); // the board answers 404
    expect(await readJobDescription(BROWSER, { url: LINK, source: BOARD })).toBe(PAGE_TEXT);
    expect(m.fetchJD).toHaveBeenCalledWith(BROWSER, LINK);
  });

  it("opens the page when the board's text doesn't read as a description", async () => {
    // Too little to score: the page may say more.
    routeFetch({
      [JOB_API]: { body: { title: "Backend Engineer", content: "&lt;p&gt;TBD&lt;/p&gt;" } },
    });
    expect(await readJobDescription(BROWSER, { url: LINK, source: BOARD })).toBe(PAGE_TEXT);
    expect(m.fetchJD).toHaveBeenCalledTimes(1);
  });

  it("opens the page of a posting no board gives text for", async () => {
    const fetchMock = routeFetch({});
    expect(await readJobDescription(BROWSER, { url: "https://jobs.test/1" })).toBe(PAGE_TEXT);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(m.fetchJD).toHaveBeenCalledWith(BROWSER, "https://jobs.test/1");
  });

  it("hands back what the page fetch says when that fails too", async () => {
    routeFetch({});
    m.fetchJD.mockResolvedValue("(JD fetch failed: Timeout 30000ms exceeded)");
    expect(await readJobDescription(BROWSER, { url: LINK, source: BOARD })).toBe(
      "(JD fetch failed: Timeout 30000ms exceeded)",
    );
  });
});
