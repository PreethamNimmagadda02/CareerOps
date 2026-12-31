import { beforeEach, describe, expect, it, vi } from "vitest";

// Nothing here reaches Postgres: the alert library and the tracker are stand-ins.
vi.mock("../src/lib/alerts.js", () => ({
  touchLastActive: vi.fn(),
}));
// The route imports these through the web app's "@/" alias, which vitest doesn't
// resolve: the plain modules are the real ones, the rest are stand-ins.
vi.mock("@/lib/request-body", () => import("../web/lib/request-body.ts"));
vi.mock("@/lib/server-error", () => import("../web/lib/server-error.ts"));
vi.mock("@/lib/session", () => ({ requireUserId: vi.fn() }));
vi.mock("@/lib/tracker", () => ({
  addManualApplication: vi.fn(),
  undoStatusChange: vi.fn(),
  updateApplicationStatus: vi.fn(),
}));
vi.mock("@/lib/eligibility-view", () => ({ loadEligibilityContext: vi.fn() }));
vi.mock("@/lib/json-response", () => import("../web/lib/json-response.ts"));
vi.mock("@/lib/wake-worker", () => ({ wakeWorker: vi.fn() }));
vi.mock("@/lib/limits", () => import("../web/lib/limits.ts"));
vi.mock("@/lib/status", () => import("../web/lib/status.ts"));

import { requireUserId } from "@/lib/session";
import { addManualApplication, undoStatusChange, updateApplicationStatus } from "@/lib/tracker";
import { PATCH, POST } from "../web/app/api/applications/route.ts";

const USER = "user-1";

/** A job added by hand, sent with the given Cookie header (none when it is undefined). */
function addJob(cookie?: string): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (cookie !== undefined) headers.cookie = cookie;
  return POST(
    new Request("http://localhost/api/applications", {
      method: "POST",
      headers,
      body: JSON.stringify({
        url: "https://jobs.example.com/1",
        company: "Acme",
        role: "Engineer",
      }),
    }),
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireUserId).mockResolvedValue(USER);
  vi.mocked(addManualApplication).mockResolvedValue({ ok: true, id: "row-1" });
});

describe("POST /api/applications", () => {
  it("stamps a job added by hand with the browser's time zone", async () => {
    const res = await addJob("authjs.session-token=x; tz=Asia%2FKolkata");

    expect(res.status).toBe(201);
    expect(addManualApplication).toHaveBeenCalledWith(
      expect.objectContaining({ userId: USER, timeZone: "Asia/Kolkata" }),
    );
  });

  it("uses UTC when the tz cookie is missing or not a zone", async () => {
    for (const cookie of ["tz=Mars%2FBase", "tz=%E0%A4%A", undefined]) {
      const res = await addJob(cookie);
      expect(res.status, String(cookie)).toBe(201);
    }

    const calls = vi.mocked(addManualApplication).mock.calls;
    expect(calls).toHaveLength(3);
    // Read the field directly: `objectContaining` with an `undefined` value doesn't prove
    // the key is unset.
    for (const [i, call] of calls.entries()) {
      expect(call[0].timeZone, `call ${i}`).toBeUndefined();
    }
  });
});

describe("PATCH /api/applications, a status", () => {
  const NUM = "3f2b8c1e-1d2a-4c5b-9e8f-0a1b2c3d4e5f";
  const CHANGE = "7d1f0a52-5b8e-4d0b-9a44-1c2d3e4f5a6b";
  const AT = new Date("2026-12-31T08:00:00.000Z");

  const patch = async (body: unknown) => {
    const res = await PATCH(
      new Request("http://localhost/api/applications", {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
    );
    return { status: res.status, body: await res.json() };
  };

  it("answers with what the job is now, and the name of the change it wrote", async () => {
    vi.mocked(updateApplicationStatus).mockResolvedValue({
      status: "Applied",
      appliedAt: AT,
      changeId: CHANGE,
    });
    expect(await patch({ num: NUM, newStatus: "Applied" })).toEqual({
      status: 200,
      body: { ok: true, status: "Applied", appliedAt: AT.toISOString(), changeId: CHANGE },
    });
  });

  it("takes a change back, and says whether it could", async () => {
    vi.mocked(undoStatusChange).mockResolvedValue({
      undone: true,
      status: "Evaluated",
      appliedAt: null,
    });
    expect(await patch({ num: NUM, undoChange: CHANGE })).toEqual({
      status: 200,
      body: { ok: true, undone: true, status: "Evaluated", appliedAt: null },
    });
    expect(undoStatusChange).toHaveBeenCalledWith({ userId: USER, num: NUM, changeId: CHANGE });
  });

  it("refuses to take back what isn't a change, and says when the job is gone", async () => {
    for (const undoChange of ["", "latest", 7, {}]) {
      expect((await patch({ num: NUM, undoChange })).status, String(undoChange)).toBe(400);
    }
    expect((await patch({ undoChange: CHANGE })).status).toBe(400);
    // One or the other: which came first would be anyone's guess.
    expect((await patch({ num: NUM, undoChange: CHANGE, newStatus: "Applied" })).status).toBe(400);
    expect(undoStatusChange).not.toHaveBeenCalled();

    vi.mocked(undoStatusChange).mockResolvedValue(null);
    expect((await patch({ num: NUM, undoChange: CHANGE })).status).toBe(404);
  });
});
