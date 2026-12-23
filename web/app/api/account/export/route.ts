import { ACCOUNT_ERRORS, exportAccount, exportFilename } from "../../../../../src/lib/account";
import { rateLimitCooldown } from "@/lib/kv";
import { requireUserId } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One download per user per 10 seconds, like the pipeline and tailor routes. */
const RATE_LIMIT_MS = 10_000;

const errorResponse = (error: string, status: number, headers?: HeadersInit) =>
  Response.json({ error }, { status, headers });

/**
 * GET: everything CareerOps keeps about the signed-in user, as one JSON attachment named for
 * today's UTC date. Only the session's user: the request names no one.
 */
export async function GET() {
  try {
    const userId = await requireUserId();
    if (!userId) return errorResponse("Unauthorized", 401);

    const { limited, retryAfterMs } = await rateLimitCooldown(`export:${userId}`, RATE_LIMIT_MS);
    if (limited) {
      return errorResponse(ACCOUNT_ERRORS.tooMany, 429, {
        "Retry-After": `${Math.ceil(retryAfterMs / 1000)}`,
      });
    }

    const now = new Date();
    const data = await exportAccount(userId, now);
    if (!data) return errorResponse(ACCOUNT_ERRORS.notFound, 404);

    // No indentation: a heavy user's file must stay under API Gateway's 10 MB response limit.
    return new Response(JSON.stringify(data), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${exportFilename(now)}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    // Only the error's name: messages can carry user data.
    console.error("[account] export failed:", err instanceof Error ? err.name : "unknown");
    return errorResponse(ACCOUNT_ERRORS.exportFailed, 500);
  }
}
