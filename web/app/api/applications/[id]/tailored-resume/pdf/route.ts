import { NextResponse } from "next/server";

import { cvPdfObjectKey } from "../../../../../../../src/lib/minio";
import { isUuid } from "../../../../../../../src/lib/pipeline-commands";
import { TAILOR_ERRORS } from "../../../../../../../src/lib/tailor";
import {
  getOwnedApplication,
  getTailoredResume,
} from "../../../../../../../src/lib/tailored-resume-store";
import { requireUserId } from "@/lib/session";
import { openCvPdf } from "@/lib/storage";
import { cvPdfFilename } from "@/lib/tailored-resume";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const errorResponse = (error: string, status: number) => NextResponse.json({ error }, { status });

/**
 * GET: the tailored résumé PDF, streamed as a download. Only the user's own application, only a
 * `ready` row, and only the object at this user's key for this application.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const userId = await requireUserId();
    if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    // Postgres would throw on an id that isn't a UUID. Another user's application gets the same
    // 404 as a missing one.
    if (!isUuid(id)) return errorResponse(TAILOR_ERRORS.noApplication, 404);
    const app = await getOwnedApplication(userId, id);
    if (!app) return errorResponse(TAILOR_ERRORS.noApplication, 404);

    // An edit or "Tailor again" leaves the old key on the row, but that PDF no longer matches
    // the draft: only a ready row's PDF is served.
    const row = await getTailoredResume(userId, id);
    if (!row || row.status !== "ready" || !row.pdfKey) {
      return errorResponse(TAILOR_ERRORS.noDraft, 409);
    }
    // Stream only the object this user's PDF for this job is stored at, whatever the row says.
    const key = cvPdfObjectKey(userId, id);
    if (row.pdfKey !== key) return errorResponse("No PDF yet", 404);
    const pdf = await openCvPdf(key);
    if (!pdf) return errorResponse("No PDF yet", 404);

    const { stream, size } = pdf;
    return new Response(stream, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${cvPdfFilename(app.company)}"`,
        "Cache-Control": "private, no-store",
        ...(size ? { "Content-Length": String(size) } : {}),
      },
    });
  } catch (err) {
    // Only the error's name: messages can carry user data.
    console.error("[tailored-resume] GET pdf failed:", err instanceof Error ? err.name : "unknown");
    return errorResponse(TAILOR_ERRORS.unknown, 500);
  }
}
