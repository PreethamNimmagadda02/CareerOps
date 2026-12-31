import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Nothing here reaches Postgres: the alert library and the tracker are stand-ins.
// (tests/alerts.test.ts pins the strip size at 10; here it only has to reach the lookup.)
vi.mock("../src/lib/alerts.js", () => ({
  ALERT_STRIP_LIMIT: 10,
  newMatchesForUser: vi.fn(),
  markAlertsSeen: vi.fn(),
  touchLastActive: vi.fn(),
}));
// The routes import these through the web app's "@/" alias, which vitest doesn't
// resolve: the plain modules are the real ones, the rest are stand-ins.
vi.mock("@/lib/request-body", () => import("../web/lib/request-body.ts"));
vi.mock("@/lib/server-error", () => import("../web/lib/server-error.ts"));
vi.mock("@/lib/session", () => ({ requireUserId: vi.fn() }));
vi.mock("@/lib/tracker", () => ({ readApplications: vi.fn() }));
vi.mock("@/lib/eligibility-view", () => ({ loadEligibilityContext: vi.fn() }));
vi.mock("@/lib/json-response", () => import("../web/lib/json-response.ts"));
vi.mock("@/lib/limits", () => import("../web/lib/limits.ts"));
vi.mock("@/lib/status", () => import("../web/lib/status.ts"));
vi.mock("@/lib/wake-worker", () => ({ wakeWorker: vi.fn() }));

import { markAlertsSeen, newMatchesForUser, touchLastActive } from "../src/lib/alerts.js";
import { loadEligibilityContext } from "@/lib/eligibility-view";
import { wakeWorker } from "@/lib/wake-worker";
import { requireUserId } from "@/lib/session";
import { readApplications } from "@/lib/tracker";
import { GET as readAlerts } from "../web/app/api/alerts/route.ts";
import { POST as markSeen } from "../web/app/api/alerts/seen/route.ts";
import { GET as listApplications } from "../web/app/api/applications/route.ts";
import { ACTION_FAILED } from "../web/lib/your-data.ts";

const USER = "user-1";
const JOB = "0b9f7c1e-3d5a-4c7e-9f10-2a6b8c4d1e2f";
const FOUND = new Date("2026-12-22T09:00:00Z");

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireUserId).mockResolvedValue(USER);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /api/alerts", () => {
  it("refuses a visitor who isn't signed in", async () => {
    vi.mocked(requireUserId).mockResolvedValue(null);

    const res = await readAlerts();

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
    expect(newMatchesForUser).not.toHaveBeenCalled();
  });

  it("returns the count and the ten newest items, with the date as text", async () => {
    const item = {
      id: "a1",
      company: "Acme",
      role: "SWE",
      url: "https://example.com/1",
      score: 4.4,
      recommendation: "APPLY_NOW",
      foundAt: FOUND,
    };
    vi.mocked(newMatchesForUser).mockResolvedValue({ count: 14, items: [item] } as never);

    const res = await readAlerts();

    expect(res.status).toBe(200);
    expect(newMatchesForUser).toHaveBeenCalledWith(USER, 10);
    expect(await res.json()).toEqual({
      count: 14,
      items: [{ ...item, foundAt: "2026-12-22T09:00:00.000Z" }],
    });
  });

  it("answers 500 in plain words when the lookup fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(newMatchesForUser).mockRejectedValue(new Error("db down"));

    const res = await readAlerts();

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: ACTION_FAILED });
  });
});

describe("POST /api/alerts/seen", () => {
  it("refuses a visitor who isn't signed in", async () => {
    vi.mocked(requireUserId).mockResolvedValue(null);

    const res = await markSeen();

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
    expect(markAlertsSeen).not.toHaveBeenCalled();
  });

  it("marks everything seen as of now", async () => {
    vi.mocked(markAlertsSeen).mockResolvedValue(undefined);

    const res = await markSeen();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(markAlertsSeen).toHaveBeenCalledWith(USER, expect.any(Date));
  });

  it("answers 500 in plain words when it can't save", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(markAlertsSeen).mockRejectedValue(new Error("db down"));

    const res = await markSeen();

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: ACTION_FAILED });
  });
});

