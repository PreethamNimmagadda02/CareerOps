import { beforeEach, describe, expect, it, vi } from "vitest";

// Nothing here reaches Postgres or Redis. The command check is the
// real one; the queue, the rate limit and the pre-flight are stand-ins.
vi.mock("../src/lib/jobs.js", () => ({ startUserJob: vi.fn() }));
// The route imports these through the web app's "@/" alias, which vitest doesn't resolve.
vi.mock("@/lib/session", () => ({ requireUserId: vi.fn() }));
vi.mock("@/lib/kv", () => ({ rateLimitCooldown: vi.fn() }));
vi.mock("@/lib/preflight", () => ({ preflightPipeline: vi.fn() }));

import { startUserJob } from "../src/lib/jobs.js";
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
  vi.mocked(startUserJob).mockResolvedValue({
    job: { id: "job-1", status: "Queued" },
    reused: false,
  } as never);
});

describe("POST /api/pipeline/[command]", () => {
  it("refuses refresh: only the worker may run it", async () => {
    const res = await start("refresh");

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid pipeline command: refresh" });
    expect(startUserJob).not.toHaveBeenCalled();
    expect(rateLimitCooldown).not.toHaveBeenCalled();
  });

  // The worker runs these, but only their own routes queue them, for one job each.
  it.each(["tailor", "render-cv"])("refuses %s: it acts on one job", async (command) => {
    const res = await start(command);

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: `Invalid pipeline command: ${command}` });
    expect(rateLimitCooldown).not.toHaveBeenCalled();
    expect(startUserJob).not.toHaveBeenCalled();
  });

  // A scan can be over in four seconds, and scoring starts by itself after it.
  it("lets scoring start right after a scan, but not the same run twice", async () => {
    const started = new Set<string>();
    vi.mocked(rateLimitCooldown).mockImplementation(async (key: string) => {
      const limited = started.has(key);
      started.add(key);
      return { limited, retryAfterMs: limited ? 6_200 : 0 };
    });

    expect((await start("scan:fallback")).status).toBe(202);
    expect((await start("evaluate:all")).status).toBe(202);

    const again = await start("evaluate:all");
    expect(again.status).toBe(429);
    expect(again.headers.get("Retry-After")).toBe("7");
    expect(await again.json()).toEqual({
      error: "You just started this. Try again in 7 seconds.",
    });
  });

  it("still refuses names that aren't commands", async () => {
    const res = await start("unknown");

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid pipeline command: unknown" });
    expect(startUserJob).not.toHaveBeenCalled();
  });

  it("turns a signed-out caller away before it looks at the command", async () => {
    vi.mocked(requireUserId).mockResolvedValue(null);

    expect((await start("refresh")).status).toBe(401);
    expect(startUserJob).not.toHaveBeenCalled();
  });

  it.each(["scan", "scan:fallback", "evaluate", "evaluate:all", "evaluate:dry"])(
    "still queues %s for the signed-in user",
    async (command) => {
      const res = await start(command);

      expect(res.status).toBe(202);
      expect(await res.json()).toEqual({ jobId: "job-1", status: "Queued" });
      expect(startUserJob).toHaveBeenCalledWith(USER, command);
    },
  );

  it("answers with the user's own run when they already have one going", async () => {
    vi.mocked(startUserJob).mockResolvedValue({
      job: { id: "job-7", status: "Running" },
      reused: true,
    } as never);

    const res = await start("scan");

    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ jobId: "job-7", status: "Running" });
    expect(startUserJob).toHaveBeenCalledWith(USER, "scan");
  });
});
