import { AppStatus } from "@prisma/client";
import { afterEach, expect, it, vi } from "vitest";

const addApplication = vi.hoisted(() => vi.fn());

vi.mock("node:fs", async (original) => ({
  ...(await original<typeof import("node:fs")>()),
  readFileSync: () => "## A) Role Summary",
}));
vi.mock("../src/lib/tracker.js", () => ({
  addApplication,
  getApplications: vi.fn(),
  nextReportNumber: async () => 1,
  patchApplication: vi.fn(),
  writeReport: async () => "001-acme-2026-01-01.md",
}));
vi.mock("../src/lib/minio.js", () => ({ reportObjectUrl: () => "http://localhost/report.md" }));
vi.mock("../src/lib/owner.js", () => ({ resolveOwnerUserId: async () => "user-1" }));

const argv = process.argv;

afterEach(() => {
  process.argv = argv;
  vi.restoreAllMocks();
});

it("save without --status stores a status the database accepts", async () => {
  addApplication.mockResolvedValue({ num: "id-1" });
  const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
  vi.spyOn(console, "log").mockImplementation(() => {});
  process.argv = ["node", "tracker", "save", "--company", "Acme", "--role", "AI PM"];
  process.argv.push("--url", "https://example.com/job", "--file", "eval.md");

  await import("../src/cli/tracker.js");
  await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(0));

  expect(addApplication).toHaveBeenCalledWith(
    expect.objectContaining({ status: AppStatus.Evaluated }),
  );
});
