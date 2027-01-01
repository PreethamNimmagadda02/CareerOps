/**
 * Account export and delete against real Postgres and MinIO. The unit tests check each step against
 * mocks; this runs them through the PrismaPg adapter and the S3 client: what the export leaves out (sign-in tokens, job logs, another user's rows), the cascade
 * from the `User` row, the deletion of every object version in the three folders, a user whose id
 * starts with another's, and the "busy" answer while a worker is still checked in.
 *
 * Run it only against an isolated database, with no worker pointed at it: it queues and runs jobs
 * for its users. So the suite skips unless the database's name ends in `_test`, and `beforeAll`
 * removes the ECS settings before anything is queued. Its users are
 * `e2e-account-<uuid>` (and the first one's id plus an `x`); `afterAll` deletes whatever is left of
 * them, the shared rows it made and its stored files.
 *
 * No AI call and no browser: the documents are the shared fixtures, and the stored files are
 * small strings.
 */
import { randomUUID } from "node:crypto";

import { DeleteObjectsCommand, ListObjectVersionsCommand } from "@aws-sdk/client-s3";
import { AppStatus } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { deleteAccount, exportAccount } from "../../src/lib/account.js";
import { getCV, putCV } from "../../src/lib/cv-store.js";
import { db } from "../../src/lib/db.js";
import { getProfile, putProfile } from "../../src/lib/profile-store.js";
import { BUCKET, rawS3, s3Delete, s3Exists, s3Put } from "./setup/clients.js";
import { e2eUserId, makeCV, makeProfile } from "./setup/fixtures.js";
import { isolatedDatabase, removeWorkerEnv } from "./setup/isolated-db.js";

// Three users. B's id starts with A's, so B's folders start with A's id: deleting A's files by a
// bare prefix would take B's too. C has a worker that is still checked in.
const A = e2eUserId("account");
const B = `${A}x`;
const C = e2eUserId("account");
const USERS = [A, B, C];

const POSTING_URL = `https://e2e-account.test/${randomUUID()}`;
const PORTAL_NAME = `e2e-account-${randomUUID()}`;
const SPONSOR_KEY = `e2e-account-${randomUUID()}`;

/** The three stored files a user has: a report, the uploaded résumé and a tailored PDF. */
const keysOf = (id: string, applicationId: string) => [
  `Reports/${id}/001-e2e.md`,
  `Resumes/${id}/resume.pdf`,
  `cv/${id}/${applicationId}.pdf`,
];

const TOKEN_FIELDS = ["access_token", "refresh_token", "id_token"] as const;
const tokensOf = () => TOKEN_FIELDS.map(() => `e2e-secret-${randomUUID()}`);

const providerIds = new Map<string, string>();
const tokens = new Map<string, string[]>();
const applicationIds = new Map<string, string>();
const fileKeys = new Map<string, string[]>();

const FAST = { waitMs: 0, pollMs: 0 };
const NOW = new Date();

const ISOLATED = isolatedDatabase("account.e2e");
let restoreWorkerEnv = () => {};

/** Every version and delete marker under the users' folders, so no old copy is left behind. */
async function purgeStoredVersions(ids: string[]): Promise<void> {
  const client = rawS3();
  for (const id of ids) {
    for (const prefix of [`Reports/${id}/`, `Resumes/${id}/`, `cv/${id}/`]) {
      const res = await client.send(
        new ListObjectVersionsCommand({ Bucket: BUCKET, Prefix: prefix }),
      );
      const objects = [...(res.Versions ?? []), ...(res.DeleteMarkers ?? [])].map((v) => ({
        Key: v.Key,
        VersionId: v.VersionId,
      }));
      if (objects.length > 0) {
        await client.send(
          new DeleteObjectsCommand({ Bucket: BUCKET, Delete: { Objects: objects } }),
        );
      }
    }
  }
}

