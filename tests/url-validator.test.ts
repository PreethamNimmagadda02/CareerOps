import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The scan opens each new link once: to see that the job is still open, and to keep its
// description so scoring can put the best fits first. No browser, network or database here.
const m = vi.hoisted(() => ({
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

/** Which of the pages, by id, are kept when a scan checks them. */
async function kept(pages: Record<string, object>): Promise<string[]> {
  const byUrl = new Map(Object.entries(pages).map(([id, page]) => [url(id), page]));
  m.visitJobPage.mockImplementation(async (_browser: unknown, link: string) => byUrl.get(link));
  const jobs = Object.keys(pages).map((id) => ({ company: "Acme", title: id, url: url(id) }));
  const valid = await validateJobUrls(jobs as unknown as RelevantJob[], 2);
  return valid.map((job) => job.title);
}
const stored = () => m.fillPostingJD.mock.calls.map(([link]) => link);

beforeEach(() => {
  vi.resetAllMocks();
  m.launch.mockResolvedValue({ close: m.close });
  m.fillPostingJD.mockResolvedValue(undefined);
  lines = [];
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    lines.push(...String(chunk).split("\n").slice(0, -1));
    return true;
  });
});
afterEach(() => vi.restoreAllMocks());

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
    const job = { company: "Acme", title: "a", url: url("a") } as unknown as RelevantJob;
    await expect(validateJobUrls([job])).rejects.toThrow("crashed");
    expect(m.close).toHaveBeenCalledTimes(1);
  });
});
