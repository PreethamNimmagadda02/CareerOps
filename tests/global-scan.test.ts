import { beforeEach, describe, expect, it, vi } from "vitest";

import { chromium } from "playwright";

import { runGlobalScan } from "../src/lib/global-scan.js";
import { checkJdReadable } from "../src/lib/jd.js";
import { readJobDescription, readListedDescriptions } from "../src/lib/job-description.js";
import { log } from "../src/lib/logger.js";
import { loadPortals } from "../src/lib/portals-db.js";
import {
  companiesWithJobs,
  deactivatePostingsNotSeenSince,
  dropCachedJDs,
  dropSharedJDs,
  fillPostingJDs,
  getPostingsNeedingJD,
  markPostingJDTried,
  refreshPostingTrust,
  setPostingJD,
  upsertPostings,
} from "../src/lib/postings.js";
import { hasStructuredApi, scanCompany, scanCompanyBrowser } from "../src/lib/scanner.js";

vi.mock("playwright", () => ({ chromium: { launch: vi.fn() } }));
vi.mock("../src/lib/portals-db.js", () => ({ loadPortals: vi.fn() }));
vi.mock("../src/lib/scanner.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/scanner.js")>()),
  hasStructuredApi: vi.fn(),
  scanCompany: vi.fn(),
  scanCompanyBrowser: vi.fn(),
}));
vi.mock("../src/lib/jd.js", () => ({
  fetchJD: vi.fn(),
  checkJdReadable: vi.fn(),
  JD_CHECK_CHARS: 3000,
}));
vi.mock("../src/lib/job-description.js", () => ({
  readJobDescription: vi.fn(),
  readListedDescriptions: vi.fn(),
}));
vi.mock("../src/lib/logger.js", () => ({
  log: { info: vi.fn(), step: vi.fn(), warn: vi.fn(), error: vi.fn(), rule: vi.fn() },
}));
vi.mock("../src/lib/postings.js", () => ({
  CLOSE_AFTER_MISSED_SCANS: 2,
  upsertPostings: vi.fn(),
  deactivatePostingsNotSeenSince: vi.fn(),
  getActivePostings: vi.fn(),
  postingCorpusStatus: vi.fn(),
  getPostingsNeedingJD: vi.fn(),
  dropCachedJDs: vi.fn(),
  dropSharedJDs: vi.fn(),
  fillPostingJDs: vi.fn(),
  markPostingJDTried: vi.fn(),
  setPostingJD: vi.fn(),
  getPostingJD: vi.fn(),
  backfillGroupKeys: vi.fn(),
  companiesWithJobs: vi.fn(),
  refreshPostingTrust: vi.fn(),
}));

const first = (fn: { mock: { invocationCallOrder: number[] } }) => fn.mock.invocationCallOrder[0]!;

