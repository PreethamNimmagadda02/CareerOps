import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { TAILOR_ERRORS } from "../src/lib/tailor.js";
import { APP_ID, CV_FIXTURE, PROFILE_FIXTURE, VERIFIED } from "./fixtures/tailor.js";
import { runCli } from "./helpers/run-cli.js";

// `render-cv` turns an approved tailored résumé into a stored PDF. The run
// itself is tests/tailor-run.test.ts: these tests cover what the CLI adds,
// which is reading the target and wiring the real stores, the PDF maker and
// object storage into `runRenderCv`.
//
// Nothing here reaches Postgres, DynamoDB, object storage or a browser: every
// one of them is a stand-in.

const m = vi.hoisted(() => ({
  closeDb: vi.fn(),
  loadEnv: vi.fn(),
  resolveOwnerUserId: vi.fn(),
  getTailoredResume: vi.fn(),
  getApplicationLocation: vi.fn(),
  markTailorReady: vi.fn(),
  markTailorFailed: vi.fn(),
  getCV: vi.fn(),
  getProfile: vi.fn(),
  generatePdf: vi.fn(),
  uploadCvPdf: vi.fn(),
  launch: vi.fn(),
}));

vi.mock("dotenv/config", () => ({})); // the developer's .env must not leak in
vi.mock("../src/lib/env.js", () => ({ loadEnv: m.loadEnv }));
vi.mock("../src/lib/owner.js", () => ({ resolveOwnerUserId: m.resolveOwnerUserId }));
vi.mock("../src/lib/db.js", () => ({ closeDb: m.closeDb }));
vi.mock("../src/lib/tailored-resume-store.js", () => ({
  getTailoredResume: m.getTailoredResume,
  getApplicationLocation: m.getApplicationLocation,
  markTailorReady: m.markTailorReady,
  markTailorFailed: m.markTailorFailed,
}));
vi.mock("../src/lib/cv-store.js", () => ({ getCV: m.getCV }));
vi.mock("../src/lib/profile-store.js", () => ({ getProfile: m.getProfile }));
vi.mock("../src/lib/pdf.js", () => ({ generatePdf: m.generatePdf }));
vi.mock("../src/lib/minio.js", () => ({ uploadCvPdf: m.uploadCvPdf }));
// generatePdf is a stand-in, so no browser should start; if one does, it fails loudly.
vi.mock("playwright", () => ({ chromium: { launch: m.launch } }));

const load = () => import("../src/cli/render-cv.ts");

const USER = "u1";
const PDF = Buffer.from("%PDF-1.7 test");
const KEY = `cv/${USER}/${APP_ID}.pdf`;

/** Run the CLI; its exit code is `process.exit`'s, else the `process.exitCode` it set. */
async function run(argv: string[] = []) {
  const result = await runCli(load, argv, m.closeDb);
  const exitCode = result.exitCode || Number(process.exitCode ?? 0);
  process.exitCode = undefined;
  return { ...result, exitCode };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", () => {
    throw new Error("network disabled in tests");
  });
  vi.stubEnv("CAREER_OPS_TARGET", APP_ID);
  process.exitCode = undefined;
  m.resolveOwnerUserId.mockResolvedValue(USER);
  m.getTailoredResume.mockResolvedValue({
    status: "rendering",
    draft: VERIFIED,
    createdAt: new Date("2026-12-10"),
  });
  m.getApplicationLocation.mockResolvedValue(null);
  m.getCV.mockResolvedValue(CV_FIXTURE);
  m.getProfile.mockResolvedValue(PROFILE_FIXTURE);
  m.generatePdf.mockResolvedValue({
    outputPath: null,
    pageCount: 1,
    size: PDF.length,
    buffer: PDF,
  });
  m.uploadCvPdf.mockResolvedValue(KEY);
  m.markTailorReady.mockResolvedValue(true);
  m.markTailorFailed.mockResolvedValue(undefined);
  m.launch.mockRejectedValue(new Error("no browser in tests"));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  process.exitCode = undefined;
});

it("needs an application id", async () => {
  vi.stubEnv("CAREER_OPS_TARGET", undefined);

  const result = await run();

  expect(result.exitCode).toBe(1);
  expect(result.lines).toContain(
    "❌ Needs an application id: --application <id> or CAREER_OPS_TARGET",
  );
  expect(m.getTailoredResume).not.toHaveBeenCalled();
  expect(m.generatePdf).not.toHaveBeenCalled();
});

