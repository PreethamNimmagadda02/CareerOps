import { beforeEach, describe, expect, it, vi } from "vitest";

import { runGlobalScan } from "../src/lib/global-scan.js";
import { log } from "../src/lib/logger.js";
import { loadPortals } from "../src/lib/portals-db.js";
import {
  deactivatePostingsNotSeenSince,
  getPostingsNeedingJD,
  refreshPostingTrust,
  upsertPostings,
} from "../src/lib/postings.js";
import { hasStructuredApi, scanCompany } from "../src/lib/scanner.js";

vi.mock("playwright", () => ({ chromium: { launch: vi.fn() } }));
vi.mock("../src/lib/portals-db.js", () => ({ loadPortals: vi.fn() }));
vi.mock("../src/lib/scanner.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/scanner.js")>()),
  hasStructuredApi: vi.fn(),
  scanCompany: vi.fn(),
}));
vi.mock("../src/lib/jd.js", () => ({ fetchJD: vi.fn(), checkJdReadable: vi.fn() }));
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
  setPostingJD: vi.fn(),
  getPostingJD: vi.fn(),
  backfillGroupKeys: vi.fn(),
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
