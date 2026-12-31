/**
 * The number on each tab is counted by Postgres and its rows are picked in the browser. This puts
 * one job of every kind in a real database and checks that the two agree.
 * Its user is `e2e-tabs-<uuid>@test.local`; `afterAll` deletes it with its jobs.
 */
import { randomUUID } from "node:crypto";

import { AppStatus } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "../../src/lib/db.js";
import { readDashboardMetrics } from "../../web/lib/metrics-db.ts";
import { inTab, TABS } from "../../web/lib/tabs.ts";
import { readApplications } from "../../web/lib/tracker.ts";

const VERDICTS = [null, "APPLY_NOW", "APPLY_WITH_TWEAKS", "SKIP"];
const SCORES = [null, 3.9, 4, 4.8];

describe("the tabs' counts", () => {
  let userId = "";

  beforeAll(async () => {
    const user = await db.user.create({ data: { email: `e2e-tabs-${randomUUID()}@test.local` } });
    userId = user.id;
    await db.application.createMany({
      data: Object.values(AppStatus).flatMap((status) =>
        VERDICTS.flatMap((recommendation) =>
          SCORES.map((score) => ({
            userId,
            status,
            recommendation,
            date: "2026-12-31",
            company: "Acme",
            role: "Engineer",
            score: score === null ? "N/A" : `${score}/5`,
            scoreNumeric: score,
            pdf: "❌",
            reportName: "",
            reportUrl: "",
            url: `https://e2e-tabs.test/${randomUUID()}`,
          })),
        ),
      ),
    });
  });

  afterAll(async () => {
    if (userId) await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  });

  it("are the numbers of rows the browser shows", async () => {
    const { tabCounts } = await readDashboardMetrics(userId);
    const { applications } = await readApplications(userId);
    expect(applications).toHaveLength(8 * 4 * 4);
    for (const { key } of TABS) {
      expect([key, tabCounts[key]]).toEqual([
        key,
        applications.filter((a) => inTab(a, key)).length,
      ]);
    }
  });
});