it("renders the job the worker names in CAREER_OPS_TARGET, stores it and marks it ready", async () => {
  const result = await run();

  expect(result.exitCode).toBe(0);
  expect(m.getTailoredResume).toHaveBeenCalledWith(USER, APP_ID);
  expect(m.getCV).toHaveBeenCalledWith(USER, { consistent: true });
  expect(m.getProfile).toHaveBeenCalledWith(USER);
  expect(m.generatePdf).toHaveBeenCalledWith({
    html: expect.stringContaining("Initech"),
    format: "letter",
  });
  expect(m.uploadCvPdf).toHaveBeenCalledWith(USER, APP_ID, PDF);
  expect(m.markTailorReady).toHaveBeenCalledWith(USER, APP_ID, KEY);
  expect(m.markTailorFailed).not.toHaveBeenCalled();
  expect(m.launch).not.toHaveBeenCalled();
  expect(m.closeDb).toHaveBeenCalled();
});

it("takes the id from --application too", async () => {
  vi.stubEnv("CAREER_OPS_TARGET", undefined);
  const other = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";

  const result = await run([`--application=${other}`]);

  expect(result.exitCode).toBe(0);
  expect(m.getTailoredResume).toHaveBeenCalledWith(USER, other);
  expect(m.markTailorReady).toHaveBeenCalledWith(USER, other, KEY);
});

it("prints on A4 for a profile with no location", async () => {
  const { location: _location, ...older } = PROFILE_FIXTURE;
  m.getProfile.mockResolvedValue(older);

  const result = await run();

  expect(result.exitCode).toBe(0);
  expect(m.generatePdf).toHaveBeenCalledWith({ html: expect.any(String), format: "a4" });
});

it("prints on the paper of the job's country", async () => {
  m.getApplicationLocation.mockResolvedValue("Berlin, Germany");

  const result = await run();

  expect(result.exitCode).toBe(0);
  expect(m.getApplicationLocation).toHaveBeenCalledWith(USER, APP_ID);
  expect(m.generatePdf).toHaveBeenCalledWith({ html: expect.any(String), format: "a4" });
});

it("prints on the profile's paper when the job's location can't be read", async () => {
  m.getApplicationLocation.mockRejectedValue(new Error("db down"));

  const result = await run();

  expect(result.exitCode).toBe(0);
  expect(m.generatePdf).toHaveBeenCalledWith({ html: expect.any(String), format: "letter" });
  expect(result.lines.some((line) => line.includes("db down"))).toBe(false);
  // The run says it went on without the location, naming only the error's type.
  expect(
    result.lines.some(
      (line) => line.includes("Couldn't read the job's location") && line.includes("Error"),
    ),
  ).toBe(true);
});

it("exits 1 when the run fails, and fails the row that was rendering", async () => {
  m.getCV.mockResolvedValue(null);

  const result = await run();

  expect(result.exitCode).toBe(1);
  expect(m.markTailorFailed).toHaveBeenCalledWith(USER, APP_ID, TAILOR_ERRORS.noCv, "rendering");
  expect(result.lines).toContain(`❌ ${TAILOR_ERRORS.noCv}`);
  expect(m.closeDb).toHaveBeenCalled();
});

it("fails the rendering row with a plain error when the PDF can't be made", async () => {
  m.generatePdf.mockRejectedValue(new Error("browserType.launch: Executable doesn't exist"));

  const result = await run();

  expect(result.exitCode).toBe(1);
  expect(m.markTailorFailed).toHaveBeenCalledWith(
    USER,
    APP_ID,
    TAILOR_ERRORS.pdfFailed,
    "rendering",
  );
  expect(m.uploadCvPdf).not.toHaveBeenCalled();
});

it("exits 1 without failing the row when the row moved on mid-render", async () => {
  m.markTailorReady.mockResolvedValue(false);

  const result = await run();

  expect(result.exitCode).toBe(1);
  expect(m.markTailorFailed).not.toHaveBeenCalled();
});

it("never logs the CV or the profile", async () => {
  const ok = await run();
  m.generatePdf.mockRejectedValue(new Error("boom"));
  const failed = await run();

  for (const line of [...ok.lines, ...failed.lines]) {
    expect(line).not.toMatch(/Initech|Globex|payment|Jane|jane@example\.com|Austin/i);
  }
});

it("fails the way the other CLIs do when no owner is configured", async () => {
  m.resolveOwnerUserId.mockRejectedValue(new Error("No pipeline owner configured."));

  const result = await run();

  expect(result.exitCode).toBe(1);
  expect(result.lines).toContain("❌ Fatal: No pipeline owner configured.");
  expect(m.getTailoredResume).not.toHaveBeenCalled();
});
