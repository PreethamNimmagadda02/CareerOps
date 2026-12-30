import { NextResponse } from "next/server";

import { countActiveJobs, enqueueJob } from "../../../../../../src/lib/jobs";
import { isUuid } from "../../../../../../src/lib/pipeline-commands";
import { getOwnedApplication } from "../../../../../../src/lib/tailored-resume-store";
import { compressedJson } from "@/lib/json-response";
import { readReportView, UnreadableReportError, type ReportView } from "@/lib/report-view";
import { requireUserId } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** Reports one person can have written at once: each takes a worker slot for half a minute. */
const REPORTS_AT_ONCE = 3;

const errorResponse = (error: string, status: number) => NextResponse.json({ error }, { status });

/**
 * Runs `answer` with the signed-in user, their job's id and where its report stands. Another
 * user's job gets the same 404 as a missing one.
 */
async function withReport(
  method: string,
  params: Context["params"],
  answer: (found: { userId: string; id: string; view: ReportView }) => Promise<Response>,
): Promise<Response> {
  const userId = await requireUserId();
  if (!userId) return errorResponse("Unauthorized", 401);
  try {
    const { id } = await params;
    // Postgres would throw on an id that isn't a UUID.
    const view = isUuid(id) ? await readReportView(userId, id) : null;
    if (!view) return errorResponse("Job not found", 404);
    return await answer({ userId, id, view });
  } catch (err) {
    // Only the name: a message can carry the file's path or the report's text.
    console.error(`[report] ${method} failed:`, err instanceof Error ? err.name : "unknown error");
    const status = err instanceof UnreadableReportError ? 502 : 500;
    return errorResponse("We couldn't open this report.", status);
  }
}

/** GET: the job's report, or how far it is. */
export async function GET(request: Request, { params }: Context) {
  return withReport("GET", params, ({ view }) => compressedJson(request, view));
}

/** POST: have the report written, unless it exists, is being written, or can't be. */
export async function POST(request: Request, { params }: Context) {
  return withReport("POST", params, async ({ userId, id, view }) => {
    if (view.state !== "none" && view.state !== "failed") return compressedJson(request, view);

    if ((await getOwnedApplication(userId, id))?.scoreNumeric == null) {
      return errorResponse("This job isn't scored yet, so it has no report.", 422);
    }
    if ((await countActiveJobs(userId, "report")) >= REPORTS_AT_ONCE) {
      return errorResponse(
        "Three reports are already being written. Try again in a moment.",
        429,
      );
    }
    await enqueueJob(userId, "report", id);
    return NextResponse.json({ state: "writing" } satisfies ReportView, { status: 202 });
  });
}
