import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { runCli } from "./helpers/run-cli.js";

// `refresh` is the worker's background job for one user. Its logic lives in
// refreshUser (tests/background-refresh.test.ts): these tests cover only what
// the CLI adds, which is reading its flag and the owner and calling refreshUser.
//
// Nothing here reaches Postgres, DynamoDB or an AI provider.

const m = vi.hoisted(() => ({
  closeDb: vi.fn(),
  loadEnv: vi.fn(),
  resolveOwnerUserId: vi.fn(),
  refreshUser: vi.fn(),
}));

vi.mock("dotenv/config", () => ({})); // the developer's .env must not leak in
vi.mock("../src/lib/env.js", () => ({ loadEnv: m.loadEnv }));
vi.mock("../src/lib/owner.js", () => ({ resolveOwnerUserId: m.resolveOwnerUserId }));
vi.mock("../src/lib/background-refresh.js", () => ({ refreshUser: m.refreshUser }));
vi.mock("../src/lib/db.js", () => ({ closeDb: m.closeDb }));

const load = () => import("../src/cli/refresh.ts");

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", () => {
    throw new Error("network disabled in tests");
  });
  m.resolveOwnerUserId.mockResolvedValue("u1");
  m.refreshUser.mockResolvedValue({ status: "done", added: 0, scoreLimit: 20, evaluated: 0 });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("refreshes the job's owner with --concurrency", async () => {
  const run = await runCli(load, ["--concurrency", "12"], m.closeDb);

  expect(run.exitCode).toBe(0);
  expect(m.refreshUser).toHaveBeenCalledWith("u1", expect.any(Date), { concurrency: 12 });
});

it("scores eight at a time unless told otherwise", async () => {
  await runCli(load, [], m.closeDb);
  expect(m.refreshUser).toHaveBeenCalledWith("u1", expect.any(Date), { concurrency: 8 });
});

it("loads the environment before it resolves the owner and refreshes", async () => {
  await runCli(load, [], m.closeDb);

  const first = (fn: { mock: { invocationCallOrder: number[] } }) =>
    fn.mock.invocationCallOrder[0] as number;
  expect(first(m.loadEnv)).toBeLessThan(first(m.resolveOwnerUserId));
  expect(first(m.resolveOwnerUserId)).toBeLessThan(first(m.refreshUser));
});

it("passes the time it started, not a fixed one", async () => {
  const before = Date.now();
  await runCli(load, [], m.closeDb);
  const now = (m.refreshUser.mock.calls[0]?.[1] as Date).getTime();
  expect(now).toBeGreaterThanOrEqual(before);
  expect(now).toBeLessThanOrEqual(Date.now());
});

it("exits 0 when the user has switched automatic matching off", async () => {
  m.refreshUser.mockResolvedValue({ status: "alerts_off", added: 0, scoreLimit: 0, evaluated: 0 });
  const run = await runCli(load, [], m.closeDb);
  expect(run.exitCode).toBe(0);
});

it("fails with a message and exit code 1 when the refresh throws", async () => {
  m.refreshUser.mockRejectedValue(new Error("All 3 evaluation attempts failed"));

  const run = await runCli(load, [], m.closeDb);

  expect(run.exitCode).toBe(1);
  expect(run.lines).toContain("❌ Fatal: All 3 evaluation attempts failed");
  expect(m.closeDb).not.toHaveBeenCalled();
});

it("fails the same way when no owner is configured", async () => {
  m.resolveOwnerUserId.mockRejectedValue(new Error("No pipeline owner configured."));

  const run = await runCli(load, [], m.closeDb);

  expect(run.exitCode).toBe(1);
  expect(m.refreshUser).not.toHaveBeenCalled();
});
