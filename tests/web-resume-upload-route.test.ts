import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Nothing here reaches Postgres or the object store: the session, the User row and the upload are
// stand-ins. The route's own checks (file field, type, size) are the real ones.
vi.mock("../src/lib/db.js", () => ({ db: { user: { findUnique: vi.fn(), update: vi.fn() } } }));
// The route imports these through the web app's "@/" alias, which vitest doesn't resolve.
vi.mock("@/lib/server-error", () => import("../web/lib/server-error.ts"));
vi.mock("@/lib/session", () => ({ requireUserId: vi.fn(), userStillExists: vi.fn() }));
vi.mock("@/lib/storage", () => ({
  RESUME_MAX_BYTES: 8 * 1024 * 1024,
  extFromMime: vi.fn(),
  uploadResume: vi.fn(),
  downloadResume: vi.fn(),
  deleteResume: vi.fn(),
}));

import { db } from "../src/lib/db.js";
import { requireUserId, userStillExists } from "@/lib/session";
import { extFromMime, uploadResume } from "@/lib/storage";
import { POST } from "../web/app/api/profile/resume/route.ts";

const USER = "user-1";

function upload(
  file: File | string = new File(["%PDF-1.4"], "cv.pdf", { type: "application/pdf" }),
) {
  const body = new FormData();
  body.set("file", file);
  return POST(new Request("http://localhost/api/profile/resume", { method: "POST", body }));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireUserId).mockResolvedValue(USER);
  vi.mocked(userStillExists).mockResolvedValue(true);
  vi.mocked(extFromMime).mockReturnValue("pdf");
  vi.mocked(uploadResume).mockResolvedValue(`Resumes/${USER}/resume.pdf`);
  vi.mocked(db.user.update).mockResolvedValue({} as never);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /api/profile/resume", () => {
  it("stores the file and points the user at it", async () => {
    const res = await upload();

    expect(res.status).toBe(200);
    expect((await res.json()).resumeKey).toBe(`Resumes/${USER}/resume.pdf`);
    expect(uploadResume).toHaveBeenCalledWith(USER, expect.any(Buffer), "application/pdf", "pdf");
    expect(db.user.update).toHaveBeenCalledTimes(1);
  });

  it("writes nothing when the account was deleted while the file was being read", async () => {
    // The session was valid at the top of the request, then a delete finished. A put now would
    // leave a file under Resumes/<id>/ that nothing would ever delete.
    vi.mocked(userStillExists).mockResolvedValue(false);

    const res = await upload();

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
    expect(userStillExists).toHaveBeenCalledWith(USER);
    expect(uploadResume).not.toHaveBeenCalled();
    expect(db.user.update).not.toHaveBeenCalled();
  });

  it("checks the user right before the put, after the file has been read", async () => {
    await upload();

    const order = (fn: unknown) =>
      (fn as { mock: { invocationCallOrder: number[] } }).mock.invocationCallOrder;
    expect(userStillExists).toHaveBeenCalledTimes(1);
    expect(order(userStillExists)[0]).toBeLessThan(order(uploadResume)[0]);
  });

  it("still refuses a visitor who isn't signed in, before anything else", async () => {
    vi.mocked(requireUserId).mockResolvedValue(null);

    const res = await upload();

    expect(res.status).toBe(401);
    expect(userStillExists).not.toHaveBeenCalled();
    expect(uploadResume).not.toHaveBeenCalled();
  });
});
