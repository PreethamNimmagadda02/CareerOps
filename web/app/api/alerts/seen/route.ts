import { NextResponse } from "next/server";

import { markAlertsSeen } from "../../../../../src/lib/alerts";
import { requireUserId } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST /api/alerts/seen — "Mark all as seen": everything scored so far stops counting as new. */
export async function POST() {
  const userId = await requireUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    await markAlertsSeen(userId, new Date());
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
