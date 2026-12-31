import { after, NextResponse } from "next/server";

import { touchLastActive } from "../../../../src/lib/alerts";
import { timeZoneFromCookies } from "../../../../src/lib/dates";
import {
  addManualApplication,
  readApplications,
  recordFollowUp,
  recordReferralDraft,
  saveJobDescription,
  undoStatusChange,
  updateApplicationNotes,
  updateApplicationStatus,
} from "@/lib/tracker";
import { loadEligibilityContext } from "@/lib/eligibility-view";
import { compressedJson } from "@/lib/json-response";
import { JD_PASTE_MAX_CHARS, JD_PASTE_MIN_CHARS, NOTES_MAX_CHARS } from "@/lib/limits";
import { readBody, unreadableBody } from "@/lib/request-body";
import { serverError } from "@/lib/server-error";
import { requireUserId } from "@/lib/session";
import { STATUS_OPTIONS } from "@/lib/status";
import { wakeWorker } from "@/lib/wake-worker";
import { AppStatus } from "@prisma/client";

/**
 * A string field from the request body, minus NUL characters: Postgres can't
 * store them, so one would fail the whole save with a server error.
 */
function bodyText(value: unknown): string | undefined {
  return typeof value === "string" ? value.replace(/\u0000/g, "") : undefined;
}

/** Why a pasted job description can't be saved, or null when it can. */
function jdTextProblem(jdText: string): string | null {
  const length = jdText.trim().length;
  if (length < JD_PASTE_MIN_CHARS) {
    return `Paste the whole job description (at least ${JD_PASTE_MIN_CHARS} characters).`;
  }
  if (length > JD_PASTE_MAX_CHARS) {
    return `That's over ${JD_PASTE_MAX_CHARS.toLocaleString("en-US")} characters. Paste just the job description.`;
  }
  return null;
}

const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isUuid = (value: unknown): value is string => typeof value === "string" && UUID_RE.test(value);

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const userId = await requireUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const { searchParams } = new URL(request.url);
    const limitParam = searchParams.get("limit");
    const cursor = searchParams.get("cursor");
    const limit = limitParam ? Number(limitParam) : undefined;
    const sinceParam = searchParams.get("scoredSince");
    const scoredSince = sinceParam === null ? undefined : new Date(sinceParam);
    // Postgres can't take every year that JavaScript can. NaN isn't in the range either.
    const year = scoredSince?.getUTCFullYear();
    if (year !== undefined && !(year >= 1970 && year <= 9999)) {
      return NextResponse.json(
        { error: "scoredSince must be a date and time." },
        { status: 400 },
      );
    }

    if (cursor && !isUuid(cursor)) {
      return NextResponse.json({ error: "cursor must be a nextCursor." }, { status: 400 });
    }
    const read = loadEligibilityContext(userId).then((eligibility) =>
      readApplications(userId, {
        limit: Number.isFinite(limit) ? limit : undefined,
        cursor,
        ...(scoredSince && { scoredSince }),
        eligibility,
      }),
    );
    // The list asks for new scores by itself: that is no visit.
    if (scoredSince) return await compressedJson(request, await read);
    if (!cursor) after(() => wakeWorker(userId));

    // Recording that the user is here runs beside the read, so it adds no wait,
    // and a failure to record it never fails the read.
    const [page] = await Promise.all([
      read,
      touchLastActive(userId, new Date()).catch((err) => {
        console.error(
          `[alerts] could not record activity for user ${userId}:`,
          err instanceof Error ? err.message : "unknown error",
        );
        return false;
      }),
    ]);
    return await compressedJson(request, page);
  } catch (err) {
    return serverError("[applications] GET", err);
  }
}

