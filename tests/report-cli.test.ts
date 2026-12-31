import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { runCli } from "./helpers/run-cli.js";

// `report` writes one job's report and `reports` the best jobs' ones. The writing itself is
// tests/report-run.test.ts: these cover what the commands add, the target and the exit code.

const m = vi.hoisted(() => ({
  closeDb: vi.fn(),
  resolveOwnerUserId: vi.fn(),
  resolveEvaluateProvider: vi.fn(),
  writeReportFor: vi.fn(),
  writeBestReports: vi.fn(),
}));
vi.mock("dotenv/config", () => ({})); // the developer's .env must not leak in
vi.mock("../src/lib/owner.js", () => ({ resolveOwnerUserId: m.resolveOwnerUserId }));
vi.mock("../src/lib/db.js", () => ({ closeDb: m.closeDb }));
vi.mock("../src/lib/evaluate-run.js", () => ({
  resolveEvaluateProvider: m.resolveEvaluateProvider,
}));
vi.mock("../src/lib/report-run.js", () => ({
  writeReportFor: m.writeReportFor,
  writeBestReports: m.writeBestReports,
}));

const report = () => import("../src/cli/report.ts");
const reports = () => import("../src/cli/reports.ts");
const ID = "3f2b8c1e-1d2a-4c5b-9e8f-0a1b2c3d4e5f";

beforeEach(() => {
  vi.resetAllMocks();
  process.exitCode = undefined;
  vi.stubEnv("CAREER_OPS_TARGET", ID);
  m.resolveOwnerUserId.mockResolvedValue("u1");
  m.resolveEvaluateProvider.mockReturnValue({ missingKeyWarning: null });
});

afterEach(() => {
  process.exitCode = undefined; // the commands set it, and vitest must not end with it
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it.each([
  ["written", 0],
  ["already", 0],
  ["failed", 1],
  ["no_text", 1],
  ["changed", 1],
  ["not_scored", 1],
])("report: %s exits %i", async (outcome, exitCode) => {
  m.writeReportFor.mockResolvedValue(outcome);
  await runCli(report, [], m.closeDb);
  expect(m.writeReportFor).toHaveBeenCalledWith("u1", ID);
  expect(process.exitCode ?? 0).toBe(exitCode);
});

it("report: needs to know which job", async () => {
  vi.stubEnv("CAREER_OPS_TARGET", undefined);
  await runCli(report, [], m.closeDb);
  expect(process.exitCode).toBe(1);
  expect(m.writeReportFor).not.toHaveBeenCalled();
});

it("reports: writes the best fifty at most, and says how many", async () => {
  m.writeBestReports.mockResolvedValue({ written: 19, failed: 1 });
  const run = await runCli(reports, [], m.closeDb);
  expect(m.writeBestReports).toHaveBeenCalledWith("u1", { limit: 50 });
  expect(process.exitCode ?? 0).toBe(0);
  expect(run.lines).toContain("📊 19 report(s) written, 1 failed");
});

it("reports: fails when none could be written", async () => {
  m.writeBestReports.mockResolvedValue({ written: 0, failed: 4 });
  await runCli(reports, [], m.closeDb);
  expect(process.exitCode).toBe(1);
});
