import { NextResponse } from "next/server";

import { setAlertsEnabled } from "../../../../src/lib/alerts";
import { db } from "../../../../src/lib/db";
import { cancelBackgroundJobs } from "../../../../src/lib/jobs";
import { getProfile, patchProfile } from "../../../../src/lib/profile-store";
import { getCV, patchCV } from "../../../../src/lib/cv-store";
import { cleanProfilePatch } from "../../../../src/lib/profile-validation";
import { rejudgeAfterProfileSave } from "@/lib/eligibility-rejudge";
import { changesJobMatching, removeMisfitsAfterSave } from "@/lib/misfit-removal";
import { requireUserId } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// What the page needs to know about the user. GET and PATCH answer with the same fields.
const USER_SELECT = {
  id: true,
  name: true,
  email: true,
  image: true,
  resumeKey: true,
  resumeUpdatedAt: true,
  alertsEnabled: true,
} as const;

async function safeGetProfile(userId: string) {
  try { return await getProfile(userId); } catch { return null; }
}

async function safeGetCV(userId: string) {
  try { return await getCV(userId); } catch { return null; }
}

export async function GET() {
  const userId = await requireUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const [user, profile, cv] = await Promise.all([
      db.user.findUnique({
        where: { id: userId },
        select: USER_SELECT,
      }),
      safeGetProfile(userId),
      safeGetCV(userId),
    ]);

    if (!user) return NextResponse.json({ error: "User not found" }, { status: 404 });
    return NextResponse.json({ user, profile, cv });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const userId = await requireUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const body = (await request.json()) as {
      name?: string;
      profile?: Record<string, unknown>;
      cv?: Record<string, unknown>;
      alertsEnabled?: unknown;
    };

    if (typeof body.name === "string") {
      const trimmed = body.name.trim();
      await db.user.update({
        where: { id: userId },
        data: { name: trimmed || null, updatedAt: new Date() },
      });
    }

    // Before the read below, so the answer carries the new value. Anything that
    // isn't true or false is ignored, as a bad name or profile is.
    if (typeof body.alertsEnabled === "boolean") {
      await setAlertsEnabled(userId, body.alertsEnabled);
    }

    // Off means off: stop a refresh that is already queued or running. If this
    // fails the switch is still saved, and a queued refresh checks it first.
    if (body.alertsEnabled === false) {
      try {
        await cancelBackgroundJobs(userId);
      } catch (err) {
        console.error(
          `[alerts] could not cancel the background refresh for user ${userId}:`,
          err instanceof Error ? err.message : "unknown error",
        );
      }
    }

    if (body.profile && typeof body.profile === "object") {
      await patchProfile(
        userId,
        cleanProfilePatch(body.profile) as Parameters<typeof patchProfile>[1],
      );
    }

    if (body.cv && typeof body.cv === "object") {
      await patchCV(userId, body.cv as Parameters<typeof patchCV>[1]);
    }

    const [user, profile, cv] = await Promise.all([
      db.user.findUnique({
        where: { id: userId },
        select: USER_SELECT,
      }),
      safeGetProfile(userId),
      safeGetCV(userId),
    ]);

    // Their visa status, country, target pay or years of work may have changed: bring each
    // job's stored status and score in line. This never fails the save.
    if ([body.profile, body.cv].some((part) => part && typeof part === "object")) {
      await rejudgeAfterProfileSave(userId, profile, cv);
    }

    // New job preferences: the scanned jobs that no longer fit them are deleted, so
    // the list shows only matching jobs. The page tells the user how many went.
    const removedJobs = changesJobMatching(body.profile)
      ? await removeMisfitsAfterSave(userId, profile)
      : 0;

    return NextResponse.json({ user, profile, cv, removedJobs });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
