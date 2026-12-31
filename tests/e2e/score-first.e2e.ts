/**
 * Scoring first and writing reports after, against real Postgres: two writers of one report, and
 * which jobs a worker slot takes. The unit tests check the queries against mocks.
 *
 * Run it only against an isolated database, with no worker pointed at it: it queues jobs and claims
 * them. So the suite skips unless the database's name ends in `_test`. Its users are
 * `e2e-score-<uuid>@test.local`; `afterAll` deletes them, their jobs and their applications.
 */
import { randomUUID } from "node:crypto";

import { AppStatus } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "../../src/lib/db.js";
import type { EvaluationInsights } from "../../src/lib/evaluation.js";
import { claimNextJob, enqueueJob, finishJob, queueReports } from "../../src/lib/jobs.js";
import { getApplications, saveReport, saveScore } from "../../src/lib/tracker.js";
import { readApplications } from "../../web/lib/tracker.ts";
import { isolatedDatabase, removeWorkerEnv } from "./setup/isolated-db.js";

const users: string[] = [];

async function makeUser(): Promise<string> {
  const { id } = await db.user.create({ data: { email: `e2e-score-${randomUUID()}@test.local` } });
  users.push(id);
  return id;
}

async function makeApplication(userId: string): Promise<string> {
  const { id } = await db.application.create({
    data: {
      userId,
      date: "2026-12-31",
      company: "Acme",
      role: "Engineer",
      score: "N/A",
      status: AppStatus.Evaluated,
      pdf: "❌",
      reportName: "001-acme-2026-12-30.md",
      reportUrl: "https://minio.test/001",
      jdError: "a robot check",
      url: `https://e2e-score.test/${randomUUID()}`,
    },
  });
  return id;
}

const INSIGHTS = {
  score: "4.2",
  scoreNumeric: 4.2,
  recommendation: "APPLY_NOW",
  recommendationNote: null,
  archetype: "Backend engineering",
  tldr: null,
  remote: null,
  comp: null,
  dimensions: [],
  gaps: [],
} as unknown as EvaluationInsights;

describe.skipIf(!isolatedDatabase("score-first.e2e.ts"))(
  "score first, reports after (live Postgres)",
  () => {
    beforeAll(() => removeWorkerEnv());

    afterAll(async () => {
      await db.job.deleteMany({ where: { userId: { in: users } } });
      await db.application.deleteMany({ where: { userId: { in: users } } });
      await db.user.deleteMany({ where: { id: { in: users } } });
    });

    it("saves a score with its text, takes the old report off, and lists the job without the text", async () => {
      const userId = await makeUser();
      const id = await makeApplication(userId);
      const scored = {
        score: "4.2",
        insights: INSIGHTS,
        eligibility: { facts: null, status: null },
        text: "What the model saw.",
      };
      expect(await saveScore(id, userId, scored)).toBe(true);
      expect(await db.application.findUniqueOrThrow({ where: { id } })).toMatchObject({
        score: "4.2/5",
        scoreNumeric: 4.2,
        scoredText: "What the model saw.",
        reportName: "",
        reportUrl: null,
        jdError: null,
        evaluatedAt: expect.any(Date),
      });
      expect((await getApplications(userId))[0]).not.toHaveProperty("scoredText");
      // Another user can't score it, and a job that is gone isn't one.
      expect(await saveScore(id, await makeUser(), scored)).toBe(false);
      expect(await saveScore(randomUUID(), userId, scored)).toBe(false);
    });

    it("stores one report when two writers finish at once, and none about an old score", async () => {
      const userId = await makeUser();
      const id = await makeApplication(userId);
      const save = () =>
        saveScore(id, userId, {
          score: "4.2",
          insights: INSIGHTS,
          eligibility: { facts: null, status: null },
          text: "What the model saw.",
        });
      await save();
      const { evaluatedAt } = await db.application.findUniqueOrThrow({ where: { id } });
      const saved = await Promise.all([
        saveReport(id, userId, "002-acme.md", evaluatedAt),
        saveReport(id, userId, "003-acme.md", evaluatedAt),
      ]);
      expect(saved.filter(Boolean)).toHaveLength(1);
      expect(await db.application.findUniqueOrThrow({ where: { id } })).toMatchObject({
        reportName: saved[0] ? "002-acme.md" : "003-acme.md",
        scoredText: null,
      });

      await new Promise((resolve) => setTimeout(resolve, 5));
      await save(); // scored again: the first score's report is no longer about it
      expect(await saveReport(id, userId, "004-acme.md", evaluatedAt)).toBe(false);
      expect((await db.application.findUniqueOrThrow({ where: { id } })).reportName).toBe("");
    });

    it("lists only the jobs scored since a time, for one user", async () => {
      const userId = await makeUser();
      const other = await makeUser();
      const now = Date.now();
      const at = (secondsAgo: number) => new Date(now - secondsAgo * 1000);
      const early = await makeApplication(userId);
      const late = await makeApplication(userId);
      await makeApplication(userId); // not scored
      const theirs = await makeApplication(other);
      for (const [id, secondsAgo] of [
        [early, 60],
        [late, 0],
        [theirs, 0],
      ] as const) {
        await db.application.update({ where: { id }, data: { evaluatedAt: at(secondsAgo) } });
      }
      const { applications, asOf } = await readApplications(userId, { scoredSince: at(30) });
      expect(applications.map((app) => app.num)).toEqual([late]);
      expect(new Date(asOf).getTime()).toBeGreaterThanOrEqual(now - 5000);
    });

    it("keeps one worker slot free of background work", async () => {
      const one = await makeUser();
      const other = await makeUser();
      await queueReports(one);
      await queueReports(one);
      await queueReports(other);
      expect(await db.job.count({ where: { userId: { in: [one, other] } } })).toBe(2);
      const run = await enqueueJob(one, "evaluate:all");

      const claimed = await claimNextJob({ background: false });
      expect(claimed?.id).toBe(run.id);
      expect(await claimNextJob({ background: false })).toBeNull();
      // The other slot takes what is left.
      const reports = await claimNextJob({ background: true });
      expect(reports).toMatchObject({ userId: one, command: "reports", status: "Running" });
      for (const job of [claimed!, reports!]) {
        await finishJob(job.id, job.attempts, "Succeeded", { log: "" });
      }
    });
  },
);