describe("runGlobalScan trust pass", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(loadPortals).mockResolvedValue([
      { name: "Acme", careers_url: "https://boards.greenhouse.io/acme" },
    ]);
    vi.mocked(hasStructuredApi).mockReturnValue(true);
    vi.mocked(scanCompany).mockResolvedValue({
      company: { name: "Acme", careers_url: "https://boards.greenhouse.io/acme" },
      method: "greenhouse",
      jobs: [
        {
          company: "Acme",
          title: "Engineer",
          url: "https://boards.greenhouse.io/acme/jobs/1",
          location: "Remote",
          source: "greenhouse",
        },
      ],
      error: "",
    });
    vi.mocked(upsertPostings).mockResolvedValue(1);
    vi.mocked(deactivatePostingsNotSeenSince).mockResolvedValue(0);
    vi.mocked(getPostingsNeedingJD).mockResolvedValue([]);
    vi.mocked(dropCachedJDs).mockResolvedValue(0);
    vi.mocked(dropSharedJDs).mockResolvedValue(0);
    vi.mocked(readListedDescriptions).mockResolvedValue({ saved: 0, failedBoards: 0 });
    vi.mocked(refreshPostingTrust).mockResolvedValue({
      assessed: 7,
      changed: 2,
      backfilled: 3,
      levels: { high: 4, medium: 2, low: 1 },
    });
  });

  it("rates listings after postings are saved, closed and their descriptions cached", async () => {
    const stats = await runGlobalScan();
    expect(stats.trustAssessed).toBe(7);
    expect(first(vi.mocked(refreshPostingTrust))).toBeGreaterThan(
      first(vi.mocked(deactivatePostingsNotSeenSince)),
    );
    expect(first(vi.mocked(refreshPostingTrust))).toBeGreaterThan(
      first(vi.mocked(getPostingsNeedingJD)),
    );
    expect(first(vi.mocked(deactivatePostingsNotSeenSince))).toBeGreaterThan(
      first(vi.mocked(upsertPostings)),
    );
  });

  it("logs how the listings were rated, so the rollout shows in the scan log", async () => {
    await runGlobalScan();
    expect(log.step).toHaveBeenCalledWith(
      expect.stringContaining(
        "7 listing(s) rated (2 changed, 3 newly grouped; 4 high · 2 medium · 1 low)",
      ),
    );
  });

  it("still finishes the scan when the trust pass fails", async () => {
    // Review Focus 5
    vi.mocked(refreshPostingTrust).mockRejectedValue(new Error("connection reset"));
    await expect(runGlobalScan()).resolves.toMatchObject({
      trustAssessed: 0,
      upserted: expect.any(Number),
    });
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("trust"));
    expect(log.step).toHaveBeenCalledWith(expect.stringMatching(/0 listing\(s\) rated$/));
  });
});

