/**
 * Tailored résumés against real Postgres and real object storage. The unit tests check the shape
 * of each query against mocks; this runs them through the PrismaPg adapter: the restart after a
 * unique-index clash, `@updatedAt` on `updateMany`, the interactive transaction that marks a PDF
 * ready, the prune's relation filter, the job filters that keep per-job commands out of the way,
 * the cascade, and a PDF streamed from MinIO through the download route.
 *
 * Run it only against an isolated database, with no worker pointed at it: it queues a `tailor`
 * job and claims it. So the suite skips unless the database's name ends in `_test`, and
 * `beforeAll` removes the ECS settings before anything is queued. Its users are
 * `e2e-tailor-<uuid>@test.local`; `afterAll` deletes them (their rows cascade), their jobs and
 * the PDFs it stored.
 *
 * No AI call and no browser: drafts are the shared `VERIFIED` fixture, and the stored PDF is a
 * small hand-made one.
 */
import { randomUUID } from "node:crypto";

import { AppStatus } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { refreshCandidateWhere } from "../../src/lib/background-refresh.js";
import { db } from "../../src/lib/db.js";
import {
  claimNextJob,
  enqueueJob,
  finishJob,
  latestActiveJobForUser,
  latestJobForTarget,
} from "../../src/lib/jobs.js";
import { cvPdfObjectKey, uploadCvPdf } from "../../src/lib/minio.js";
import { targetProblem } from "../../src/lib/pipeline-commands.js";
import { pruneableApplicationsWhere } from "../../src/lib/prune.js";
import { TAILOR_ERRORS } from "../../src/lib/tailor.js";
import {
  getTailoredResume,
  markTailorFailed,
  markTailorReady,
  reconcileTailoredResume,
  saveTailorDraft,
  saveUserDraft,
  startTailoring,
} from "../../src/lib/tailored-resume-store.js";
import { requireUserId } from "@/lib/session";
import { GET as downloadPdf } from "../../web/app/api/applications/[id]/tailored-resume/pdf/route.ts";
import { readDashboardMetrics } from "../../web/lib/metrics-db.ts";
import { readApplications } from "../../web/lib/tracker.ts";
import { VERIFIED } from "../fixtures/tailor.js";
import { s3Delete } from "./setup/clients.js";
import { isolatedDatabase, removeWorkerEnv } from "./setup/isolated-db.js";

// The download route reads the session through the web app's "@/" alias, which vitest doesn't
// resolve. Only the session is a stand-in; storage and the view helpers are the real modules.
vi.mock("@/lib/session", () => ({ requireUserId: vi.fn() }));
vi.mock("@/lib/storage", () => import("../../web/lib/storage.ts"));
vi.mock("@/lib/tailored-resume", () => import("../../web/lib/tailored-resume.ts"));

const URL_PREFIX = "https://e2e-tailor.test/";

const testUserIds: string[] = [];
const storedKeys: string[] = [];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** An onboarded user who would get a background refresh: alerts on, active an hour ago. */
async function makeUser() {
  const user = await db.user.create({
    data: {
      email: `e2e-tailor-${randomUUID()}@test.local`,
      name: "e2e-tailor",
      onboardedAt: new Date(Date.now() - 30 * 24 * 3600_000),
      alertsEnabled: true,
      lastActiveAt: new Date(Date.now() - 3600_000),
    },
  });
  testUserIds.push(user.id);
  return user;
}

/** A scored job the user hasn't touched, on a link no posting has. */
async function makeApp(userId: string) {
  return db.application.create({
    data: {
      userId,
      url: `${URL_PREFIX}${randomUUID()}`,
      date: "2026-12-22",
      company: "e2e-tailor Co",
      role: "Backend Engineer",
      score: "4.2/5",
      scoreNumeric: 4.2,
      status: AppStatus.Evaluated,
      pdf: "❌",
      reportName: "",
    },
  });
}

