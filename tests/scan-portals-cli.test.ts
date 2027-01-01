import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { runCli } from "./helpers/run-cli.js";

// `scan-portals` is the shared, scheduled scan. The scan itself is runGlobalScan
// (tests/global-scan.test.ts); the queueing is enqueueBackgroundRefresh
// (tests/background-refresh.test.ts). These tests cover only what the CLI adds:
// when it queues background refreshes after the scan, that a failure to queue
// never fails the scan, and that it closes the database so the process can exit.
//
// Nothing here reaches Postgres, a portal, a browser or an AI provider.

const m = vi.hoisted(() => ({
  closeDb: vi.fn(),
  runGlobalScan: vi.fn(),
  enqueueBackgroundRefresh: vi.fn(),
}));

vi.mock("dotenv/config", () => ({})); // the developer's .env must not leak in
vi.mock("../src/lib/global-scan.js", () => ({ runGlobalScan: m.runGlobalScan }));
vi.mock("../src/lib/background-refresh.js", () => ({
  enqueueBackgroundRefresh: m.enqueueBackgroundRefresh,
}));
vi.mock("../src/lib/db.js", () => ({ closeDb: m.closeDb }));

const load = () => import("../src/cli/scan-portals.ts");

const STATS = {
  portals: 40,
  structuredOk: 36,
  failed: 4,
  fetched: 900,
  upserted: 120,
  deactivated: 7,
  jdFetched: 100,
  jdFailed: 3,
  factsRead: 55,
  factsFailed: 2,
  trustAssessed: 118,
  seconds: 61,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", () => {
    throw new Error("network disabled in tests");
  });
  m.runGlobalScan.mockResolvedValue(STATS);
  m.enqueueBackgroundRefresh.mockResolvedValue({ queued: 0 });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("queues background refreshes after the scan", async () => {
  m.enqueueBackgroundRefresh.mockResolvedValue({ queued: 2 });

  const run = await runCli(load, ["--fallback"], m.closeDb);

  expect(run.exitCode).toBe(0);
  expect(m.enqueueBackgroundRefresh).toHaveBeenCalledWith(expect.any(Date));
  expect(run.lines).toContain("🔔 Queued a background refresh for 2 user(s).");
});

it("queues only once the scan has finished, and before the stats line", async () => {
  await runCli(load, ["--fallback"], m.closeDb);

  const first = (fn: { mock: { invocationCallOrder: number[] } }) =>
    fn.mock.invocationCallOrder[0] as number;
  expect(first(m.runGlobalScan)).toBeLessThan(first(m.enqueueBackgroundRefresh));
});

it("prints the stats line after the queueing line", async () => {
  m.enqueueBackgroundRefresh.mockResolvedValue({ queued: 1 });

  const run = await runCli(load, ["--fallback"], m.closeDb);

  const queued = run.lines.findIndex((l) => l.startsWith("🔔 Queued"));
  const stats = run.lines.findIndex((l) => l.startsWith("📊 portals=40"));
  expect(queued).toBeGreaterThanOrEqual(0);
  expect(stats).toBeGreaterThan(queued);
});

it("passes the time it queues at, not a fixed one", async () => {
  const before = Date.now();
  await runCli(load, [], m.closeDb);
  const now = (m.enqueueBackgroundRefresh.mock.calls[0]?.[0] as Date).getTime();
  expect(now).toBeGreaterThanOrEqual(before);
  expect(now).toBeLessThanOrEqual(Date.now());
});

it("says so when nobody qualified, and still exits cleanly", async () => {
  m.enqueueBackgroundRefresh.mockResolvedValue({ queued: 0 });

  const run = await runCli(load, [], m.closeDb);

  expect(run.exitCode).toBe(0);
  expect(m.enqueueBackgroundRefresh).toHaveBeenCalledTimes(1);
  expect(run.lines).toContain("🔔 Queued a background refresh for 0 user(s).");
});

it("still exits cleanly when queuing fails", async () => {
  m.enqueueBackgroundRefresh.mockRejectedValue(new Error("db down"));

  const run = await runCli(load, ["--fallback"], m.closeDb);

  expect(run.exitCode).toBe(0);
  expect(m.closeDb).toHaveBeenCalled();
  expect(run.lines).toContain(
    "⚠️  Couldn't queue background refreshes: db down — the next scan will try again.",
  );
  // The scan's own result is still reported.
  expect(run.lines.some((l) => l.startsWith("📊 portals=40"))).toBe(true);
});

it("doesn't queue after a capped test scan", async () => {
  const run = await runCli(load, ["--limit", "5"], m.closeDb);

  expect(run.exitCode).toBe(0);
  expect(m.runGlobalScan).toHaveBeenCalledWith(expect.objectContaining({ limitPortals: 5 }));
  expect(m.enqueueBackgroundRefresh).not.toHaveBeenCalled();
});

it("reads 1,000 descriptions from boards and 100 from pages, unless told otherwise", async () => {
  await runCli(load, [], m.closeDb);
  await runCli(load, ["--jd-board-limit", "20", "--jd-limit", "5"], m.closeDb);
  expect(m.runGlobalScan.mock.calls.map(([o]) => [o.jdBoardLimit, o.jdLimit])).toEqual([
    [1000, 100],
    [20, 5],
  ]);
});

it("still queues when only the JD fetch is limited", async () => {
  await runCli(load, ["--jd-limit", "5"], m.closeDb);
  expect(m.enqueueBackgroundRefresh).toHaveBeenCalledTimes(1);
});

it("doesn't queue with --no-refresh", async () => {
  const run = await runCli(load, ["--no-refresh"], m.closeDb);

  expect(run.exitCode).toBe(0);
  expect(m.runGlobalScan).toHaveBeenCalledTimes(1);
  expect(m.enqueueBackgroundRefresh).not.toHaveBeenCalled();
});

it("fails the run, and queues nothing, when the scan itself fails", async () => {
  m.runGlobalScan.mockRejectedValue(new Error("no portals file"));

  const run = await runCli(load, [], m.closeDb);

  expect(run.exitCode).toBe(1);
  expect(run.lines).toContain("❌ Fatal: no portals file");
  expect(m.enqueueBackgroundRefresh).not.toHaveBeenCalled();
});

it("closes the database, so the process can exit", async () => {
  const run = await runCli(load, ["--no-refresh"], m.closeDb);

  expect(run.exitCode).toBe(0);
  expect(m.closeDb).toHaveBeenCalledTimes(1);
});

it("exits 1 when the scan fails", async () => {
  m.runGlobalScan.mockRejectedValue(new Error("no portals file"));

  const run = await runCli(load, [], m.closeDb);

  expect(run.exitCode).toBe(1);
  expect(run.lines).toContain("❌ Fatal: no portals file");
});

it("reads up to 2,000 postings' facts a scan unless told another number", async () => {
  await runCli(load, ["--fallback"], m.closeDb);
  expect(m.runGlobalScan).toHaveBeenLastCalledWith(expect.objectContaining({ factsLimit: 2000 }));

  await runCli(load, ["--fallback", "--facts-limit", "0"], m.closeDb);
  expect(m.runGlobalScan).toHaveBeenLastCalledWith(expect.objectContaining({ factsLimit: 0 }));
});

it("says how many facts were read in the stats line", async () => {
  const run = await runCli(load, ["--fallback"], m.closeDb);
  expect(run.lines.find((l) => l.startsWith("📊 portals=40"))).toContain("facts=55 factsFailed=2");
});