describe("runGlobalScan description pass", () => {
  const BOARD = "https://boards-api.greenhouse.io/v1/boards/acme/jobs";
  const READ = { url: "https://www.acme.test/careers?gh_jid=1", source: BOARD };
  const WALLED = { url: "https://jobs.test/walled", source: "" };
  const browser = { close: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(loadPortals).mockResolvedValue([]);
    vi.mocked(upsertPostings).mockResolvedValue(0);
    vi.mocked(deactivatePostingsNotSeenSince).mockResolvedValue(0);
    vi.mocked(refreshPostingTrust).mockResolvedValue({
      assessed: 0,
      changed: 0,
      backfilled: 0,
      levels: { high: 0, medium: 0, low: 0 },
    });
    vi.mocked(dropCachedJDs).mockResolvedValue(0);
    vi.mocked(dropSharedJDs).mockResolvedValue(0);
    vi.mocked(readListedDescriptions).mockResolvedValue({ saved: 0, failedBoards: 0 });
    vi.mocked(getPostingsNeedingJD).mockResolvedValue([READ, WALLED]);
    vi.mocked(chromium.launch).mockResolvedValue(browser as never);
    vi.mocked(readJobDescription).mockImplementation(async (_browser, posting) =>
      posting.url === READ.url ? "a description" : "a robot check",
    );
    vi.mocked(checkJdReadable).mockImplementation((text) =>
      text === "a description" ? { ok: true } : { ok: false, reason: "a robot check" },
    );
  });

  it("reads each posting through its board, keeps what reads and notes what doesn't", async () => {
    const stats = await runGlobalScan();
    // The posting goes whole, so the reader knows which board to ask before opening the page.
    expect(vi.mocked(readJobDescription).mock.calls).toEqual([
      [browser, READ],
      [browser, WALLED],
    ]);
    expect(vi.mocked(setPostingJD).mock.calls).toEqual([[READ.url, "a description"]]);
    // To the back of the queue, so the next scan reads others first.
    expect(vi.mocked(markPostingJDTried).mock.calls).toEqual([[WALLED.url]]);
    expect(stats).toMatchObject({ jdFetched: 1, jdFailed: 1 });
    expect(browser.close).toHaveBeenCalledTimes(1);
  });

  it("reads what the boards list first, and only what is left one at a time", async () => {
    // Every posting without a description goes to the lists, however many there are.
    vi.mocked(getPostingsNeedingJD).mockImplementation(async (limit) =>
      limit === undefined ? [READ, WALLED] : [WALLED],
    );
    vi.mocked(readListedDescriptions).mockResolvedValue({ saved: 1, failedBoards: 0 });
    const stats = await runGlobalScan();
    expect(vi.mocked(readListedDescriptions).mock.calls).toEqual([
      [[READ, WALLED], [], fillPostingJDs],
    ]);
    expect(vi.mocked(getPostingsNeedingJD).mock.calls).toEqual([[], [300, expect.any(Date)]]);
    expect(first(vi.mocked(dropSharedJDs))).toBeLessThan(first(vi.mocked(readListedDescriptions)));
    expect(vi.mocked(readJobDescription).mock.calls).toEqual([[browser, WALLED]]);
    expect(stats).toMatchObject({ jdFetched: 1, jdFailed: 1 });
    expect(log.info).toHaveBeenCalledWith(
      "   📄 1 description(s) came with the boards' job lists.",
    );
  });

  it("leaves a page that couldn't be read alone for a week", async () => {
    // Such a page takes the longest to give up on, and would fill every scan once the rest are read.
    await runGlobalScan();
    const triedBefore = vi.mocked(getPostingsNeedingJD).mock.calls[1]?.[1];
    const days = (Date.now() - (triedBefore?.getTime() ?? 0)) / 86_400_000;
    expect(days).toBeCloseTo(7, 2);
  });

  it("says how many boards couldn't be read for their descriptions", async () => {
    vi.mocked(readListedDescriptions).mockResolvedValue({ saved: 0, failedBoards: 2 });
    await runGlobalScan();
    expect(log.warn).toHaveBeenCalledWith(
      "⚠️  2 board(s) didn't give their descriptions; the next scan asks again.",
    );
  });

  it("still reads descriptions one at a time when reading the lists fails", async () => {
    vi.mocked(readListedDescriptions).mockRejectedValue(new Error("statement timeout"));
    const stats = await runGlobalScan();
    expect(log.warn).toHaveBeenCalledWith(
      "⚠️  Reading descriptions from the boards' lists failed: statement timeout",
    );
    expect(stats).toMatchObject({ jdFetched: 1, jdFailed: 1 });
  });

  it("first forgets the cached pages that aren't descriptions", async () => {
    vi.mocked(dropCachedJDs).mockResolvedValue(3);
    vi.mocked(dropSharedJDs).mockResolvedValue(1);
    await runGlobalScan();
    expect(first(vi.mocked(dropCachedJDs))).toBeLessThan(first(vi.mocked(getPostingsNeedingJD)));
    expect(first(vi.mocked(dropSharedJDs))).toBeLessThan(first(vi.mocked(getPostingsNeedingJD)));
    const [maxChars, keep] = vi.mocked(dropCachedJDs).mock.calls[0]!;
    // Every page the check can refuse for what it says is short enough to be looked at.
    expect(maxChars).toBe(3000);
    expect(keep("a description")).toBe(true);
    expect(keep("a robot check")).toBe(false);
    expect(log.info).toHaveBeenCalledWith(
      "   🧹 Dropped 4 cached page(s) that weren't job descriptions.",
    );
  });

  it("says nothing about cached pages when none was dropped", async () => {
    await runGlobalScan();
    expect(vi.mocked(log.info).mock.calls.flat().join("\n")).not.toContain("Dropped");
  });

  it("still reads descriptions when the check of the cached ones fails", async () => {
    vi.mocked(dropCachedJDs).mockRejectedValue(new Error("statement timeout"));
    const stats = await runGlobalScan();
    expect(log.warn).toHaveBeenCalledWith(
      "⚠️  Checking the cached job descriptions failed: statement timeout",
    );
    expect(stats).toMatchObject({ jdFetched: 1, jdFailed: 1 });
  });

  it("starts no browser when every posting has its description", async () => {
    vi.mocked(getPostingsNeedingJD).mockResolvedValue([]);
    await runGlobalScan();
    expect(chromium.launch).not.toHaveBeenCalled();
  });

  it("touches nothing when asked not to read descriptions", async () => {
    await runGlobalScan({ fetchJD: false });
    expect(dropCachedJDs).not.toHaveBeenCalled();
    expect(getPostingsNeedingJD).not.toHaveBeenCalled();
    expect(readListedDescriptions).not.toHaveBeenCalled();
  });

  it("closes the browser and finishes the scan when a read throws", async () => {
    vi.mocked(readJobDescription).mockRejectedValue(new Error("browser crashed"));
    await expect(runGlobalScan()).resolves.toMatchObject({ jdFetched: 0 });
    expect(browser.close).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith("⚠️  JD prefetch pass failed: browser crashed");
  });
});

