import { NextResponse } from "next/server";

import { buildProgress, cleanWeeklyGoal, progressInputFrom } from "@/lib/progress";
import { readProgressRows } from "@/lib/progress-db";
import { requireUserId } from "@/lib/session";
import { timeZoneFromCookies } from "../../../../src/lib/dates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/progress?goal=5: the candidate's points, level, streak, week and milestones,
 * worked out now from what they have done. Days are counted in their time zone (the `tz`
 * cookie; UTC without it). `goal` is the weekly goal their browser keeps.
 */
export async function GET(request: Request) {
  const userId = await requireUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const goal = cleanWeeklyGoal(new URL(request.url).searchParams.get("goal"));
    const rows = await readProgressRows(userId);
    const progress = buildProgress(
      progressInputFrom(rows),
      new Date(),
      timeZoneFromCookies(request.headers.get("cookie")),
      goal,
    );
    return NextResponse.json({ progress });
  } catch (err) {
    console.error("[progress] couldn't work out progress", err instanceof Error ? err.name : err);
    return NextResponse.json({ error: "Couldn't load your progress." }, { status: 500 });
  }
}
