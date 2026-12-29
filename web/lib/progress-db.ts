import { AppStatus } from "@prisma/client";

import { db } from "../../src/lib/db";
import { MAX_PROGRESS_EVENTS, type ProgressRows } from "./progress";

/**
 * The rows the progress panel is worked out from: four small reads, none of them over the
 * candidate's whole list of scanned jobs. Only applications that were sent or settled are
 * read, and only the newest events.
 */
export async function readProgressRows(userId: string): Promise<ProgressRows> {
  const [user, applications, events, resumes] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { onboardedAt: true } }),
    db.application.findMany({
      where: {
        userId,
        status: {
          in: [
            AppStatus.Applied,
            AppStatus.Responded,
            AppStatus.Interview,
            AppStatus.Offer,
            AppStatus.Rejected,
            AppStatus.Discarded,
          ],
        },
      },
      select: { id: true, status: true, appliedAt: true },
    }),
    db.applicationEvent.findMany({
      where: { userId },
      orderBy: { at: "desc" },
      take: MAX_PROGRESS_EVENTS,
      select: { applicationId: true, kind: true, toStatus: true, at: true },
    }),
    db.tailoredResume.findMany({
      where: { userId, pdfKey: { not: null } },
      select: { approvedAt: true, updatedAt: true },
    }),
  ]);

  return {
    onboarded: Boolean(user?.onboardedAt),
    applications,
    events,
    resumes: resumes.map((resume) => resume.approvedAt ?? resume.updatedAt),
  };
}
