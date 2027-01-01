/**
 * Each job's fit, kept with it on the person's list: its label, the reason when it is unlikely, its
 * place in the order, and whether it is in the set the AI scores. `fitOf` and `chosen`
 * (job-fit.ts) work them out; they are stored here so a list of 240 jobs isn't worked out again
 * on every request.
 */
import { AppStatus, Prisma } from "@prisma/client";

import { getCV } from "./cv-store.js";
import { db } from "./db.js";
import { candidateFrom, chosen, fitOf } from "./job-fit.js";
import { getPostingFacts } from "./postings.js";
import { getProfile } from "./profile-store.js";
import { wantedTitles } from "./profile-validation.js";

const FIT_WRITE_CHUNK = 500;
/**
 * The jobs the person closed out. They are left out of the chosen set, as a background scoring run
 * leaves them out (`skipClosedOut` in evaluate-run.ts). A job they applied to is not one of them.
 */
const CLOSED_OUT: ReadonlySet<AppStatus> = new Set<AppStatus>([
  AppStatus.Discarded,
  AppStatus.Rejected,
  AppStatus.SKIP,
]);

/**
 * Work out the fit of every job on the user's list and which of them are chosen, and store what
 * changed. Returns how many rows changed. Without a CV nothing is changed.
 *
 * Every row gets a label, or none when no posting has its link. The chosen set is worked out over
 * the jobs the person hasn't closed out (Discarded, Rejected, SKIP): those are never chosen.
 */
export async function refitJobs(userId: string): Promise<number> {
  const [profile, cv] = await Promise.all([getProfile(userId), getCV(userId)]);
  if (!cv) return 0;

  const [rows, unread] = await Promise.all([
    db.application.findMany({
      where: { userId },
      // The order the list came in: jobs that fit the same are chosen in it.
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        url: true,
        role: true,
        status: true,
        manual: true,
        fit: true,
        fitReason: true,
        fitOrder: true,
        chosen: true,
      },
    }),
    // A page that couldn't be read, and no description pasted since. Asked on its own, so the
    // pasted descriptions themselves stay in the database. Whether the posting has been read
    // another way since is settled below, from its facts.
    db.application.findMany({
      where: { userId, jdError: { not: null }, jdText: null },
      select: { id: true },
    }),
  ]);
  if (rows.length === 0) return 0;

  const unreadable = new Set(unread.map(({ id }) => id));
  const known = await getPostingFacts(rows.flatMap(({ url }) => (url ? [url] : [])));
  const candidate = candidateFrom(cv, new Date(), profile ? wantedTitles(profile) : []);

  const jobs = rows.map((row) => {
    const read = known.get(row.url ?? "");
    const fit = read
      ? fitOf({ title: row.role, facts: read.facts, minYears: read.minYears }, candidate)
      : null;
    // Facts are read from a description, so a posting that has them can be scored whatever this
    // row's own page did last time: a scoring run uses the stored description.
    const unread = unreadable.has(row.id) && !read?.facts;
    return { row, fit, manual: row.manual, unreadable: unread };
  });
  const picked = chosen(jobs.filter(({ row }) => !CLOSED_OUT.has(row.status)));

  const changes = jobs.flatMap((job) => {
    const { row, fit } = job;
    const next = {
      fit: fit?.label ?? null,
      fitReason: fit?.reason ?? null,
      fitOrder: fit?.order ?? null,
      chosen: picked.has(job),
    };
    const same =
      row.fit === next.fit &&
      row.fitReason === next.fitReason &&
      row.fitOrder === next.fitOrder &&
      row.chosen === next.chosen;
    return same ? [] : [{ id: row.id, ...next }];
  });

  let changed = 0;
  for (let i = 0; i < changes.length; i += FIT_WRITE_CHUNK) {
    // Each value says its type: a column of NULLs alone would be read as text.
    const values = changes
      .slice(i, i + FIT_WRITE_CHUNK)
      .map(
        (c) =>
          Prisma.sql`(${c.id}::uuid, ${c.fit}::text, ${c.fitReason}::text, ${c.fitOrder}::double precision, ${c.chosen}::boolean)`,
      );
    changed += await db.$executeRaw`
      UPDATE "Application" AS a
      SET fit = v.fit, "fitReason" = v.reason, "fitOrder" = v.place, chosen = v.chosen,
          "updatedAt" = now()
      FROM (VALUES ${Prisma.join(values)}) AS v(id, fit, reason, place, chosen)
      WHERE a.id = v.id AND a."userId" = ${userId}
    `;
  }
  return changed;
}
