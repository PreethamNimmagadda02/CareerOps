import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The scan checks each new link once: to see that the job is still open, and to keep its
// description so scoring can put the best fits first. The job's board is asked, and its page is
// opened when the board can't say. No browser, network or database here.
const m = vi.hoisted(() => ({
  askBoard: vi.fn(),
  canAskBoard: vi.fn(),
  launch: vi.fn(),
  close: vi.fn(),
  visitJobPage: vi.fn(),
  fillPostingJD: vi.fn(),
}));
vi.mock("playwright", () => ({ chromium: { launch: m.launch } }));
vi.mock("../src/lib/jd.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/jd.js")>()),
  visitJobPage: m.visitJobPage,
}));
vi.mock("../src/lib/job-opening.js", () => ({
  askBoard: m.askBoard,
  canAskBoard: m.canAskBoard,
}));
vi.mock("../src/lib/postings.js", () => ({ fillPostingJD: m.fillPostingJD }));

import { validateJobUrls } from "../src/lib/url-validator.js";
import type { RelevantJob } from "../src/types.js";

const JD =
  "Backend Engineer. What you will do: own the payments API end to end and mentor two engineers. " +
  "Requirements: 5+ years of experience with Go and Postgres, and strong skills in distributed " +
  "systems. Benefits: health, dental and a yearly learning budget.";
const open = { status: 200, wholeText: `Menu\n${JD}\nFooter`, jd: JD };
const url = (id: string) => `https://jobs.test/${id}`;

let lines: string[];

/** `validateJobUrls`, with the time its requests are spaced by passing at once. */
async function check(jobs: object[], concurrency?: number): Promise<RelevantJob[]> {
  const work = validateJobUrls(jobs as RelevantJob[], concurrency);
  work.catch(() => {}); // the caller sees it: the time has to pass first
  await vi.runAllTimersAsync();
  return work;
}

