import { NextResponse } from "next/server";

import { isUuid } from "../../../../../src/lib/pipeline-commands";
import { requireUserId } from "@/lib/session";
import { readApplicationDetails } from "@/lib/tracker";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * What the evaluation found out about one job, for its opened row: the list leaves it out. Another
 * user's job gets the same 404 as a missing one.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const { id } = await params;
    const details = isUuid(id) ? await readApplicationDetails(userId, id) : null;
    if (!details) return NextResponse.json({ error: "Job not found" }, { status: 404 });
    return NextResponse.json({ details });
  } catch (err) {
    console.error(
      "[applications] couldn't read a job's details:",
      err instanceof Error ? err.name : "unknown error",
    );
    return NextResponse.json({ error: "Couldn't load the details" }, { status: 500 });
  }
}
