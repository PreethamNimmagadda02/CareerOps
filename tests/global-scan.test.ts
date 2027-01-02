import { beforeEach, describe, expect, it, vi } from "vitest";

import { setTimeout as sleep } from "node:timers/promises";

import { chromium } from "playwright";

import { runGlobalScan } from "../src/lib/global-scan.js";
import { checkJdReadable } from "../src/lib/jd.js";
import {
  boardDescription,
  boardGivesDescription,
  readJobDescription,
  readListedDescriptions,
} from "../src/lib/job-description.js";
import { askBoard, canAskBoard } from "../src/lib/job-opening.js";
import { log } from "../src/lib/logger.js";
import { loadPortals } from "../src/lib/portals-db.js";
import {
  closeUnconfirmedPostings,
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

vi.mock("node:timers/promises", () => ({ setTimeout: vi.fn(async () => undefined) }));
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
  boardDescription: vi.fn(),
  boardGivesDescription: vi.fn(),
  readJobDescription: vi.fn(),
  readListedDescriptions: vi.fn(),
}));
vi.mock("../src/lib/job-opening.js", () => ({ askBoard: vi.fn(), canAskBoard: vi.fn() }));
vi.mock("../src/lib/logger.js", () => ({
  log: { info: vi.fn(), step: vi.fn(), warn: vi.fn(), error: vi.fn(), rule: vi.fn() },
}));
vi.mock("../src/lib/postings.js", () => ({
  CLOSE_AFTER_MISSED_SCANS: 2,
  upsertPostings: vi.fn(),
  deactivatePostingsNotSeenSince: vi.fn(),
  closeUnconfirmedPostings: vi.fn(),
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
    vi.mocked(closeUnconfirmedPostings).mockResolvedValue({ closed: 0, stillOpen: 0 });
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
  const PAGE = { url: "https://jobs.test/page", source: "https://jobs.test/careers" };
  const browser = { close: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(loadPortals).mockResolvedValue([]);
    vi.mocked(upsertPostings).mockResolvedValue(0);
    vi.mocked(deactivatePostingsNotSeenSince).mockResolvedValue(0);
    vi.mocked(closeUnconfirmedPostings).mockResolvedValue({ closed: 0, stillOpen: 0 });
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
    vi.mocked(boardGivesDescription).mockImplementation(({ source }) => source === BOARD);
    vi.mocked(boardDescription).mockResolvedValue("a description");
    vi.mocked(readJobDescription).mockImplementation(async (_browser, posting) =>
      posting.url === PAGE.url ? "a description" : "a robot check",
    );
    vi.mocked(checkJdReadable).mockImplementation((text) =>
      text === "a description" ? { ok: true } : { ok: false, reason: "a robot check" },
    );
  });

  it("asks the board where it gives the text, and opens a page only for the rest", async () => {
    vi.mocked(getPostingsNeedingJD).mockResolvedValue([READ, WALLED, PAGE]);
    const stats = await runGlobalScan();
    expect(vi.mocked(boardDescription).mock.calls).toEqual([[READ]]);
    expect(vi.mocked(readJobDescription).mock.calls.map(([, posting]) => posting)).toEqual([
      WALLED,
      PAGE,
    ]);
    expect(await vi.mocked(readJobDescription).mock.calls[0]?.[0]()).toBe(browser);
    expect(vi.mocked(setPostingJD).mock.calls).toEqual(
      expect.arrayContaining([
        [READ.url, "a description"],
        [PAGE.url, "a description"],
      ]),
    );
    // To the back of the queue, so the next scan reads others first.
    expect(vi.mocked(markPostingJDTried).mock.calls).toEqual([[WALLED.url]]);
    expect(stats).toMatchObject({ jdFetched: 2, jdFailed: 1 });
    expect(browser.close).toHaveBeenCalledTimes(1);
    expect(log.info).toHaveBeenCalledWith(
      "   📄 1 of 1 description(s) read from boards, 1 of 2 from pages.",
    );
  });

  it("reads many from boards and few pages, each the first in the queue", async () => {
    const boards = Array.from({ length: 1005 }, (_, i) => ({ url: `b${i}`, source: BOARD }));
    const pages = Array.from({ length: 105 }, (_, i) => ({ url: `p${i}`, source: "" }));
    vi.mocked(getPostingsNeedingJD).mockResolvedValue([...pages, ...boards]);
    await runGlobalScan();
    expect(vi.mocked(boardDescription).mock.calls.map(([p]) => p)).toEqual(boards.slice(0, 1000));
    expect(vi.mocked(readJobDescription).mock.calls.map(([, p]) => p)).toEqual(pages.slice(0, 100));
  });

  it("takes both limits from its options", async () => {
    vi.mocked(getPostingsNeedingJD).mockResolvedValue([READ, READ, READ, PAGE, PAGE, PAGE]);
    await runGlobalScan({ jdBoardLimit: 2, jdLimit: 1 });
    expect(boardDescription).toHaveBeenCalledTimes(2);
    expect(readJobDescription).toHaveBeenCalledTimes(1);
  });

  it("asks boards at most 3 at a time, and each for no less than 0.4 s", async () => {
    // At most 7.5 requests a second: SmartRecruiters allows 10.
    let open = 0;
    let most = 0;
    vi.mocked(getPostingsNeedingJD).mockResolvedValue(Array.from({ length: 9 }, () => READ));
    vi.mocked(boardDescription).mockImplementation(async () => {
      most = Math.max(most, ++open);
      await new Promise((resolve) => setImmediate(resolve));
      open -= 1;
      return "a description";
    });
    await runGlobalScan();
    expect(most).toBe(3);
    expect(vi.mocked(sleep).mock.calls).toEqual(Array.from({ length: 9 }, () => [400]));
  });

  it("opens the first page only once every board has answered", async () => {
    // The pages take the whole of production's one processor: requests beside them time out.
    vi.mocked(getPostingsNeedingJD).mockResolvedValue([PAGE, READ, READ]);
    let answered = 0;
    vi.mocked(boardDescription).mockImplementation(async () => {
      await new Promise((resolve) => setImmediate(resolve));
      answered += 1;
      return "a description";
    });
    let answeredAtLaunch = -1;
    vi.mocked(chromium.launch).mockImplementation(async () => {
      answeredAtLaunch = answered;
      return browser as never;
    });
    await expect(runGlobalScan()).resolves.toMatchObject({ jdFetched: 3 });
    expect(answeredAtLaunch).toBe(2);
  });

  it.each([null, "a robot check"])(
    "puts a posting whose board gave %j at the back of the queue, without opening its page",
    async (answer) => {
      vi.mocked(getPostingsNeedingJD).mockResolvedValue([READ]);
      vi.mocked(boardDescription).mockResolvedValue(answer);
      const stats = await runGlobalScan();
      expect(vi.mocked(markPostingJDTried).mock.calls).toEqual([[READ.url]]);
      expect(setPostingJD).not.toHaveBeenCalled();
      expect(chromium.launch).not.toHaveBeenCalled();
      expect(stats).toMatchObject({ jdFetched: 0, jdFailed: 1 });
    },
  );

  it("reads what the boards list first, and only what is left one at a time", async () => {
    // Every posting without a description goes to the lists, however many there are.
    vi.mocked(getPostingsNeedingJD).mockImplementation(async (triedBefore) =>
      triedBefore === undefined ? [READ, WALLED] : [WALLED],
    );
    vi.mocked(readListedDescriptions).mockResolvedValue({ saved: 1, failedBoards: 0 });
    const stats = await runGlobalScan();
    expect(vi.mocked(readListedDescriptions).mock.calls).toEqual([
      [[READ, WALLED], [], fillPostingJDs],
    ]);
    expect(vi.mocked(getPostingsNeedingJD).mock.calls).toEqual([[], [expect.any(Date)]]);
    expect(first(vi.mocked(dropSharedJDs))).toBeLessThan(first(vi.mocked(readListedDescriptions)));
    expect(vi.mocked(readJobDescription).mock.calls.map(([, posting]) => posting)).toEqual([
      WALLED,
    ]);
    expect(stats).toMatchObject({ jdFetched: 1, jdFailed: 1 });
    expect(log.info).toHaveBeenCalledWith(
      "   📄 1 description(s) came with the boards' job lists.",
    );
  });

  it("leaves a page that couldn't be read alone for a week", async () => {
    // Such a page takes the longest to give up on, and would fill every scan once the rest are read.
    await runGlobalScan();
    const triedBefore = vi.mocked(getPostingsNeedingJD).mock.calls[1]?.[0];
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

  it("goes on with the rest when a posting can't be read or saved", async () => {
    // One slow database connection used to end the whole pass.
    const lost = { url: "https://jobs.test/lost", source: "" };
    const lostToo = { url: "https://www.acme.test/careers?gh_jid=2", source: BOARD };
    vi.mocked(getPostingsNeedingJD).mockResolvedValue([lostToo, READ, lost, PAGE]);
    vi.mocked(readJobDescription).mockResolvedValue("a description");
    vi.mocked(setPostingJD).mockImplementation(async (url) => {
      if (url === lost.url || url === lostToo.url) throw new Error("connection timeout");
    });
    await expect(runGlobalScan()).resolves.toMatchObject({ jdFetched: 2, jdFailed: 2 });
    // Not marked as tried: nothing is wrong with the posting, so the next scan takes it first.
    expect(markPostingJDTried).not.toHaveBeenCalled();
    expect(browser.close).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith(
      "⚠️  1 description(s) from boards couldn't be read or saved: connection timeout",
    );
    expect(log.warn).toHaveBeenCalledWith(
      "⚠️  1 description(s) from pages couldn't be read or saved: connection timeout",
    );
  });

  it("finishes the scan, and keeps what the boards gave, when no browser starts", async () => {
    vi.mocked(chromium.launch).mockRejectedValue(new Error("no browser"));
    await expect(runGlobalScan()).resolves.toMatchObject({ jdFetched: 1 });
    expect(log.warn).toHaveBeenCalledWith("⚠️  Reading descriptions from pages failed: no browser");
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
    vi.mocked(closeUnconfirmedPostings).mockResolvedValue({ closed: 0, stillOpen: 0 });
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
    vi.mocked(closeUnconfirmedPostings).mockResolvedValue({ closed: 0, stillOpen: 0 });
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

describe("runGlobalScan: postings no scan has confirmed for a day", () => {
  const acme = { name: "Acme", careers_url: "https://boards.greenhouse.io/acme" };
  const scan = (opts: { limitPortals?: number } = {}) => runGlobalScan({ fetchJD: false, ...opts });

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(loadPortals).mockResolvedValue([acme]);
    vi.mocked(hasStructuredApi).mockReturnValue(true);
    vi.mocked(scanCompany).mockResolvedValue({
      company: acme,
      method: "greenhouse",
      jobs: [],
      error: "",
    });
    vi.mocked(upsertPostings).mockResolvedValue(0);
    vi.mocked(deactivatePostingsNotSeenSince).mockResolvedValue(2);
    vi.mocked(closeUnconfirmedPostings).mockResolvedValue({ closed: 5, stillOpen: 3 });
    vi.mocked(refreshPostingTrust).mockRejectedValue(new Error("not needed here"));
  });

  it("closes them once this scan's postings are saved, measured from the scan's start", async () => {
    const stats = await scan();

    const startedAt = vi.mocked(upsertPostings).mock.calls[0]![1];
    expect(vi.mocked(closeUnconfirmedPostings).mock.calls).toEqual([
      [startedAt, expect.any(Function)],
    ]);
    expect(first(vi.mocked(closeUnconfirmedPostings))).toBeGreaterThan(
      first(vi.mocked(upsertPostings)),
    );
    expect(stats).toMatchObject({ deactivated: 2, unconfirmed: 5, confirmed: 3 });
  });

  it("names them in the scan log apart from the retired ones and the ones kept", async () => {
    await scan();

    expect(log.step).toHaveBeenCalledWith(
      expect.stringContaining(
        "2 retired, 5 closed unconfirmed for a day, 3 kept as their board still has them",
      ),
    );
  });

  it("leaves them alone on a capped scan, which reads only some of the boards", async () => {
    const stats = await scan({ limitPortals: 1 });

    expect(closeUnconfirmedPostings).not.toHaveBeenCalled();
    expect(stats).toMatchObject({ unconfirmed: 0, confirmed: 0 });
  });

  it("warns, and counts none, when the scan listed too little for any to be closed", async () => {
    vi.mocked(closeUnconfirmedPostings).mockResolvedValue(null);

    const stats = await scan();

    expect(stats).toMatchObject({ unconfirmed: 0, confirmed: 0 });
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("less than half"));
  });

  describe("asking their boards first", () => {
    const posting = (url: string, company = "Acme") => ({
      url,
      company,
      source: "https://board.test/acme",
    });
    /** Ask as the scan does, by running what it hands to `closeUnconfirmedPostings`. */
    const ask = async (postings: ReturnType<typeof posting>[]) => {
      await scan();
      return vi.mocked(closeUnconfirmedPostings).mock.calls[0]![1](postings);
    };

    beforeEach(() => {
      vi.mocked(canAskBoard).mockReturnValue(true);
      vi.mocked(askBoard).mockResolvedValue({ open: true, description: null });
    });

    it("tells apart the open jobs, the closed ones and the boards that didn't answer", async () => {
      vi.mocked(askBoard).mockImplementation(async ({ url }) =>
        url === "silent" ? null : { open: url === "open", description: null },
      );

      expect(await ask([posting("open"), posting("gone"), posting("silent")])).toEqual({
        open: ["open"],
        unanswered: ["silent"],
      });
    });

    it("doesn't wait for an answer from a board that can't be asked", async () => {
      vi.mocked(canAskBoard).mockImplementation(({ url }) => url !== "workday");

      expect(await ask([posting("workday")])).toEqual({ open: [], unanswered: [] });
      expect(askBoard).not.toHaveBeenCalled();
    });

    it("doesn't ask for an employer that is switched off, so its jobs close", async () => {
      vi.mocked(loadPortals).mockResolvedValue([
        acme,
        { name: "Off", careers_url: "https://boards.greenhouse.io/off", enabled: "false" },
      ]);

      expect(await ask([posting("a", "Off"), posting("b", "Removed")])).toEqual({
        open: [],
        unanswered: [],
      });
      expect(askBoard).not.toHaveBeenCalled();
    });

    it("asks about 1,000 jobs at most, the first ones, and leaves the rest unanswered", async () => {
      const urls = Array.from({ length: 1_002 }, (_, i) => `job-${i}`);

      const answers = await ask(urls.map((url) => posting(url)));

      expect(answers.open).toHaveLength(1_000);
      expect(answers.unanswered).toEqual(["job-1000", "job-1001"]);
    });

    it("asks at most 3 at a time, and each for no less than 0.4 s", async () => {
      // At most 7.5 requests a second: SmartRecruiters allows 10.
      let now = 0;
      let most = 0;
      vi.mocked(askBoard).mockImplementation(async () => {
        most = Math.max(most, (now += 1));
        await new Promise((resolve) => setImmediate(resolve));
        now -= 1;
        return { open: true, description: null };
      });

      await ask(["a", "b", "c", "d", "e", "f", "g"].map((url) => posting(url)));

      expect(most).toBe(3);
      expect(vi.mocked(sleep).mock.calls).toEqual(Array.from({ length: 7 }, () => [400]));
    });
  });
});