/** Which of the pages, by id, are kept when a scan checks them. */
async function kept(
  pages: Record<string, object>,
  answers: Record<string, object> = {},
): Promise<string[]> {
  const answerTo = new Map(Object.entries(answers).map(([id, answer]) => [url(id), answer]));
  m.askBoard.mockImplementation(async (job: { url: string }) => answerTo.get(job.url) ?? null);
  const byUrl = new Map(Object.entries(pages).map(([id, page]) => [url(id), page]));
  m.visitJobPage.mockImplementation(async (_browser: unknown, link: string) => byUrl.get(link));
  const jobs = Object.keys({ ...answers, ...pages }).map((id) => ({
    company: "Acme",
    title: id,
    url: url(id),
  }));
  const valid = await check(jobs, 2);
  return valid.map((job) => job.title);
}
const stored = () => m.fillPostingJD.mock.calls.map(([link]) => link);

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  m.launch.mockResolvedValue({ close: m.close });
  m.askBoard.mockResolvedValue(null);
  m.canAskBoard.mockReturnValue(true);
  m.fillPostingJD.mockResolvedValue(undefined);
  lines = [];
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    lines.push(...String(chunk).split("\n").slice(0, -1));
    return true;
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("validateJobUrls", () => {
  it("keeps an open job and stores the description from the same visit", async () => {
    expect(await kept({ a: open })).toEqual(["a"]);
    expect(m.fillPostingJD).toHaveBeenCalledWith(url("a"), JD);
    expect(m.visitJobPage).toHaveBeenCalledTimes(1);
  });

  it("drops a job whose page is gone or says it is closed, and stores nothing for it", async () => {
    const pages = {
      gone: { ...open, status: 404 },
      closed: { ...open, wholeText: `This position has been filled.\n${JD}` },
      dead: { status: null, wholeText: "", jd: "(JD fetch failed: net::ERR_NAME_NOT_RESOLVED)" },
      a: open,
    };
    expect(await kept(pages)).toEqual(["a"]);
    expect(stored()).toEqual([url("a")]);
  });

  // Greenhouse shows the board's other jobs under such a line; SmartRecruiters keeps the job's text.
  it.each([
    "The job you are looking for is no longer open.",
    "This job has expired\nSorry, this job has expired",
  ])("drops a job whose page says: %s", async (notice) => {
    expect(await kept({ a: { ...open, wholeText: `${notice}\n${JD}` } })).toEqual([]);
  });

  it("keeps a job behind a bot check or a sign-in, without storing that page as its description", async () => {
    const wall =
      "Sign in to continue. Create an account or log in to see this page. Forgot your password? " +
      "Join now to view more jobs from this company. Sign in with your email address, or join now.";
    const pages = {
      bot: { status: 403, wholeText: "Just a moment...", jd: "Just a moment..." },
      wall: { status: 200, wholeText: wall, jd: wall },
      // The page itself loaded, but something on it came from a private address.
      blocked: {
        ...open,
        jd: "(JD fetch failed: the page tried to reach a private network address)",
      },
    };
    expect(await kept(pages)).toEqual(["bot", "wall", "blocked"]);
    expect(stored()).toEqual([]);
  });

  it.each([429, 500, 503])(
    "keeps a job whose page answers %i, which isn't about the job",
    async (status) => {
      const page = { status, wholeText: "Try again later", jd: "Try again later" };
      expect(await kept({ a: page })).toEqual(["a"]);
      expect(stored()).toEqual([]);
    },
  );

  it("keeps the job when its description can't be stored", async () => {
    m.fillPostingJD.mockRejectedValue(new Error("db down"));
    expect(await kept({ a: open })).toEqual(["a"]);
  });

  it("reports each opening as it is checked, for the progress bar", async () => {
    await kept({ a: open, b: { ...open, status: 410 } });
    expect(lines.filter((line) => line.includes("Progress"))).toEqual([
      "   📊 Progress: 1/2 openings checked",
      "   📊 Progress: 2/2 openings checked",
    ]);
  });

  it("opens no browser for no jobs, and closes it when a check fails", async () => {
    expect(await validateJobUrls([])).toEqual([]);
    expect(m.launch).not.toHaveBeenCalled();
    m.visitJobPage.mockRejectedValue(new Error("browser crashed"));
    const job = { company: "Acme", title: "a", url: url("a") };
    await expect(check([job])).rejects.toThrow("crashed");
    expect(m.close).toHaveBeenCalledTimes(1);
  });

  it("takes the board's word for a job, without opening a browser", async () => {
    const answers = {
      a: { open: true, description: JD },
      gone: { open: false, description: null },
      b: { open: true, description: null },
    };
    expect(await kept({}, answers)).toEqual(["a", "b"]);
    expect(stored()).toEqual([url("a")]);
    expect(m.launch).not.toHaveBeenCalled();
    expect(lines.filter((line) => line.includes("Closed"))).toEqual([
      "   ❌ Closed: Acme - gone (its job board no longer has it)",
    ]);
  });

  it("opens only the pages of jobs whose board can't say, keeping the jobs' order", async () => {
    const answers = { a: { open: true, description: JD }, z: { open: true, description: null } };
    const pages = { m: open, n: { ...open, status: 404 } };
    expect((await kept(pages, answers)).sort()).toEqual(["a", "m", "z"]);
    expect(m.visitJobPage.mock.calls.map(([, link]) => link)).toEqual([url("m"), url("n")]);
    expect(m.askBoard).toHaveBeenCalledTimes(4);
  });

  it("keeps the order the jobs came in, whichever way each was checked", async () => {
    m.askBoard.mockImplementation(async (job: { url: string }) =>
      job.url === url("b") ? { open: true, description: null } : null,
    );
    m.visitJobPage.mockResolvedValue(open);
    const jobs = ["a", "b", "c"].map((id) => ({ company: "Acme", title: id, url: url(id) }));
    const valid = await check(jobs, 2);
    expect(valid.map((job) => job.title)).toEqual(["a", "b", "c"]);
  });

  it("counts both ways of checking in one progress", async () => {
    await kept({ m: open }, { a: { open: true, description: JD } });
    expect(lines.filter((line) => line.includes("Progress"))).toEqual([
      "   📊 Progress: 1/2 openings checked",
      "   📊 Progress: 2/2 openings checked",
    ]);
  });

  it("stores no board text that doesn't read as a description", async () => {
    expect(await kept({}, { a: { open: true, description: "Engineer" } })).toEqual(["a"]);
    expect(stored()).toEqual([]);
  });

  it("asks boards slowly enough: no more than 10 jobs in any second", async () => {
    const asked: number[] = [];
    m.askBoard.mockImplementation(async () => {
      asked.push(Date.now());
      return { open: true, description: null };
    });
    const jobs = Array.from({ length: 30 }, (_, i) => ({ title: `${i}`, url: url(`${i}`) }));
    await check(jobs);
    const busiest = asked.map((from) => asked.filter((t) => t >= from && t < from + 1000).length);
    expect(Math.max(...busiest)).toBeLessThanOrEqual(10);
  });

  it("goes straight to the page of a job whose board can't be asked", async () => {
    m.canAskBoard.mockReturnValue(false);
    expect(await kept({ a: open })).toEqual(["a"]);
    expect(m.askBoard).not.toHaveBeenCalled();
  });
});