/** Take a fresh row through drafting and draft to `rendering`, as the worker and the user do. */
async function approvedRow(userId: string, applicationId: string) {
  expect(await startTailoring(userId, applicationId)).toBe("started");
  expect(await saveTailorDraft(userId, applicationId, VERIFIED)).toBe(true);
  expect(await saveUserDraft(userId, applicationId, VERIFIED, true)).toBe("saved");
}

const pdfColumn = async (id: string) =>
  (await db.application.findUniqueOrThrow({ where: { id }, select: { pdf: true } })).pdf;

const withPdf = async (userId: string) => (await readDashboardMetrics(userId)).metrics.withPdf;

/**
 * A small but valid PDF, padded with comment lines so the download crosses several stream
 * chunks.
 */
const PDF_BYTES = Buffer.from(
  "%PDF-1.4\n" +
    "1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n" +
    "2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\n" +
    `%${"e2e-tailor padding ".repeat(60)}\n`.repeat(200) +
    "trailer<</Root 1 0 R>>\n%%EOF\n",
  "latin1",
);

const ISOLATED = isolatedDatabase("tailored-resume.e2e");
let restoreWorkerEnv = () => {};

describe.skipIf(!ISOLATED)("tailored résumés (live Postgres and MinIO)", () => {
  beforeAll(() => {
    restoreWorkerEnv = removeWorkerEnv();
  });

  afterAll(async () => {
    await s3Delete(...storedKeys);
    await db.job.deleteMany({ where: { userId: { in: testUserIds } } });
    // Their applications cascade, and the tailored résumés with them.
    await db.user.deleteMany({ where: { id: { in: testUserIds } } });
    await db.$disconnect();
    restoreWorkerEnv();
  });

  it("starts, is busy, fails, then restarts with a fresh createdAt and no draft", async () => {
    const user = await makeUser();
    const app = await makeApp(user.id);
    const startedAt = new Date(Date.now() - 60_000);

    expect(await startTailoring(user.id, app.id, startedAt)).toBe("started");
    expect(await getTailoredResume(user.id, app.id)).toMatchObject({
      status: "drafting",
      draft: null,
      createdAt: startedAt,
    });
    // The second create hits the unique index (P2002); a drafting row can't be restarted.
    expect(await startTailoring(user.id, app.id)).toBe("busy");

    expect(await saveTailorDraft(user.id, app.id, VERIFIED)).toBe(true);
    expect(await saveUserDraft(user.id, app.id, VERIFIED, true)).toBe("saved");
    expect(await startTailoring(user.id, app.id)).toBe("busy"); // rendering
    await markTailorFailed(user.id, app.id, TAILOR_ERRORS.pdfFailed, "drafting"); // wrong state: no-op
    expect((await getTailoredResume(user.id, app.id))?.status).toBe("rendering");
    await markTailorFailed(user.id, app.id, TAILOR_ERRORS.pdfFailed, "rendering");
    const failed = await getTailoredResume(user.id, app.id);
    expect(failed).toMatchObject({ status: "failed", error: TAILOR_ERRORS.pdfFailed });
    expect(failed?.draft).toEqual(VERIFIED);
    expect(failed?.approvedAt).toBeInstanceOf(Date);

    // The render job that failed, finished before the user tries again.
    const oldJob = await db.job.create({
      data: {
        userId: user.id,
        command: "render-cv",
        target: app.id,
        status: "Failed",
        finishedAt: new Date(),
      },
    });
    await sleep(20);

    const restartedAt = new Date();
    expect(await startTailoring(user.id, app.id, restartedAt)).toBe("started");
    const restarted = await getTailoredResume(user.id, app.id);
    expect(restarted).toMatchObject({
      status: "drafting",
      draft: null,
      error: null,
      approvedAt: null,
      createdAt: restartedAt,
    });
    // `updateMany` moves `@updatedAt`, so the old failed job says nothing about the fresh row.
    expect(restarted!.updatedAt.getTime()).toBeGreaterThan(failed!.updatedAt.getTime());
    expect(restarted!.updatedAt.getTime()).toBeGreaterThan(oldJob.finishedAt!.getTime());
    expect(await latestJobForTarget(user.id, app.id)).toMatchObject({ id: oldJob.id });
    expect(await reconcileTailoredResume(user.id, app.id)).toMatchObject({ status: "drafting" });

    // A job that failed after the restart does make the row stuck.
    const newJob = await db.job.create({
      data: {
        userId: user.id,
        command: "tailor",
        target: app.id,
        status: "Failed",
        finishedAt: new Date(restarted!.updatedAt.getTime() + 1_000),
      },
    });
    expect(await latestJobForTarget(user.id, app.id)).toMatchObject({ id: newJob.id });
    expect(await reconcileTailoredResume(user.id, app.id, new Date())).toMatchObject({
      status: "failed",
      error: TAILOR_ERRORS.stuck,
    });
  });

  it("approves a draft, marks it ready and counts the PDF, in one transaction", async () => {
    const user = await makeUser();
    const app = await makeApp(user.id);
    const other = await makeApp(user.id);
    const countBefore = await withPdf(user.id);

    await approvedRow(user.id, app.id);
    const rendering = await getTailoredResume(user.id, app.id);
    expect(rendering).toMatchObject({ status: "rendering", draft: VERIFIED });
    expect(rendering?.approvedAt).toBeInstanceOf(Date);

    const key = cvPdfObjectKey(user.id, app.id);
    expect(await markTailorReady(user.id, app.id, key)).toBe(true);
    expect(await getTailoredResume(user.id, app.id)).toMatchObject({
      status: "ready",
      pdfKey: key,
      error: null,
    });
    expect(await pdfColumn(app.id)).toBe("✅");
    expect(await withPdf(user.id)).toBe(countBefore + 1);

    // A row that isn't rendering: false, and the application is left alone.
    expect(await startTailoring(user.id, other.id)).toBe("started");
    expect(await saveTailorDraft(user.id, other.id, VERIFIED)).toBe(true);
    expect(await markTailorReady(user.id, other.id, cvPdfObjectKey(user.id, other.id))).toBe(false);
    expect(await getTailoredResume(user.id, other.id)).toMatchObject({
      status: "draft",
      pdfKey: null,
    });
    expect(await pdfColumn(other.id)).toBe("❌");
    // The ready row isn't rendering any more either.
    expect(await markTailorReady(user.id, app.id, key)).toBe(false);
    expect(await withPdf(user.id)).toBe(countBefore + 1);
  });

  it("the prune keeps a job with a tailored résumé and deletes its untouched twin", async () => {
    const user = await makeUser();
    const kept = await makeApp(user.id);
    const twin = await makeApp(user.id);
    expect(await startTailoring(user.id, kept.id)).toBe("started");

    // Neither link is an active posting, so both are stale. The same two queries as
    // matchNewPostingsForUser: find the pruneable rows, then delete under the same filter.
    const where = pruneableApplicationsWhere(user.id);
    const pruneable = (await db.application.findMany({ where, select: { id: true } })).map(
      (a) => a.id,
    );
    expect(pruneable).toContain(twin.id);
    expect(pruneable).not.toContain(kept.id);

    const { count } = await db.application.deleteMany({
      where: { ...where, id: { in: [kept.id, twin.id] } },
    });
    expect(count).toBe(1);
    expect(await db.application.findUnique({ where: { id: twin.id } })).toBeNull();
    expect(await db.application.findUnique({ where: { id: kept.id } })).not.toBeNull();
  });

  it("a queued tailor job doesn't block the user's runs or their background refresh", async () => {
    const user = await makeUser();
    const app = await makeApp(user.id);
    const now = new Date();
    const picked = () => db.user.count({ where: { id: user.id, ...refreshCandidateWhere(now) } });

    try {
      const tailor = await enqueueJob(user.id, "tailor", app.id);
      expect(tailor).toMatchObject({ status: "Queued", command: "tailor", target: app.id });
      expect(await latestActiveJobForUser(user.id)).toBeNull();
      expect(await picked()).toBe(1);
      expect(await latestJobForTarget(user.id, app.id)).toMatchObject({ id: tailor.id });

      // A render job is ignored the same way, and is now the newest for the job.
      await sleep(5);
      const render = await enqueueJob(user.id, "render-cv", app.id);
      expect(await latestActiveJobForUser(user.id)).toBeNull();
      expect(await picked()).toBe(1);
      expect(await latestJobForTarget(user.id, app.id)).toMatchObject({ id: render.id });

      // The control: a queued scan is the user's run, and holds off their refresh.
      await sleep(5);
      const scan = await enqueueJob(user.id, "scan:fallback");
      expect(scan.target).toBeNull();
      expect(await latestActiveJobForUser(user.id)).toMatchObject({ id: scan.id });
      expect(await picked()).toBe(0);
      expect(await latestJobForTarget(user.id, app.id)).toMatchObject({ id: render.id });
    } finally {
      // The claim test below needs an empty queue.
      await db.job.deleteMany({ where: { userId: user.id } });
    }
  });

  it("readApplications maps tailorStatus, and tailoredPdf follows the stored key", async () => {
    const user = await makeUser();
    const none = await makeApp(user.id);
    const draft = await makeApp(user.id);
    const ready = await makeApp(user.id);
    const again = await makeApp(user.id);
    const edited = await makeApp(user.id);
    const retried = await makeApp(user.id);
    const keyless = await makeApp(user.id);

    expect(await startTailoring(user.id, draft.id)).toBe("started");
    expect(await saveTailorDraft(user.id, draft.id, VERIFIED)).toBe(true);
    for (const app of [ready, again, edited, retried]) {
      await approvedRow(user.id, app.id);
      expect(await markTailorReady(user.id, app.id, cvPdfObjectKey(user.id, app.id))).toBe(true);
    }
    // P5-FW-I1: once a PDF is stored, its key stays on the row whatever happens next, and the
    // last PDF stays on offer: approved again, edited, or a "Tailor again" that failed.
    expect(await saveUserDraft(user.id, again.id, VERIFIED, true)).toBe("saved");
    expect(await saveUserDraft(user.id, edited.id, VERIFIED, false)).toBe("saved");
    expect(await startTailoring(user.id, retried.id)).toBe("started");
    await markTailorFailed(user.id, retried.id, TAILOR_ERRORS.aiFailed, "drafting");
    // The key decides, not the status: a ready row with no key (the store never writes one)
    // offers nothing.
    await approvedRow(user.id, keyless.id);
    await db.tailoredResume.updateMany({
      where: { userId: user.id, applicationId: keyless.id },
      data: { status: "ready" },
    });

    const { applications } = await readApplications(user.id);
    const view = (id: string) => {
      const row = applications.find((a) => a.num === id);
      return { tailorStatus: row?.tailorStatus, tailoredPdf: row?.tailoredPdf };
    };
    expect(view(none.id)).toEqual({ tailorStatus: null, tailoredPdf: false });
    expect(view(draft.id)).toEqual({ tailorStatus: "draft", tailoredPdf: false });
    expect(view(ready.id)).toEqual({ tailorStatus: "ready", tailoredPdf: true });
    expect(view(again.id)).toEqual({ tailorStatus: "rendering", tailoredPdf: true });
    expect(view(edited.id)).toEqual({ tailorStatus: "draft", tailoredPdf: true });
    expect(view(retried.id)).toEqual({ tailorStatus: "failed", tailoredPdf: true });
    expect(view(keyless.id)).toEqual({ tailorStatus: "ready", tailoredPdf: false });

    // The row's icon and "With PDF" agree: the jobs with ✅ are exactly the jobs with a PDF.
    const ticked = await db.application.findMany({
      where: { userId: user.id, pdf: { contains: "✅" } },
      select: { id: true },
    });
    const withIcon = applications.filter((a) => a.tailoredPdf).map((a) => a.num);
    expect(withIcon.sort()).toEqual(ticked.map((a) => a.id).sort());
    expect(await withPdf(user.id)).toBe(4);
  });

  it("deleting the application deletes its tailored résumé", async () => {
    const user = await makeUser();
    const app = await makeApp(user.id);
    expect(await startTailoring(user.id, app.id)).toBe("started");
    expect(await db.tailoredResume.count({ where: { applicationId: app.id } })).toBe(1);

    await db.application.delete({ where: { id: app.id } });
    expect(await db.tailoredResume.count({ where: { applicationId: app.id } })).toBe(0);
  });

  it("streams the stored PDF from storage, still after an edit, and 404 before there is one", async () => {
    const user = await makeUser();
    const app = await makeApp(user.id);
    vi.mocked(requireUserId).mockResolvedValue(user.id);
    const download = () =>
      downloadPdf(new Request(`http://localhost/api/applications/${app.id}/tailored-resume/pdf`), {
        params: Promise.resolve({ id: app.id }),
      });
    /** The response is the stored PDF, byte for byte. */
    async function expectStoredPdf(res: Response) {
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("application/pdf");
      expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename=".+\.pdf"$/);
      const body = Buffer.from(await res.arrayBuffer());
      expect(body.subarray(0, 5).toString("latin1")).toBe("%PDF-");
      expect(Number(res.headers.get("content-length"))).toBe(body.length);
      expect(body.equals(PDF_BYTES)).toBe(true);
    }

    expect(await startTailoring(user.id, app.id)).toBe("started");
    expect(await saveTailorDraft(user.id, app.id, VERIFIED)).toBe(true);
    const early = await download();
    expect(early.status).toBe(404);
    expect(await early.json()).toEqual({ error: "No PDF yet" });

    expect(await saveUserDraft(user.id, app.id, VERIFIED, true)).toBe("saved");
    const key = await uploadCvPdf(user.id, app.id, PDF_BYTES);
    storedKeys.push(key);
    expect(key).toBe(cvPdfObjectKey(user.id, app.id));
    expect(await markTailorReady(user.id, app.id, key)).toBe(true);
    await expectStoredPdf(await download());

    // P5-FW-I1: an edit sends the row back to draft and keeps the key; the last PDF still
    // downloads. So does a "Tailor again" that failed.
    expect(await saveUserDraft(user.id, app.id, VERIFIED, false)).toBe("saved");
    expect(await getTailoredResume(user.id, app.id)).toMatchObject({
      status: "draft",
      pdfKey: key,
    });
    await expectStoredPdf(await download());

    expect(await startTailoring(user.id, app.id)).toBe("started");
    await markTailorFailed(user.id, app.id, TAILOR_ERRORS.aiFailed, "drafting");
    expect(await getTailoredResume(user.id, app.id)).toMatchObject({
      status: "failed",
      pdfKey: key,
    });
    await expectStoredPdf(await download());
  });

  it("fails a tailor job that names no job, in both its error and its log", async () => {
    const user = await makeUser();
    // The worker's runJob starts its loop on import, so this runs its first two steps by hand:
    // claim the job, then fail it with `targetProblem`'s message, as runJob does.
    expect(await db.job.count({ where: { status: "Queued" } })).toBe(0); // isolated DB only
    const queued = await enqueueJob(user.id, "tailor");
    expect(queued.target).toBeNull();

    const claimed = await claimNextJob();
    expect(claimed).toMatchObject({ id: queued.id, status: "Running", attempts: 1 });
    const problem = targetProblem(claimed!);
    expect(problem).toBe("tailor needs the id of the job it acts on.");
    expect(
      await finishJob(claimed!.id, claimed!.attempts, "Failed", { error: problem, log: problem! }),
    ).toBe(true);

    expect(await db.job.findUniqueOrThrow({ where: { id: queued.id } })).toMatchObject({
      status: "Failed",
      error: "tailor needs the id of the job it acts on.",
      log: "tailor needs the id of the job it acts on.",
    });
    // With an application id the same job has no problem.
    expect(targetProblem({ command: "tailor", target: randomUUID() })).toBeNull();
  });
});
