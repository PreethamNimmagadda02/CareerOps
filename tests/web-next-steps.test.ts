import { describe, expect, it } from "vitest";

import { MAX_NEXT_STEPS, nextSteps } from "../web/lib/next-steps.ts";
import { POINTS } from "../web/lib/progress.ts";
import type { Application } from "../web/lib/types.ts";

const NOW = new Date("2026-12-23T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();

let nextNum = 0;

/** A scored job nobody has applied to yet; each test changes only what it is about. */
function job(o: Partial<Application> = {}): Application {
  nextNum += 1;
  return {
    num: `job-${nextNum}`,
    date: "2026-12-20",
    company: "Northwind",
    role: "Backend Engineer",
    scoreRaw: "4.2/5",
    score: 4.2,
    status: "Evaluated",
    normStatus: "evaluated",
    hasPdf: false,
    tailorStatus: null,
    tailoredPdf: false,
    reportNumber: null,
    reportPath: null,
    reportUrl: null,
    jobUrl: "https://jobs.example.com/1",
    location: null,
    notes: null,
    manual: false,
    jdError: null,
    appliedAt: null,
    lastFollowUpAt: null,
    postingClosedAt: null,
    trustLevel: null,
    trustReasons: [],
    postingPostedAt: null,
    postingFirstSeenAt: null,
    eligibility: null,
    recommendation: "APPLY_NOW",
    ...o,
  } as Application;
}

/** A job applied to `days` ago and not heard from since. */
const applied = (days: number, o: Partial<Application> = {}) =>
  job({ status: "Applied", normStatus: "applied", appliedAt: daysAgo(days), ...o });

describe("nextSteps", () => {
  it("has nothing to suggest for an empty list", () => {
    expect(nextSteps([], NOW)).toEqual([]);
  });

  it("puts a follow-up that is due first, saying how long the wait has been", () => {
    const waiting = applied(8, { company: "Kestrel" });

    const [step] = nextSteps([waiting], NOW);

    expect(step).toEqual({
      id: `follow_up:${waiting.num}`,
      kind: "follow_up",
      app: waiting.num,
      title: "Follow up with Kestrel",
      detail: "No reply in 8 days.",
      points: POINTS.followUp,
    });
  });

  it("names the longest wait and counts the others that are due", () => {
    const longest = applied(12, { company: "Longest" });
    const two = nextSteps([applied(8), longest], NOW);
    expect(two[0]).toMatchObject({
      app: longest.num,
      detail: "No reply in 12 days. 1 more is due.",
    });

    const three = nextSteps([applied(8), longest, applied(9)], NOW);
    expect(three[0]).toMatchObject({
      app: longest.num,
      detail: "No reply in 12 days. 2 more are due.",
    });
  });

  it("asks for no follow-up before a week has passed, or once the posting is gone", () => {
    const steps = nextSteps([applied(3), applied(9, { postingClosedAt: daysAgo(1) })], NOW);

    expect(steps.filter((s) => s.kind === "follow_up")).toEqual([]);
  });

  it("suggests tailoring for the best open match that has no tailored résumé yet", () => {
    const best = job({ company: "Best", role: "Staff Engineer", score: 4.8, tailoredPdf: true });
    const second = job({ company: "Second", role: "Platform Engineer", score: 4.5 });
    const third = job({ company: "Third", score: 4.1 });

    const step = nextSteps([third, second, best], NOW).find((s) => s.kind === "tailor");

    expect(step).toEqual({
      id: `tailor:${second.num}`,
      kind: "tailor",
      app: second.num,
      title: "Tailor your résumé for Second",
      detail: "Platform Engineer",
      points: POINTS.tailored,
    });
  });

  it("doesn't suggest tailoring where a résumé is already made or being made", () => {
    const apps = ["drafting", "rendering", "ready"].map((tailorStatus) => job({ tailorStatus }));

    expect(nextSteps(apps, NOW).filter((s) => s.kind === "tailor")).toEqual([]);
  });

  it("offers tailoring again after an attempt that failed", () => {
    const failed = job({ tailorStatus: "failed" });

    expect(nextSteps([failed], NOW).map((s) => s.id)).toContain(`tailor:${failed.num}`);
  });

  it("suggests applying to the best open strong match, with its score", () => {
    const strong = job({ company: "Strong", role: "Data Engineer", score: 4.6, scoreRaw: "4.6/5" });
    const weaker = job({ company: "Weaker", score: 4.0 });

    const step = nextSteps([weaker, strong], NOW).find((s) => s.kind === "apply");

    expect(step).toEqual({
      id: `apply:${strong.num}`,
      kind: "apply",
      app: strong.num,
      title: "Apply to Strong",
      detail: "Data Engineer · scored 4.6 of 5",
      points: POINTS.application,
    });
  });

  it("goes by the verdict when there is one, and by a score of 4 or more when there isn't", () => {
    // A high score with a cautious verdict is not a strong match; the verdict wins.
    const cautious = job({ score: 4.9, recommendation: "MONITOR" });
    expect(nextSteps([cautious], NOW)).toEqual([]);

    const tweaks = job({ score: 3.6, recommendation: "APPLY_WITH_TWEAKS" });
    expect(nextSteps([tweaks], NOW).map((s) => s.kind)).toEqual(["tailor"]);

    const unjudged = job({ score: 4.0, recommendation: null });
    expect(nextSteps([unjudged], NOW).map((s) => s.kind)).toEqual(["tailor", "apply"]);

    const unjudgedLow = job({ score: 3.9, recommendation: null });
    expect(nextSteps([unjudgedLow], NOW)).toEqual([]);
  });

  it("leaves out jobs that aren't open to apply to", () => {
    const apps = [
      job({ score: null, scoreRaw: "N/A" }),
      job({ postingClosedAt: daysAgo(2) }),
      job({ trustLevel: "low" }),
      job({ eligibility: { status: "blocked", reasons: [], sponsorHistory: null } as never }),
      job({ status: "Applied", normStatus: "applied", appliedAt: daysAgo(1) }),
      job({ status: "Discarded", normStatus: "discarded" }),
    ];

    expect(nextSteps(apps, NOW)).toEqual([]);
  });

  it("orders the steps follow-up, tailor, apply, and never shows more than three", () => {
    const steps = nextSteps([job(), applied(10), job({ score: 4.9 }), applied(9)], NOW);

    expect(steps.map((s) => s.kind)).toEqual(["follow_up", "tailor", "apply"]);
    expect(steps.length).toBeLessThanOrEqual(MAX_NEXT_STEPS);
  });

  it("keeps a step's id the same from one look to the next", () => {
    const apps = [applied(10), job()];

    expect(nextSteps(apps, NOW).map((s) => s.id)).toEqual(
      nextSteps(apps, new Date(NOW.getTime() + 60_000)).map((s) => s.id),
    );
  });
});
