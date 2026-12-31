import { NextResponse } from "next/server";

import { ALERT_STRIP_LIMIT, newMatchesForUser } from "../../../../src/lib/alerts";
import { serverError } from "@/lib/server-error";
import { requireUserId } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/alerts — the jobs that became a good match since the user last looked. */
export async function GET() {
  const userId = await requireUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const { count, items } = await newMatchesForUser(userId, ALERT_STRIP_LIMIT);
    return NextResponse.json({ count, items });
  } catch (err) {
    return serverError("[alerts] GET", err);
  }
}