describe("runGlobalScan: a careers page whose job list didn't load", () => {
  const acme = { name: "Acme", careers_url: "https://acme.com/careers" };
  const link = (title: string, url: string) => ({
    company: "Acme",
    title,
    url,
    location: "",
    source: acme.careers_url,
  });
  const JOB = link("Platform Engineer", "https://acme.com/jobs/platform-engineer");
  const MENU = link("Turn on Job Alerts", "https://acme.com/careers/JobAlerts");
  const read = (jobs: ReturnType<typeof link>[], error = "") => ({
    company: acme,
    method: "browser" as const,
    jobs,
    error,
  });
  const scan = () => runGlobalScan({ useFallback: true, fetchJD: false });

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(loadPortals).mockResolvedValue([acme]);
    vi.mocked(hasStructuredApi).mockReturnValue(false);
    vi.mocked(chromium.launch).mockResolvedValue({ close: vi.fn() } as never);
    vi.mocked(companiesWithJobs).mockResolvedValue(new Set(["Acme"]));
    vi.mocked(upsertPostings).mockImplementation(async (jobs) => jobs.length);
    vi.mocked(deactivatePostingsNotSeenSince).mockResolvedValue(0);
    vi.mocked(refreshPostingTrust).mockRejectedValue(new Error("not needed here"));
  });

  it.each([
    ["found only menu links", read([MENU])],
    ["found nothing", read([])],
    ["failed", read([], "Timeout 25000ms exceeded")],
  ])("reads it again, patiently, when the first read %s", async (_what, first) => {
    vi.mocked(scanCompanyBrowser)
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(read([JOB]));
    const stats = await scan();
    expect(scanCompanyBrowser).toHaveBeenCalledTimes(2);
    expect(vi.mocked(scanCompanyBrowser).mock.calls[1]![2]).toEqual({ patient: true });
    expect(vi.mocked(upsertPostings).mock.calls[0]![0]).toEqual([JOB]);
    expect(vi.mocked(deactivatePostingsNotSeenSince).mock.calls[0]![1]).toEqual(["Acme"]);
    expect(stats.failed).toBe(0);
  });

  it("saves nothing and closes nothing when the list never loads, and names the company", async () => {
    vi.mocked(scanCompanyBrowser).mockResolvedValue(read([MENU]));
    const stats = await scan();
    expect(scanCompanyBrowser).toHaveBeenCalledTimes(2);
    expect(vi.mocked(upsertPostings).mock.calls[0]![0]).toEqual([]);
    expect(vi.mocked(deactivatePostingsNotSeenSince).mock.calls[0]![1]).toEqual([]);
    expect(stats.failed).toBe(1);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("Acme"));
  });

  it("reads a page once when it gave a job, or when it never had one", async () => {
    vi.mocked(scanCompanyBrowser).mockResolvedValue(read([MENU, JOB]));
    await scan();
    expect(scanCompanyBrowser).toHaveBeenCalledTimes(1);
    vi.mocked(scanCompanyBrowser).mockClear();
    vi.mocked(companiesWithJobs).mockResolvedValue(new Set());
    vi.mocked(scanCompanyBrowser).mockResolvedValue(read([MENU]));
    await scan();
    expect(scanCompanyBrowser).toHaveBeenCalledTimes(1);
  });
});

