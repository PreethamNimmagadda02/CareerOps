import { beforeEach, describe, expect, it, vi } from "vitest";

// Nothing here reaches Postgres, Redis or DynamoDB. The command check is the
// real one; the queue, the rate limit and the pre-flight are stand-ins.
vi.mock("../src/lib/jobs.js", () => ({ enqueueJob: vi.fn(), latestActiveJobForUser: vi.fn() }));
// The route imports these through the web app's "@/" alias, which vitest doesn't resolve.
vi.mock("@/lib/session", () => ({ requireUserId: vi.fn() }));
vi.mock("@/lib/kv", () => ({ rateLimitCooldown: vi.fn() }));
vi.mock("@/lib/preflight", () => ({ preflightPipeline: vi.fn() }));

import { enqueueJob, latestActiveJobForUser } from "../src/lib/jobs.js";
import { rateLimitCooldown } from "@/lib/kv";
import { preflightPipeline } from "@/lib/preflight";
import { requireUserId } from "@/lib/session";
import { POST } from "../web/app/api/pipeline/[command]/route.ts";

const USER = "user-1";

function start(command: string) {
  return POST(new Request(`http://localhost/api/pipeline/${command}`, { method: "POST" }), {
    params: Promise.resolve({ command }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireUserId).mockResolvedValue(USER);
  vi.mocked(rateLimitCooldown).mockResolvedValue({ limited: false, retryAfterMs: 0 });
  vi.mocked(preflightPipeline).mockResolvedValue(null);
  vi.mocked(latestActiveJobForUser).mockResolvedValue(null);
  vi.mocked(enqueueJob).mockResolvedValue({ id: "job-1", status: "Queued" } as never);
});

describe("POST /api/pipeline/[command]", () => {
  it("refuses refresh: only the worker may run it", async () => {
    const res = await start("refresh");

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid pipeline command: refresh" });
    expect(enqueueJob).not.toHaveBeenCalled();
    expect(rateLimitCooldown).not.toHaveBeenCalled();
  });

  it("still refuses names that aren't commands", async () => {
    const res = await start("unknown");

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid pipeline command: unknown" });
    expect(enqueueJob).not.toHaveBeenCalled();
  });

  it("turns a signed-out caller away before it looks at the command", async () => {
    vi.mocked(requireUserId).mockResolvedValue(null);

    expect((await start("refresh")).status).toBe(401);
    expect(enqueueJob).not.toHaveBeenCalled();
  });

  it.each(["scan", "scan:fallback", "evaluate", "evaluate:all", "evaluate:dry"])(
    "still queues %s for the signed-in user",
    async (command) => {
      const res = await start(command);

      expect(res.status).toBe(202);
      expect(await res.json()).toEqual({ jobId: "job-1", status: "Queued" });
      expect(enqueueJob).toHaveBeenCalledWith(USER, command);
    },
  );
});
