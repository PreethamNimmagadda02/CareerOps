import { ACCOUNT_ERRORS, deleteAccount } from "../../../../../src/lib/account";
import { isDeleteConfirmed } from "@/lib/account-delete";
import { isCrossSite, isJsonBody } from "@/lib/request-guards";
import { requireUserId } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const errorResponse = (error: string, status: number) => Response.json({ error }, { status });

/**
 * POST `{ "confirm": "DELETE" }`: delete the signed-in user's whole account. Only the session's
 * user, whatever else the body names.
 *
 * Deleting can't be undone, so besides the `SameSite=Lax` session cookie this refuses a request
 * from another site (403) and a body not sent as JSON (415), both before the body is read. A run
 * that is still stopping answers 409 with nothing deleted (after a wait of up to ~15 s); a step
 * that fails answers 500, and pressing delete again picks up where it stopped.
 */
export async function POST(request: Request) {
  try {
    const userId = await requireUserId();
    if (!userId) return errorResponse("Unauthorized", 401);
    if (isCrossSite(request.headers)) return errorResponse("Forbidden", 403);
    if (!isJsonBody(request.headers)) return errorResponse("Expected JSON", 415);

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return errorResponse(ACCOUNT_ERRORS.confirm, 400);
    }
    if (!isDeleteConfirmed(body)) return errorResponse(ACCOUNT_ERRORS.confirm, 400);

    const result = await deleteAccount(userId);
    if (result === "busy") return errorResponse(ACCOUNT_ERRORS.busy, 409);
    return Response.json({ ok: true });
  } catch (err) {
    // Only the error's name: messages can carry user data.
    console.error("[account] delete failed:", err instanceof Error ? err.name : "unknown");
    return errorResponse(ACCOUNT_ERRORS.deleteFailed, 500);
  }
}