describe("runGlobalScan: boards and careers pages", () => {
  const board = (name: string) => ({ name, careers_url: `https://jobs.lever.co/${name}` });
  const page = (name: string) => ({ name, careers_url: `https://${name}.test/careers` });
  const job = (company: string) => ({
    company,
    title: "Engineer",
    url: `https://jobs.test/${company}/1`,
    location: "",
    source: "",
  });
  const good = (company: { name: string }) => ({
    company: company as never,
    method: "lever" as const,
    jobs: [job(company.name)],
    error: "",
  });
  const failed = (company: { name: string }, method: "lever" | "workday", status?: number) => ({
    company: company as never,
    method,
    jobs: [],
    error: "failed",
    ...(status !== undefined && { status }),
  });
  const scan = () => runGlobalScan({ useFallback: true, fetchJD: false });
  const opened = () => vi.mocked(scanCompanyBrowser).mock.calls.map(([, c]) => c.name);
  const asked = () => vi.mocked(scanCompany).mock.calls.map(([c]) => c.name);
  const close = vi.fn();

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(hasStructuredApi).mockImplementation((c) => /lever/.test(c.careers_url ?? ""));
    vi.mocked(chromium.launch).mockResolvedValue({ close } as never);
    vi.mocked(companiesWithJobs).mockResolvedValue(new Set());
    vi.mocked(upsertPostings).mockImplementation(async (jobs) => jobs.length);
    vi.mocked(deactivatePostingsNotSeenSince).mockResolvedValue(0);
    vi.mocked(refreshPostingTrust).mockRejectedValue(new Error("not needed here"));
    vi.mocked(scanCompany).mockImplementation(async (c) => good(c));
    vi.mocked(scanCompanyBrowser).mockImplementation(async (_b, c) => ({
      ...good(c),
      method: "browser",
    }));
  });

  it("opens the careers pages while the boards are still being read", async () => {
    vi.mocked(loadPortals).mockResolvedValue([board("slow"), page("acme")]);
    let pageOpened = () => {};
    const whenPageOpened = new Promise<void>((resolve) => (pageOpened = resolve));
    // The board answers only once the page was opened: one after the other would never finish.
    vi.mocked(scanCompany).mockImplementation(async (c) => {
      await whenPageOpened;
      return good(c);
    });
    vi.mocked(scanCompanyBrowser).mockImplementation(async (_b, c) => {
      pageOpened();
      return { ...good(c), method: "browser" };
    });
    const stats = await scan();
    expect(stats).toMatchObject({ structuredOk: 1, fetched: 2, failed: 0 });
    expect(chromium.launch).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("asks a failed board once more before it opens its page", async () => {
    vi.mocked(loadPortals).mockResolvedValue(["busy", "down"].map(board));
    vi.mocked(scanCompany)
      .mockImplementationOnce(async (c) => failed(c, "lever", 429))
      .mockImplementationOnce(async (c) => failed(c, "lever"))
      .mockImplementation(async (c) => (c.name === "busy" ? good(c) : failed(c, "lever")));
    const stats = await scan();
    expect(asked().toSorted()).toEqual(["busy", "busy", "down", "down"]);
    expect(opened()).toEqual(["down"]);
    // Read in full the second time, so its missing jobs count as gone; "down" says nothing.
    expect(vi.mocked(deactivatePostingsNotSeenSince).mock.calls[0]![1]).toEqual(["busy"]);
    expect(stats).toMatchObject({ structuredOk: 1, failed: 1 });
  });

  it("doesn't ask a board that isn't there again, and opens its page", async () => {
    vi.mocked(loadPortals).mockResolvedValue([board("moved")]);
    vi.mocked(scanCompany).mockImplementation(async (c) => failed(c, "lever", 404));
    await scan();
    expect(asked()).toEqual(["moved"]);
    expect(opened()).toEqual(["moved"]);
  });

  it("leaves a Workday board that refused alone: not asked again, no page opened", async () => {
    vi.mocked(loadPortals).mockResolvedValue([board("refused")]);
    vi.mocked(scanCompany).mockImplementation(async (c) => failed(c, "workday", 429));
    const stats = await scan();
    expect(asked()).toEqual(["refused"]);
    expect(opened()).toEqual([]);
    expect(chromium.launch).not.toHaveBeenCalled();
    expect(vi.mocked(deactivatePostingsNotSeenSince).mock.calls[0]![1]).toEqual([]);
    expect(stats.failed).toBe(1);
  });

  it("opens pages without their pictures", async () => {
    vi.mocked(loadPortals).mockResolvedValue([page("acme")]);
    await scan();
    expect(vi.mocked(chromium.launch).mock.calls[0]![0]).toMatchObject({
      args: ["--blink-settings=imagesEnabled=false"],
    });
  });
});
