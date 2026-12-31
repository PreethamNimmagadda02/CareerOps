import { beforeEach, describe, expect, it, vi } from "vitest";

// Only the stores are stand-ins: the state and the route that reads it are the real ones.
vi.mock("../src/lib/db.js", () => ({
  db: {
    user: { updateMany: vi.fn() },
    application: { count: vi.fn(), aggregate: vi.fn() },
    $queryRaw: vi.fn(),
  },
}));
vi.mock("../src/lib/profile-store.js", () => ({ getProfile: vi.fn() }));
vi.mock("../src/lib/cv-store.js", () => ({ getCV: vi.fn() }));
vi.mock("@/lib/server-error", () => import("../web/lib/server-error.ts"));
vi.mock("@/lib/session", () => ({ requireUserId: vi.fn() }));
vi.mock("@/lib/onboarding", () => import("../web/lib/onboarding.ts"));
vi.mock("@/lib/onboarding-chain", () => import("../web/lib/onboarding-chain.ts"));

import { requireUserId } from "@/lib/session";
import { getCV } from "../src/lib/cv-store.js";
import { db } from "../src/lib/db.js";
import { getProfile } from "../src/lib/profile-store.js";
import { getOnboardingState } from "../web/lib/onboarding.ts";
import { POST } from "../web/app/api/onboarding/route.ts";

/** A user with this many jobs, of which some have a score and some a page nobody could read. */
function withJobs({ total = 0, scored = 0, unreadable = 0 }) {
  vi.mocked(db.application.count).mockImplementation(((args: { where: object }) => {
    if ("jdError" in args.where) return Promise.resolve(unreadable);
    return Promise.resolve("score" in args.where ? scored : total);
  }) as never);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireUserId).mockResolvedValue("user-1");
  // Filled in by hand: Job preferences saves `matching` and no `target_roles`.
  vi.mocked(getProfile).mockResolvedValue({
    candidate: { full_name: "Kenji" },
    narrative: { headline: "Account executive" },
    matching: { include_titles: ["account executive"], preferred_locations: ["tokyo"] },
  } as never);
  vi.mocked(getCV).mockResolvedValue({
    summary: "Sells software.",
    skills: [{ category: "Sales", items: ["CRM"] }],
  } as never);
  vi.mocked(db.$queryRaw).mockResolvedValue([{ count: 2n }]);
  vi.mocked(db.application.aggregate).mockResolvedValue({ _max: { scoreNumeric: 4.5 } } as never);
});

describe("setup for a profile filled in by hand", () => {
  it("is ready to look for roles", async () => {
    withJobs({});
    expect(await getOnboardingState("user-1")).toMatchObject({
      profile: { done: true, missing: [] },
      keywords: { done: true },
      nextStep: "scan",
    });
  });
});

describe("leaving setup", () => {
  it("counts the roles still waiting for a score", async () => {
    withJobs({ total: 92, scored: 41, unreadable: 3 });
    const { evaluate } = await getOnboardingState("user-1");
    expect(evaluate).toMatchObject({ done: false, count: 41, pending: 48 });

    withJobs({ total: 92, scored: 89, unreadable: 3 });
    expect((await getOnboardingState("user-1")).evaluate).toMatchObject({ done: true, pending: 0 });
  });

  // The page showed the matches, and then its button sent the user back to the scan: some
  // roles had no score because the AI service refused them.
  it("works once some roles are scored, even if others couldn't be", async () => {
    withJobs({ total: 92, scored: 41 });
    expect((await POST()).status).toBe(200);
    expect(db.user.updateMany).toHaveBeenCalledTimes(1);
  });

  it("doesn't work before anything is scored", async () => {
    for (const jobs of [{}, { total: 92 }]) {
      withJobs(jobs);
      expect((await POST()).status).toBe(422);
    }
    expect(db.user.updateMany).not.toHaveBeenCalled();
  });
});