describe.skipIf(!ISOLATED)("account export and delete (live Postgres and MinIO)", () => {
  beforeAll(async () => {
    restoreWorkerEnv = removeWorkerEnv();

    // Shared rows: no user's delete may touch them.
    await db.posting.create({
      data: { url: POSTING_URL, company: "e2e-account Co", title: "Backend Engineer" },
    });
    await db.portal.create({ data: { name: PORTAL_NAME } });
    await db.employerSponsorship.create({
      data: {
        employerKey: SPONSOR_KEY,
        employerName: "e2e-account Co",
        fiscalYear: 2026,
        initialApprovals: 1,
        continuingApprovals: 0,
      },
    });

    for (const id of USERS) {
      await db.user.create({ data: { id, email: `${id}@test.local`, name: "e2e-account" } });

      const secrets = tokensOf();
      const providerAccountId = `e2e-account-${randomUUID()}`;
      tokens.set(id, secrets);
      providerIds.set(id, providerAccountId);
      await db.account.create({
        data: {
          userId: id,
          type: "oauth",
          provider: "github",
          providerAccountId,
          access_token: secrets[0],
          refresh_token: secrets[1],
          id_token: secrets[2],
        },
      });

      const app = await db.application.create({
        data: {
          userId: id,
          url: POSTING_URL,
          date: "2026-12-23",
          company: "e2e-account Co",
          role: "Backend Engineer",
          score: "4.2/5",
          scoreNumeric: 4.2,
          status: AppStatus.Evaluated,
          reportName: "",
          fit: "likely",
          fitOrder: 0.9,
          chosen: true,
        },
      });
      applicationIds.set(id, app.id);
      const keys = keysOf(id, app.id);
      fileKeys.set(id, keys);

      await db.applicationEvent.create({
        data: {
          userId: id,
          applicationId: app.id,
          kind: "status",
          fromStatus: AppStatus.Evaluated,
          toStatus: AppStatus.Applied,
        },
      });
      await db.tailoredResume.create({
        data: { userId: id, applicationId: app.id, status: "ready", pdfKey: keys[2] },
      });

      await putProfile(id, makeProfile());
      await putCV(id, makeCV());
      for (const key of keys) await s3Put(key, `e2e-account ${key}`);
    }

    // A's jobs: one waiting, and one whose worker crashed 5 minutes ago.
    await db.job.create({
      data: {
        userId: A,
        command: "scan:fallback",
        status: "Queued",
        log: "queued: e2e-account log line",
      },
    });
    await db.job.create({
      data: {
        userId: A,
        command: "scan:fallback",
        status: "Running",
        attempts: 1,
        startedAt: new Date(Date.now() - 10 * 60_000),
        heartbeatAt: new Date(Date.now() - 5 * 60_000),
        log: "running: e2e-account log line",
      },
    });
    // C's job: a worker that is checked in right now.
    await db.job.create({
      data: {
        userId: C,
        command: "scan:fallback",
        status: "Running",
        attempts: 1,
        startedAt: new Date(),
        heartbeatAt: new Date(),
        log: "running: e2e-account log line",
      },
    });
  });

  afterAll(async () => {
    // A is gone already (unless a test failed). Their rows cascade from the user.
    await db.user.deleteMany({ where: { id: { in: USERS } } });
    await db.posting.deleteMany({ where: { url: POSTING_URL } });
    await db.portal.deleteMany({ where: { name: PORTAL_NAME } });
    await db.employerSponsorship.deleteMany({ where: { employerKey: SPONSOR_KEY } });
    await s3Delete(...[...fileKeys.values()].flat());
    await purgeStoredVersions(USERS);
    await db.$disconnect();
    restoreWorkerEnv();
  });

  it("exports A's data and nothing else, with no tokens and no logs", async () => {
    const exp = await exportAccount(A, NOW);
    const text = JSON.stringify(exp);
    for (const secret of tokens.get(A)!) expect(text).not.toContain(secret);
    expect(text).not.toContain(`${B}@test.local`);
    expect(exp!.signInMethods).toEqual([
      { provider: "github", type: "oauth", providerAccountId: providerIds.get(A) },
    ]);
    expect(exp!.storedFiles).toEqual(fileKeys.get(A)!.slice().sort());
    expect(exp!.applications.map((a) => a.id)).toEqual([applicationIds.get(A)]);
    // What the list says about the job's fit is the person's data too.
    expect(exp!.applications[0]).toMatchObject({
      fit: "likely",
      fitReason: null,
      fitOrder: 0.9,
      chosen: true,
    });
    expect(exp!.jobs).toHaveLength(2);
    for (const job of exp!.jobs) expect(Object.keys(job)).not.toContain("log");
    expect(exp!.profile).not.toBeNull();
    expect(exp!.cv).not.toBeNull();
  });

  it("deletes everything of A's, and only A's", async () => {
    expect(await deleteAccount(A, FAST)).toBe("deleted"); // A's stale running job doesn't block
    expect(await db.user.findUnique({ where: { id: A } })).toBeNull();
    const mine = { where: { userId: A } };
    expect(await db.account.count(mine)).toBe(0);
    expect(await db.application.count(mine)).toBe(0);
    expect(await db.applicationEvent.count(mine)).toBe(0);
    expect(await db.tailoredResume.count(mine)).toBe(0);
    expect(await db.job.count(mine)).toBe(0);
    // by cascade: nothing deletes these two on their own
    expect(await getProfile(A)).toBeNull();
    expect(await getCV(A)).toBeNull();
    for (const key of fileKeys.get(A)!) expect(await s3Exists(key)).toBe(false);
    for (const prefix of [`Reports/${A}/`, `Resumes/${A}/`, `cv/${A}/`]) {
      const v = await rawS3().send(
        new ListObjectVersionsCommand({ Bucket: BUCKET, Prefix: prefix }),
      );
      expect([...(v.Versions ?? []), ...(v.DeleteMarkers ?? [])]).toEqual([]);
    }
    // B, whose id starts with A's, keeps everything
    expect(await db.user.findUnique({ where: { id: B } })).not.toBeNull();
    expect(await db.application.count({ where: { userId: B } })).toBe(1);
    expect(await getProfile(B)).not.toBeNull();
    for (const key of fileKeys.get(B)!) expect(await s3Exists(key)).toBe(true);
    // shared rows stay
    expect(await db.posting.findUnique({ where: { url: POSTING_URL } })).not.toBeNull();
    expect(await db.portal.findUnique({ where: { name: PORTAL_NAME } })).not.toBeNull();
    expect(await db.employerSponsorship.count({ where: { employerKey: SPONSOR_KEY } })).toBe(1);
  });

  it("finishes again for an account already deleted", async () => {
    expect(await deleteAccount(A, FAST)).toBe("deleted");
  });

  it("deletes nothing while a run is still going, then finishes once it stops", async () => {
    // A worker that checked in just now: fresh here, not in beforeAll, so the earlier tests can't age it.
    await db.job.updateMany({
      where: { userId: C, status: "Running" },
      data: { heartbeatAt: new Date() },
    });
    expect(await deleteAccount(C, { waitMs: 300, pollMs: 100 })).toBe("busy");
    expect(await db.user.findUnique({ where: { id: C }, select: { alertsEnabled: true } })).toEqual(
      { alertsEnabled: false },
    );
    expect(await db.job.findFirst({ where: { userId: C, status: "Running" } })).toMatchObject({
      cancelRequested: true,
    });
    expect(await getProfile(C)).not.toBeNull();
    for (const key of fileKeys.get(C)!) expect(await s3Exists(key)).toBe(true);
    await db.job.updateMany({
      where: { userId: C },
      data: { status: "Canceled", finishedAt: new Date() },
    });
    expect(await deleteAccount(C, FAST)).toBe("deleted");
  });
});
