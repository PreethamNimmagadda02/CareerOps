import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Nothing here reaches Postgres, Redis, DynamoDB or object storage: the session, the rate limit,
// the export and the delete are stand-ins. The error copy, the file name, the request guards and
// the confirm word are the real ones.
vi.mock("../src/lib/db.js", () => ({ db: {} }));
vi.mock("../src/lib/account.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/account.js")>();
  return {
    ACCOUNT_ERRORS: actual.ACCOUNT_ERRORS,
    exportFilename: actual.exportFilename,
    exportAccount: vi.fn(),
    deleteAccount: vi.fn(),
  };
});
// The routes import these through the web app's "@/" alias, which vitest doesn't resolve.
vi.mock("@/lib/session", () => ({ requireUserId: vi.fn() }));
vi.mock("@/lib/kv", () => ({ rateLimitCooldown: vi.fn() }));
vi.mock("@/lib/request-guards", () => import("../web/lib/request-guards.ts"));
vi.mock("@/lib/account-delete", () => import("../web/lib/account-delete.ts"));

import { type AccountExport, deleteAccount, exportAccount } from "../src/lib/account.js";
import { rateLimitCooldown } from "@/lib/kv";
import { requireUserId } from "@/lib/session";
import { DELETE_WORD, isDeleteConfirmed } from "../web/lib/account-delete.ts";
import { isCrossSite, isJsonBody } from "../web/lib/request-guards.ts";
import { POST } from "../web/app/api/account/delete/route.ts";
import { GET } from "../web/app/api/account/export/route.ts";

const USER = "user-1";
const NOW = new Date("2026-12-23T10:00:00Z");

const EXPORT = {
  format: "careerops-export",
  version: 1,
  exportedAt: NOW.toISOString(),
  about: "Everything CareerOps keeps about you.",
  account: { id: USER, name: "Ada", email: "ada@example.com", createdAt: new Date("2026-01-02") },
  signInMethods: [{ provider: "google", type: "oidc", providerAccountId: "g-1" }],
  profile: { fullName: "Ada Lovelace" },
  cv: null,
  applications: [],
  applicationEvents: [],
  tailoredResumes: [],
  jobs: [],
  storedFiles: [`Resumes/${USER}/resume.pdf`],
} as unknown as AccountExport;

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/account/delete", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const loggedText = () => JSON.stringify(vi.mocked(console.error).mock.calls);

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(requireUserId).mockResolvedValue(USER);
  vi.mocked(rateLimitCooldown).mockResolvedValue({ limited: false, retryAfterMs: 0 });
  vi.mocked(exportAccount).mockResolvedValue(EXPORT);
  vi.mocked(deleteAccount).mockResolvedValue("deleted");
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("GET /api/account/export", () => {
  it("refuses a visitor who isn't signed in", async () => {
    vi.mocked(requireUserId).mockResolvedValue(null);

    const res = await GET();

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
    expect(exportAccount).not.toHaveBeenCalled();
  });

  it("sends one JSON file for the signed-in user", async () => {
    const res = await GET();

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="careerops-data-2026-12-23.json"',
    );
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toEqual(JSON.parse(JSON.stringify(EXPORT)));
    expect(exportAccount).toHaveBeenCalledWith(USER, new Date("2026-12-23T10:00:00Z"));
  });

  it("writes the file without indentation, to stay under the gateway's 10 MB response limit", async () => {
    const res = await GET();

    const text = await res.text();
    expect(text).toBe(JSON.stringify(EXPORT));
    expect(text).not.toContain("\n");
  });

  it("allows one download every 10 seconds", async () => {
    vi.mocked(rateLimitCooldown).mockResolvedValue({ limited: true, retryAfterMs: 4_200 });

    const res = await GET();

    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "Please wait a few seconds and try again." });
    expect(res.headers.get("retry-after")).toBe("5");
    expect(rateLimitCooldown).toHaveBeenCalledWith(`export:${USER}`, 10_000);
    expect(exportAccount).not.toHaveBeenCalled();
  });

  it("answers 404 when the account is gone", async () => {
    vi.mocked(exportAccount).mockResolvedValue(null);

    const res = await GET();

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Account not found" });
  });

  it("logs only the error's name when gathering fails", async () => {
    vi.mocked(exportAccount).mockRejectedValue(new TypeError("secret detail"));

    const res = await GET();

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Couldn't put your data together. Try again." });
    expect(loggedText()).toContain("TypeError");
    expect(loggedText()).not.toContain("secret detail");
  });
});