export async function PATCH(request: Request) {
  const userId = await requireUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const body: null | {
      num?: string;
      reportNumber?: string;
      newStatus?: string;
      notes?: unknown;
      jdText?: unknown;
      followUp?: unknown;
      referralCopied?: unknown;
      undoChange?: unknown;
    } = await readBody(request);
    if (!body) return unreadableBody();
    // A `num` that isn't a string counts as no `num` at all.
    const num = typeof body.num === "string" ? body.num : undefined;
    // Taking a status change back comes alone.
    if (body.undoChange !== undefined) {
      const { undoChange, ...rest } = body;
      if (!num || !isUuid(undoChange) || Object.keys(rest).length > 1) {
        return NextResponse.json({ error: "Send num and undoChange." }, { status: 400 });
      }
      const now = await undoStatusChange({ userId, num, changeId: undoChange });
      if (!now) return NextResponse.json({ error: "Application not found" }, { status: 404 });
      return NextResponse.json({
        ok: true,
        ...now,
        appliedAt: now.appliedAt?.toISOString() ?? null,
      });
    }
    // Any combination of the updates may arrive in one request.
    const notes = bodyText(body.notes) ?? null;
    const jdText = bodyText(body.jdText) ?? null;
    const newStatus = body.newStatus || null;
    const followUp = body.followUp ?? null;
    const referralCopied = body.referralCopied === true;

    if (
      newStatus === null &&
      notes === null &&
      jdText === null &&
      followUp === null &&
      !referralCopied
    ) {
      return NextResponse.json(
        { error: "Send newStatus, notes, jdText, followUp or referralCopied to update." },
        { status: 400 },
      );
    }
    if (newStatus !== null && !(STATUS_OPTIONS as readonly string[]).includes(newStatus)) {
      return NextResponse.json(
        { error: `Invalid status. Allowed: ${STATUS_OPTIONS.join(", ")}` },
        { status: 400 },
      );
    }
    if (followUp !== null && followUp !== "done" && followUp !== "dismiss") {
      return NextResponse.json({ error: "Unknown follow-up action." }, { status: 400 });
    }
    if (newStatus !== null && num === undefined && !body.reportNumber) {
      return NextResponse.json({ error: "Provide either num or reportNumber" }, { status: 400 });
    }
    if ((notes !== null || jdText !== null || followUp !== null || referralCopied) && !num) {
      return NextResponse.json({ error: "num is required" }, { status: 400 });
    }
    if (notes !== null && notes.length > NOTES_MAX_CHARS) {
      return NextResponse.json(
        { error: `Notes can be at most ${NOTES_MAX_CHARS.toLocaleString("en-US")} characters.` },
        { status: 400 },
      );
    }
    const jdProblem = jdText !== null ? jdTextProblem(jdText) : null;
    if (jdProblem) return NextResponse.json({ error: jdProblem }, { status: 400 });

    const notFound = () => NextResponse.json({ error: "Application not found" }, { status: 404 });
    // One response for every field that was sent; each field adds its own key.
    const response: {
      ok: true;
      status?: AppStatus;
      appliedAt?: string | null;
      changeId?: string | null;
      lastFollowUpAt?: string;
    } = { ok: true };
    if (newStatus !== null) {
      const changed = await updateApplicationStatus({
        userId,
        num,
        reportNumber: body.reportNumber,
        newStatus: newStatus as AppStatus,
      });
      if (!changed) return notFound();
      response.status = changed.status;
      response.appliedAt = changed.appliedAt?.toISOString() ?? null;
      response.changeId = changed.changeId;
    }
    if (notes !== null && !(await updateApplicationNotes({ userId, num: num!, notes }))) {
      return notFound();
    }
    if (jdText !== null && !(await saveJobDescription({ userId, num: num!, jdText }))) {
      return notFound();
    }
    if (followUp !== null) {
      const stamped = await recordFollowUp({ userId, num: num!, action: followUp });
      if (!stamped) {
        return NextResponse.json(
          { error: "This job's status has changed. Refresh to see the latest." },
          { status: 404 },
        );
      }
      response.lastFollowUpAt = stamped.toISOString();
    }
    if (referralCopied && !(await recordReferralDraft({ userId, num: num! }))) {
      return notFound();
    }

    return NextResponse.json(response);
  } catch (err) {
    return serverError("[applications] PATCH", err);
  }
}

/** POST /api/applications — track a job the user found themselves. */
export async function POST(request: Request) {
  const userId = await requireUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const body: null | {
      url?: unknown;
      company?: unknown;
      role?: unknown;
      location?: unknown;
      jdText?: unknown;
    } = await readBody(request);
    if (!body) return unreadableBody();
    const url = bodyText(body.url);
    if (!url) {
      return NextResponse.json({ error: "Paste the job's link." }, { status: 400 });
    }
    // The description is optional; when given it must be one worth scoring.
    const jdText = bodyText(body.jdText)?.trim() || undefined;
    const jdProblem = jdText ? jdTextProblem(jdText) : null;
    if (jdProblem) return NextResponse.json({ error: jdProblem }, { status: 400 });
    const result = await addManualApplication({
      userId,
      url,
      company: bodyText(body.company),
      role: bodyText(body.role),
      location: bodyText(body.location),
      jdText,
      // The day the row is stamped with is the user's, not the server's.
      timeZone: timeZoneFromCookies(request.headers.get("cookie")) ?? undefined,
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ id: result.id }, { status: 201 });
  } catch (err) {
    return serverError("[applications] POST", err);
  }
}
