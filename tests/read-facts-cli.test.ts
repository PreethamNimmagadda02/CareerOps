import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { runCli } from "./helpers/run-cli.js";

// `facts` works through the postings that have a description and no facts yet. The reading itself
// is tests/facts-run.test.ts: these cover the lots, the limit, what it prints and the exit code.

const m = vi.hoisted(() => ({
  closeDb: vi.fn(),
  resolveEvaluateProvider: vi.fn(),
  getPostingsNeedingFacts: vi.fn(),
  countPostingsNeedingFacts: vi.fn(),
  readFactsFor: vi.fn(),
}));
vi.mock("dotenv/config", () => ({})); // the developer's .env must not leak in
vi.mock("../src/lib/db.js", () => ({ closeDb: m.closeDb }));
vi.mock("../src/lib/evaluate-run.js", () => ({
  resolveEvaluateProvider: m.resolveEvaluateProvider,
}));
vi.mock("../src/lib/postings.js", () => ({
  getPostingsNeedingFacts: m.getPostingsNeedingFacts,
  countPostingsNeedingFacts: m.countPostingsNeedingFacts,
}));
vi.mock("../src/lib/facts-run.js", () => ({ readFactsFor: m.readFactsFor }));

const load = () => import("../src/cli/read-facts.ts");
const lot = (n: number) => Array.from({ length: n }, (_, i) => ({ url: `https://jobs.test/${i}` }));

beforeEach(() => {
  vi.resetAllMocks();
  process.exitCode = undefined;
  m.resolveEvaluateProvider.mockReturnValue({
    providerLabel: "nvidia / m1",
    missingKeyWarning: null,
  });
  m.countPostingsNeedingFacts.mockResolvedValue(37);
  m.readFactsFor.mockImplementation(async (postings: unknown[]) => ({
    read: postings.length,
    failed: 0,
    stopped: false,
    outOfTime: false,
  }));
});

afterEach(() => {
  process.exitCode = undefined; // the command sets it, and vitest must not end with it
  vi.restoreAllMocks();
});

it("reads in lots of 500 up to the limit, and says what is left", async () => {
  m.getPostingsNeedingFacts.mockImplementation(async (n: number) => lot(n));

  const run = await runCli(load, ["--limit", "1200"], m.closeDb);

  expect(m.getPostingsNeedingFacts.mock.calls.map(([n]) => n)).toEqual([500, 500, 200]);
  expect(m.readFactsFor).toHaveBeenCalledTimes(3);
  expect(run.lines).toContain("📊 1200 read, 0 failed, 37 left");
  expect(process.exitCode ?? 0).toBe(0);
});

it("leaves a posting it just failed on for another day", async () => {
  m.getPostingsNeedingFacts.mockImplementation(async (n: number) => lot(n));

  await runCli(load, ["--limit", "600"], m.closeDb);

  // Every lot asks for the postings not tried since the run began, so a failure isn't asked again.
  const [first, second] = m.getPostingsNeedingFacts.mock.calls.map(([, since]) => since as Date);
  expect(first).toBeInstanceOf(Date);
  expect(second).toEqual(first);
});

it("reads 5,000 at most unless told another number", async () => {
  m.getPostingsNeedingFacts.mockImplementation(async (n: number) => lot(n));

  await runCli(load, [], m.closeDb);

  expect(m.getPostingsNeedingFacts).toHaveBeenCalledTimes(10);
});

it("stops when nothing is left", async () => {
  m.getPostingsNeedingFacts.mockResolvedValueOnce(lot(120)).mockResolvedValueOnce([]);
  m.countPostingsNeedingFacts.mockResolvedValue(0);

  const run = await runCli(load, [], m.closeDb);

  expect(m.readFactsFor).toHaveBeenCalledTimes(1);
  expect(run.lines).toContain("📊 120 read, 0 failed, 0 left");
  expect(process.exitCode ?? 0).toBe(0);
});

it("stops, and fails, when the AI service stops answering before anything was read", async () => {
  m.getPostingsNeedingFacts.mockImplementation(async (n: number) => lot(n));
  m.readFactsFor.mockResolvedValue({ read: 0, failed: 0, stopped: true, outOfTime: false });

  const run = await runCli(load, [], m.closeDb);

  expect(m.readFactsFor).toHaveBeenCalledTimes(1);
  expect(run.lines).toContain("📊 0 read, 0 failed, 37 left");
  expect(run.lines.join("\n")).toContain("stopped answering");
  expect(process.exitCode).toBe(1);
});

it("fails when every answer failed", async () => {
  m.getPostingsNeedingFacts.mockResolvedValueOnce(lot(3)).mockResolvedValueOnce([]);
  m.readFactsFor.mockResolvedValue({ read: 0, failed: 3, stopped: false, outOfTime: false });

  await runCli(load, [], m.closeDb);

  expect(process.exitCode).toBe(1);
});

it("says which service it asks, and warns when there is no key", async () => {
  m.getPostingsNeedingFacts.mockResolvedValue([]);
  m.resolveEvaluateProvider.mockReturnValue({
    providerLabel: "nvidia / m1",
    missingKeyWarning: ["⚠️  No API key found. Set NVIDIA_API_KEY in .env or env."],
  });

  const run = await runCli(load, [], m.closeDb);

  expect(run.lines).toContain("⚠️  No API key found. Set NVIDIA_API_KEY in .env or env.");
  expect(run.lines.join("\n")).toContain("nvidia / m1");
});

it("refuses an option it doesn't know", async () => {
  const run = await runCli(load, ["--limt", "5"], m.closeDb);

  expect(run.exitCode).toBe(1);
  expect(m.readFactsFor).not.toHaveBeenCalled();
});