describe("POST /api/account/delete", () => {
  it("refuses a visitor who isn't signed in", async () => {
    vi.mocked(requireUserId).mockResolvedValue(null);

    const res = await POST(post({ confirm: "DELETE" }));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
    expect(deleteAccount).not.toHaveBeenCalled();
  });

  it("refuses a request from another site", async () => {
    for (const site of ["cross-site", "same-site"]) {
      const res = await POST(post({ confirm: "DELETE" }, { "sec-fetch-site": site }));
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "Forbidden" });
    }
    expect(deleteAccount).not.toHaveBeenCalled();
  });

  it("refuses a body that isn't declared as JSON, even one that reads DELETE", async () => {
    const res = await POST(post('{"confirm":"DELETE"}', { "content-type": "text/plain" }));

    expect(res.status).toBe(415);
    expect(await res.json()).toEqual({ error: "Expected JSON" });
    expect(deleteAccount).not.toHaveBeenCalled();
  });

  it("asks for the exact word", async () => {
    for (const body of [
      {},
      { confirm: "delete" },
      { confirm: " DELETE" },
      { confirm: true },
      "not json",
    ]) {
      const res = await POST(post(body));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "Type DELETE to confirm." });
    }
    expect(deleteAccount).not.toHaveBeenCalled();
  });

  it("deletes only the signed-in user, whatever the body names", async () => {
    const res = await POST(
      post({ confirm: "DELETE", userId: "someone-else" }, { "sec-fetch-site": "same-origin" }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(deleteAccount).toHaveBeenCalledTimes(1);
    expect(deleteAccount).toHaveBeenCalledWith(USER);
  });

  it("accepts JSON with a charset, from a client that sends no Sec-Fetch-Site", async () => {
    const res = await POST(
      post({ confirm: "DELETE" }, { "content-type": "application/json; charset=utf-8" }),
    );

    expect(res.status).toBe(200);
    expect(deleteAccount).toHaveBeenCalledWith(USER);
  });

  it("says to try again while a run is stopping", async () => {
    vi.mocked(deleteAccount).mockResolvedValue("busy");

    const res = await POST(post({ confirm: "DELETE" }));

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "A run is still stopping. Try again in a minute." });
  });

  it("says deleting stopped part-way, and logs only the error's name", async () => {
    vi.mocked(deleteAccount).mockRejectedValue(new RangeError("secret detail"));

    const res = await POST(post({ confirm: "DELETE" }));

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: "Deleting stopped part-way. Try again: it picks up where it stopped.",
    });
    expect(loggedText()).toContain("RangeError");
    expect(loggedText()).not.toContain("secret detail");
  });
});

describe("the request guards", () => {
  const headers = (init: Record<string, string>) => new Headers(init);

  it("treats only another site as cross-site", () => {
    expect(isCrossSite(headers({ "sec-fetch-site": "cross-site" }))).toBe(true);
    expect(isCrossSite(headers({ "sec-fetch-site": "same-site" }))).toBe(true);
    expect(isCrossSite(headers({ "sec-fetch-site": "same-origin" }))).toBe(false);
    expect(isCrossSite(headers({ "sec-fetch-site": "none" }))).toBe(false);
    expect(isCrossSite(headers({}))).toBe(false);
  });

  it("reads the media type of Content-Type, whatever its parameters or case", () => {
    expect(isJsonBody(headers({ "content-type": "application/json" }))).toBe(true);
    expect(isJsonBody(headers({ "content-type": "application/json; charset=utf-8" }))).toBe(true);
    expect(isJsonBody(headers({ "content-type": "Application/JSON" }))).toBe(true);
    expect(isJsonBody(headers({ "content-type": "text/plain" }))).toBe(false);
    expect(isJsonBody(headers({ "content-type": "application/jsonx" }))).toBe(false);
    expect(isJsonBody(headers({ "content-type": "multipart/form-data; boundary=x" }))).toBe(false);
    expect(isJsonBody(headers({}))).toBe(false);
  });

  it("confirms only an object whose confirm is exactly the word", () => {
    expect(DELETE_WORD).toBe("DELETE");
    expect(isDeleteConfirmed({ confirm: "DELETE" })).toBe(true);
    expect(isDeleteConfirmed({ confirm: "DELETE", other: 1 })).toBe(true);
    for (const body of [null, undefined, "DELETE", ["DELETE"], {}, { confirm: "DELETE " }]) {
      expect(isDeleteConfirmed(body)).toBe(false);
    }
  });
});
