import { beforeEach, describe, expect, it, vi } from "vitest";

// Nothing here reaches Postgres: the alert library and the tracker are stand-ins.
vi.mock("../src/lib/alerts.js", () => ({
  touchLastActive: vi.fn(),
}));
// The route imports these through the web app's "@/" alias, which vitest doesn't
// resolve: the plain modules are the real ones, the rest are stand-ins.
vi.mock("@/lib/session", () => ({ requireUserId: vi.fn() }));
vi.mock("@/lib/tracker", () => ({ addManualApplication: vi.fn() }));
vi.mock("@/lib/eligibility-view", () => ({ loadEligibilityContext: vi.fn() }));
vi.mock("@/lib/json-response", () => import("../web/lib/json-response.ts"));
vi.mock("@/lib/wake-worker", () => ({ wakeWorker: vi.fn() }));
vi.mock("@/lib/limits", () => import("../web/lib/limits.ts"));
vi.mock("@/lib/status", () => import("../web/lib/status.ts"));

import { requireUserId } from "@/lib/session";
import { addManualApplication } from "@/lib/tracker";
import { POST } from "../web/app/api/applications/route.ts";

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
