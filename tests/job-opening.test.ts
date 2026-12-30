import { afterEach, describe, expect, it, vi } from "vitest";

// The network is the only stand-in: each board's own reader decides which address to ask.
import { askBoard } from "../src/lib/job-opening.js";
import { routeFetch } from "./helpers/fetch-routes.js";

const ID = "0b3c1d2e-4f56-4789-8abc-def012345678";

const GREENHOUSE = {
  source: "https://boards-api.greenhouse.io/v1/boards/acme/jobs",
  url: "https://www.acme.test/careers/?gh_jid=42",
};
const GREENHOUSE_JOB = `${GREENHOUSE.source}/42`;
const SMART = {
  source: "https://api.smartrecruiters.com/v1/companies/Acme/postings",
  url: "https://jobs.smartrecruiters.com/Acme/7440",
};
const SMART_JOB = `${SMART.source}/7440`;
const LEVER = {
  source: "https://api.lever.co/v0/postings/acme?mode=json",
  url: `https://jobs.lever.co/acme/${ID}`,
};
const LEVER_EU = {
  source: "https://api.eu.lever.co/v0/postings/acme?mode=json",
  url: `https://jobs.eu.lever.co/acme/${ID}`,
};
const ASHBY = {
  source: "https://api.ashbyhq.com/posting-api/job-board/acme",
  url: `https://jobs.ashbyhq.com/acme/${ID}`,
};
const smartJob = (active: boolean) => ({
  name: "Engineer",
  active,
  jobAd: { sections: { jobDescription: { text: "<p>Build things.</p>" } } },
});

afterEach(() => vi.unstubAllGlobals());

describe("askBoard", () => {
  it.each([
    ["Greenhouse", GREENHOUSE, GREENHOUSE_JOB, { title: "Engineer", content: "Build things." }],
    ["SmartRecruiters", SMART, SMART_JOB, smartJob(true)],
  ])("finds a %s job open, with its description", async (_board, posting, asked, body) => {
    routeFetch({ [asked]: { body } });
    expect(await askBoard(posting)).toEqual({
      open: true,
      description: "Engineer\n\nBuild things.",
    });
  });

  it("finds a Greenhouse job without a text open", async () => {
    routeFetch({ [GREENHOUSE_JOB]: { body: { title: "Engineer" } } });
    expect(await askBoard(GREENHOUSE)).toEqual({ open: true, description: null });
  });

  // Their lists can keep a job whose page is gone, so the page is asked, for its status alone:
  // Lever's are over half a megabyte.
  it.each([
    ["Lever", LEVER],
    ["Lever in the EU", LEVER_EU],
    ["Ashby", ASHBY],
  ])("finds a job on %s open when its page is there", async (_board, posting) => {
    const fetchMock = routeFetch({ [posting.url]: { body: "" } });
    expect(await askBoard(posting)).toEqual({ open: true, description: null });
    expect(fetchMock.mock.calls.map(([, init]) => init.method)).toEqual(["HEAD"]);
  });

  it("can't say when a page sends the visitor elsewhere", async () => {
    const fetchMock = routeFetch({ [LEVER.url]: { status: 302, body: "" } });
    expect(await askBoard(LEVER)).toBeNull();
    expect(fetchMock.mock.calls[0]?.[1].redirect).toBe("manual");
  });

  it.each([
    ["Greenhouse", GREENHOUSE, GREENHOUSE_JOB],
    ["SmartRecruiters", SMART, SMART_JOB],
    ["Lever", LEVER, LEVER.url],
    ["Ashby", ASHBY, ASHBY.url],
  ])("finds a job that %s no longer has closed", async (_board, posting, asked) => {
    for (const status of [404, 410]) {
      routeFetch({ [asked]: { status, body: "gone" } });
      expect(await askBoard(posting)).toEqual({ open: false, description: null });
    }
  });

  it("finds a SmartRecruiters job closed when it is still there but switched off", async () => {
    routeFetch({ [SMART_JOB]: { body: smartJob(false) } });
    expect(await askBoard(SMART)).toEqual({ open: false, description: null });
  });

  it.each([
    ["Greenhouse", GREENHOUSE, GREENHOUSE_JOB],
    ["SmartRecruiters", SMART, SMART_JOB],
    ["Lever", LEVER, LEVER.url],
    ["Ashby", ASHBY, ASHBY.url],
  ])("can't say when %s refuses, fails or can't be reached", async (_board, posting, asked) => {
    for (const status of [401, 403, 429, 500, 503]) {
      routeFetch({ [asked]: { status, body: "no" } });
      expect(await askBoard(posting)).toBeNull();
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    );
    expect(await askBoard(posting)).toBeNull();
  });

  it.each([
    [
      "Workday",
      {
        source: "https://acme.wd3.myworkdayjobs.com/wday/cxs/acme/Careers/jobs",
        url: "https://acme.wd3.myworkdayjobs.com/Careers/job/Berlin/Engineer_JR1",
      },
    ],
    ["a careers page", { source: "https://www.acme.test/careers", url: "https://acme.test/1" }],
    ["no board", { source: "", url: LEVER.url }],
    ["a job added by hand", { url: LEVER.url }],
    ["another company's Lever job", { ...LEVER, url: `https://jobs.lever.co/other/${ID}` }],
    ["a Lever list instead of a job", { ...LEVER, url: "https://jobs.lever.co/acme?team=Sales" }],
    ["an Ashby link that leads elsewhere", { ...ASHBY, url: `https://acme.test/acme/${ID}` }],
    ["an Ashby link to no job", { ...ASHBY, url: "https://jobs.ashbyhq.com/acme/apply" }],
  ])("asks nothing for %s", async (_what, posting) => {
    const fetchMock = routeFetch({});
    expect(await askBoard(posting)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
