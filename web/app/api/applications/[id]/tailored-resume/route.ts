import { NextResponse } from "next/server";

import { getCV } from "../../../../../../src/lib/cv-store";
import { enqueueJob } from "../../../../../../src/lib/jobs";
import { isUuid } from "../../../../../../src/lib/pipeline-commands";
import {
  isDraftStale,
  mergeUserEdits,
  readStoredDraft,
  TAILOR_ERRORS,
} from "../../../../../../src/lib/tailor";
import {
  getOwnedApplication,
  getTailoredResume,
  markTailorFailed,
  reconcileTailoredResume,
  saveUserDraft,
  startTailoring,
  type OwnedApplication,
} from "../../../../../../src/lib/tailored-resume-store";
import { rateLimitCooldown } from "@/lib/kv";
import { requireUserId } from "@/lib/session";
import { buildTailoredView, tailorPreconditions } from "@/lib/tailored-resume";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** One tailor or PDF start per user every 10 seconds, shared by POST and an approving PUT. */
const RATE_LIMIT_MS = 10_000;

/** States the user can save edits from: no job is working on the row. */
const EDITABLE: readonly string[] = ["draft", "ready", "failed"];

const errorResponse = (error: string, status: number, headers?: HeadersInit) =>
  NextResponse.json({ error }, { status, headers });

const tooSoon = (retryAfterMs: number) =>
  errorResponse(TAILOR_ERRORS.startFailed, 429, {
    "Retry-After": `${Math.ceil(retryAfterMs / 1000)}`,
  });

const errorName = (err: unknown) => (err instanceof Error ? err.name : "unknown");

/** Logs only the error's name: messages can carry the draft or CV text. */
function serverError(method: string, err: unknown) {
  console.error(`[tailored-resume] ${method} failed:`, errorName(err));
  return errorResponse(TAILOR_ERRORS.unknown, 500);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

type Owner = { userId: string; id: string; app: OwnedApplication };

/**
 * The signed-in user's application, or the response refusing the request. Another user's
 * application gets the same 404 as a missing one. The store doesn't check ownership itself, so
 * this runs before anything else is read or written.
 */
async function owner(params: Context["params"]): Promise<Owner | Response> {
  const userId = await requireUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  // Postgres would throw on an id that isn't a UUID.
  if (!isUuid(id)) return errorResponse(TAILOR_ERRORS.noApplication, 404);
  const app = await getOwnedApplication(userId, id);
  if (!app) return errorResponse(TAILOR_ERRORS.noApplication, 404);
  return { userId, id, app };
}

/** GET: where the tailored résumé for this job stands. A run that died is failed first. */
export async function GET(_request: Request, { params }: Context) {
  try {
    const found = await owner(params);
    if (found instanceof Response) return found;
    const { userId, id } = found;

    const row = await reconcileTailoredResume(userId, id);
    const cv = row ? await getCV(userId) : null;
    return NextResponse.json(buildTailoredView(row, cv));
  } catch (err) {
    return serverError("GET", err);
  }
}

/** POST: start tailoring (or start again) and queue the `tailor` job. */
export async function POST(_request: Request, { params }: Context) {
  try {
    const found = await owner(params);
    if (found instanceof Response) return found;
    const { userId, id, app } = found;

    const limit = await rateLimitCooldown(`tailor:${userId}`, RATE_LIMIT_MS);
    if (limit.limited) return tooSoon(limit.retryAfterMs);

    const cv = await getCV(userId);
    const problem = tailorPreconditions(app, cv);
    if (problem) return errorResponse(problem, 422);

    if ((await startTailoring(userId, id)) === "busy") {
      return errorResponse(TAILOR_ERRORS.busy, 409);
    }
    try {
      await enqueueJob(userId, "tailor", id);
    } catch (err) {
      console.error("[tailored-resume] POST couldn't queue the tailor job:", errorName(err));
      // No job will move the row on, so don't leave it spinning.
      await markTailorFailed(userId, id, TAILOR_ERRORS.startFailed, "drafting");
      return errorResponse(TAILOR_ERRORS.startFailed, 500);
    }

    const row = await getTailoredResume(userId, id);
    return NextResponse.json(buildTailoredView(row, cv), { status: 202 });
  } catch (err) {
    return serverError("POST", err);
  }
}

/**
 * PUT `{ draft, approve? }`: save the user's edits, and with `approve: true` (only that) queue
 * the `render-cv` job. Only the text of each line is taken from the body, through
 * `mergeUserEdits`: the entries, their sources, the skills and the flags stay the server's.
 */
export async function PUT(request: Request, { params }: Context) {
  try {
    const found = await owner(params);
    if (found instanceof Response) return found;
    const { userId, id } = found;

    let body: unknown;
    try {
      body = await request.json();
    } catch (err) {
      console.warn("[tailored-resume] PUT body wasn't JSON:", errorName(err));
      return errorResponse(TAILOR_ERRORS.unknown, 400);
    }
    const fields = isRecord(body) ? body : {};
    const approve = fields.approve === true;

    // The edits merge into the stored draft. A failed row may have none to merge into.
    const row = await getTailoredResume(userId, id);
    const saved = row && EDITABLE.includes(row.status) ? readStoredDraft(row.draft) : null;
    if (!row || !saved) return errorResponse(TAILOR_ERRORS.cantEdit, 409);

    const cv = await getCV(userId);
    if (!cv) return errorResponse(TAILOR_ERRORS.noCv, 422);

    const merged = mergeUserEdits(saved, fields.draft, cv);
    if (!merged.ok) return errorResponse(merged.error, 400);

    if (approve) {
      // Experience is cited by position: after a CV edit, lines could land under the wrong job.
      if (isDraftStale(cv.updatedAt, row.createdAt)) {
        return errorResponse(TAILOR_ERRORS.cvChanged, 409);
      }
      const limit = await rateLimitCooldown(`tailor:${userId}`, RATE_LIMIT_MS);
      if (limit.limited) return tooSoon(limit.retryAfterMs);
    }

    if ((await saveUserDraft(userId, id, merged.draft, approve)) === "busy") {
      return errorResponse(TAILOR_ERRORS.cantEdit, 409);
    }
    if (approve) {
      try {
        await enqueueJob(userId, "render-cv", id);
      } catch (err) {
        console.error("[tailored-resume] PUT couldn't queue the render-cv job:", errorName(err));
        await markTailorFailed(userId, id, TAILOR_ERRORS.startFailed, "rendering");
        return errorResponse(TAILOR_ERRORS.startFailed, 500);
      }
    }

    return NextResponse.json(buildTailoredView(await getTailoredResume(userId, id), cv));
  } catch (err) {
    return serverError("PUT", err);
  }
}
