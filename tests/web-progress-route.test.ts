import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Nothing here reaches Postgres: the reader of the rows is a stand-in. The route imports
// through the web app's "@/" alias, which vitest doesn't resolve; the sums are the real ones.
vi.mock("@/lib/session", () => ({ requireUserId: vi.fn() }));
vi.mock("@/lib/progress-db", () => ({ readProgressRows: vi.fn() }));
vi.mock("@/lib/progress", () => import("../web/lib/progress.ts"));

import { readProgressRows } from "@/lib/progress-db";
import { requireUserId } from "@/lib/session";
import { timeZoneCookie } from "../src/lib/dates.js";
import { GET } from "../web/app/api/progress/route.ts";
import { DEFAULT_WEEKLY_GOAL, POINTS, type ProgressRows } from "../web/lib/progress.ts";

const USER = "user-1";
// Wednesday 23 December 2026, midday UTC.
const NOW = new Date("2026-12-23T12:00:00Z");

const ROWS: ProgressRows = {
  onboarded: true,
  applications: [
    // Sunday 20 December, 16:00 UTC: already Monday the 21st in Tokyo.
    { id: "a", status: "Applied", appliedAt: new Date("2026-12-20T16:00:00Z") },
    { id: "b", status: "Interview", appliedAt: new Date("2026-12-22T09:00:00Z") },
  ],
  events: [],
  resumes: [],
};

const ask = (query = "", cookie?: string) =>
  GET(
    new Request(`http://localhost/api/progress${query}`, {
      headers: cookie ? { cookie } : undefined,
    }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: NOW });
  vi.mocked(requireUserId).mockResolvedValue(USER);
  vi.mocked(readProgressRows).mockResolvedValue(ROWS);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("GET /api/progress", () => {
  it("refuses a visitor who isn't signed in, without reading anything", async () => {
    vi.mocked(requireUserId).mockResolvedValue(null);

    const res = await ask();

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
    expect(readProgressRows).not.toHaveBeenCalled();
  });

  it("works the progress out from the signed-in account's own rows", async () => {
    const res = await ask();

    expect(res.status).toBe(200);
    expect(readProgressRows).toHaveBeenCalledWith(USER);
    const { progress } = await res.json();
    expect(progress.points).toBe(
      POINTS.setup + 2 * POINTS.application + POINTS.reply + POINTS.interview,
    );
    expect(progress.level).toBe(3);
    expect(progress.weekly).toEqual({ sent: 1, goal: DEFAULT_WEEKLY_GOAL });
    expect(progress.milestones.find((m: { id: string }) => m.id === "interview-1").earned).toBe(
      true,
    );
  });

  it("counts days in the time zone the browser's cookie names", async () => {
    const tokyo = await ask("", timeZoneCookie("Asia/Tokyo", false));

    const { progress } = await tokyo.json();
    // The Sunday-evening application is a Monday one there, so it belongs to this week.
    expect(progress.weekly.sent).toBe(2);
  });

  it("uses the weekly goal the browser sends, and the default for one it can't be", async () => {
    expect((await (await ask("?goal=9")).json()).progress.weekly.goal).toBe(9);
    for (const bad of ["?goal=0", "?goal=31", "?goal=lots", "?goal="]) {
      expect((await (await ask(bad)).json()).progress.weekly.goal).toBe(DEFAULT_WEEKLY_GOAL);
    }
  });

  it("answers 500 in plain words when the rows can't be read, and logs only the error's name", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(readProgressRows).mockRejectedValue(new Error("db down: password=hunter2"));

    const res = await ask();

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Couldn't load your progress." });
    expect(JSON.stringify(log.mock.calls)).not.toContain("hunter2");
  });
});