describe("GET /api/applications", () => {
  const ELIGIBILITY = { need: "needs", country: "India" };
  const PAGE = {
    applications: [{ id: "a1" }],
    nextCursor: null,
    asOf: "2026-12-31T00:00:00.000Z",
  };

  function load(query = "") {
    return listApplications(new Request(`http://localhost/api/applications${query}`));
  }

  beforeEach(() => {
    vi.mocked(loadEligibilityContext).mockResolvedValue(ELIGIBILITY as never);
    vi.mocked(readApplications).mockResolvedValue(PAGE as never);
    vi.mocked(touchLastActive).mockResolvedValue(true);
  });

  it("has the worker ready when the list is opened, not for its later pages or new scores", async () => {
    for (const query of [`?cursor=${JOB}`, "?scoredSince=2026-12-31T00%3A10%3A00.000Z"]) {
      expect((await load(query)).status).toBe(200);
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(wakeWorker).not.toHaveBeenCalled();

    await load();
    await vi.waitFor(() => expect(wakeWorker).toHaveBeenCalledWith(USER));
  });

  it("still returns the page, and says the user was active", async () => {
    const res = await load(`?limit=25&cursor=${JOB}`);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(PAGE);
    expect(touchLastActive).toHaveBeenCalledWith(USER, expect.any(Date));
    expect(readApplications).toHaveBeenCalledWith(USER, {
      limit: 25,
      cursor: JOB,
      eligibility: ELIGIBILITY,
    });
  });

  it("gives only the jobs scored since a time, and doesn't take the question for a visit", async () => {
    const res = await load("?scoredSince=2026-12-31T00%3A10%3A00.000Z");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(PAGE);
    expect(readApplications).toHaveBeenCalledWith(USER, {
      limit: undefined,
      cursor: null,
      scoredSince: new Date("2026-12-31T00:10:00.000Z"),
      eligibility: ELIGIBILITY,
    });
    expect(touchLastActive).not.toHaveBeenCalled();
  });

  it.each(["yesterday", ""])("refuses %j as a time, and reads nothing", async (since) => {
    const res = await load(`?scoredSince=${since}`);

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "scoredSince must be a date and time." });
    expect(readApplications).not.toHaveBeenCalled();
  });

  it("returns the same page when recording the activity fails, and logs it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(touchLastActive).mockRejectedValue(new Error("db down"));

    const res = await load();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(PAGE);
    // The eligibility lines still reach the read.
    expect(readApplications).toHaveBeenCalledWith(
      USER,
      expect.objectContaining({ eligibility: ELIGIBILITY }),
    );
    // The user id and the reason, nothing else.
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(expect.stringContaining(USER), "db down");
  });

  it("logs a failure that isn't an Error without leaking what it threw", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(touchLastActive).mockRejectedValue({ secret: "token" });

    const res = await load();

    expect(res.status).toBe(200);
    expect(log).toHaveBeenCalledWith(expect.stringContaining(USER), "unknown error");
  });

  it("records the activity while the page is still being read, not after", async () => {
    let finishEligibility!: (value: unknown) => void;
    vi.mocked(loadEligibilityContext).mockReturnValue(
      new Promise((resolve) => (finishEligibility = resolve)) as never,
    );

    const pending = load();
    await vi.waitFor(() => expect(touchLastActive).toHaveBeenCalledTimes(1));
    expect(readApplications).not.toHaveBeenCalled();
    finishEligibility(ELIGIBILITY);

    expect((await pending).status).toBe(200);
  });

  it("still fails the request when the read itself fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(readApplications).mockRejectedValue(new Error("read failed"));

    const res = await load();

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: ACTION_FAILED });
  });

  it("refuses a visitor who isn't signed in, without recording any activity", async () => {
    vi.mocked(requireUserId).mockResolvedValue(null);

    const res = await load();

    expect(res.status).toBe(401);
    expect(touchLastActive).not.toHaveBeenCalled();
  });
});
