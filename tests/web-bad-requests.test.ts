/**
 * What the API answers when a request makes no sense, and when the server itself fails: a plain
 * message, never the words of the database or of the JSON reader.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/db.js", () => ({ db: { user: { findUnique: vi.fn(), update: vi.fn() } } }));
vi.mock("../src/lib/alerts.js", () => ({ setAlertsEnabled: vi.fn(), touchLastActive: vi.fn() }));
vi.mock("../src/lib/jobs.js", () => ({ cancelBackgroundJobs: vi.fn() }));
vi.mock("../src/lib/profile-store.js", () => ({ patchProfile: vi.fn() }));
vi.mock("../src/lib/cv-store.js", () => ({ patchCV: vi.fn() }));
vi.mock("@/lib/account-data", () => ({ readAccountData: vi.fn() }));
vi.mock("@/lib/eligibility-rejudge", () => ({ rejudgeAfterProfileSave: vi.fn() }));
vi.mock("@/lib/eligibility-view", () => ({ loadEligibilityContext: vi.fn() }));
vi.mock("@/lib/json-response", () => import("../web/lib/json-response.ts"));
vi.mock("@/lib/limits", () => import("../web/lib/limits.ts"));
vi.mock("@/lib/metrics-db", () => ({ readDashboardMetrics: vi.fn() }));
vi.mock("@/lib/misfit-removal", () => ({
  changesJobMatching: vi.fn(),
  removeMisfitsAfterSave: vi.fn(),
}));
vi.mock("@/lib/request-body", () => import("../web/lib/request-body.ts"));
vi.mock("@/lib/server-error", () => import("../web/lib/server-error.ts"));
vi.mock("@/lib/session", () => ({ requireUserId: vi.fn(), userStillExists: vi.fn() }));
vi.mock("@/lib/status", () => import("../web/lib/status.ts"));
vi.mock("@/lib/storage", () => ({ uploadResume: vi.fn() }));
vi.mock("@/lib/tracker", () => ({ readApplications: vi.fn(), addManualApplication: vi.fn() }));
vi.mock("@/lib/wake-worker", () => ({ wakeWorker: vi.fn() }));

import { readDashboardMetrics } from "@/lib/metrics-db";
import { requireUserId } from "@/lib/session";
import { addManualApplication, readApplications } from "@/lib/tracker";
import { GET as list, PATCH as change, POST as add } from "../web/app/api/applications/route.ts";
import { GET as metrics } from "../web/app/api/metrics/route.ts";
import { POST as upload } from "../web/app/api/profile/resume/route.ts";
import { PATCH as saveProfile } from "../web/app/api/profile/route.ts";
import { ACTION_FAILED, REQUEST_REFUSED } from "../web/lib/your-data.ts";

const LEAK = 'Invalid `prisma.application.findMany()`: column "secret" for ana@example.com';

const send = (body: string) =>
  new Request("http://localhost/api/x", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireUserId).mockResolvedValue("user-1");
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("a body that isn't a JSON object", () => {
  const bodies = ["", "{oops", "null", "[]", "5", '"x"'];

  it.each(bodies)("is refused when changing a job: %j", async (body) => {
    expect((await change(send(body))).status).toBe(400);
  });

  it.each(bodies)("is refused when adding a job: %j", async (body) => {
    expect((await add(send(body))).status).toBe(400);
    expect(addManualApplication).not.toHaveBeenCalled();
  });

  it.each(bodies)("is refused when saving the profile: %j", async (body) => {
    const res = await saveProfile(send(body));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: REQUEST_REFUSED });
  });

  it("is refused as a résumé, which must be a form with a file", async () => {
    const res = await upload(send("{}"));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "A file field is required" });
  });
});

describe("the list's address", () => {
  const read = (query: string) => list(new Request(`http://localhost/api/applications?${query}`));

  it.each([
    "cursor=abc",
    "cursor=%00",
    "scoredSince=soon",
    "scoredSince=%2B200000-01-01T00:00:00Z",
  ])("is refused with %s", async (query) => {
    expect((await read(query)).status).toBe(400);
    expect(readApplications).not.toHaveBeenCalled();
  });
});

describe("a failure on the server", () => {
  it("is told in plain words, and logged without what the error says", async () => {
    vi.mocked(readDashboardMetrics).mockRejectedValue(
      Object.assign(new Error(LEAK), { name: "PrismaClientKnownRequestError", code: "P2023" }),
    );

    const res = await metrics();

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: ACTION_FAILED });
    const logged = log.mock.calls.flat().join(" ");
    expect(logged).toContain("[metrics] GET failed: PrismaClientKnownRequestError P2023");
    expect(logged).toContain("web-bad-requests.test.ts");
    expect(logged).not.toContain("secret");
    expect(logged).not.toContain("ana@example.com");
  });

  it("is told in plain words for a job being added, too", async () => {
    vi.mocked(addManualApplication).mockRejectedValue(new Error(LEAK));
    const res = await add(send('{"url":"https://example.com/1"}'));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: ACTION_FAILED });
  });
});
