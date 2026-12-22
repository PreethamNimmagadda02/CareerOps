import type { TailoredResume } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Nothing here reaches Postgres, Redis, DynamoDB or object storage: the store, the CV, the queue,
// the rate limit and the PDF bucket are stand-ins. The truth rules, the view builder and the key
// layout are the real ones.
vi.mock("../src/lib/tailored-resume-store.js", () => ({
  getOwnedApplication: vi.fn(),
  getTailoredResume: vi.fn(),
  reconcileTailoredResume: vi.fn(),
  startTailoring: vi.fn(),
  saveUserDraft: vi.fn(),
  markTailorFailed: vi.fn(),
}));
vi.mock("../src/lib/cv-store.js", () => ({ getCV: vi.fn() }));
vi.mock("../src/lib/jobs.js", () => ({ enqueueJob: vi.fn() }));
vi.mock("../src/lib/db.js", () => ({ db: {} }));
// The routes import these through the web app's "@/" alias, which vitest doesn't resolve.
vi.mock("@/lib/session", () => ({ requireUserId: vi.fn() }));
vi.mock("@/lib/kv", () => ({ rateLimitCooldown: vi.fn() }));
vi.mock("@/lib/storage", () => ({ openCvPdf: vi.fn() }));
vi.mock("@/lib/tailored-resume", () => import("../web/lib/tailored-resume.ts"));

import { getCV } from "../src/lib/cv-store.js";
import { enqueueJob } from "../src/lib/jobs.js";
import { cvPdfObjectKey } from "../src/lib/minio.js";
import { TAILOR_ERRORS, type TailoredCv } from "../src/lib/tailor.js";
import {
  getOwnedApplication,
  getTailoredResume,
  markTailorFailed,
  reconcileTailoredResume,
  saveUserDraft,
  startTailoring,
} from "../src/lib/tailored-resume-store.js";
import { rateLimitCooldown } from "@/lib/kv";
import { requireUserId } from "@/lib/session";
import { openCvPdf } from "@/lib/storage";
import { GET as getPdf } from "../web/app/api/applications/[id]/tailored-resume/pdf/route.ts";
import { GET, POST, PUT } from "../web/app/api/applications/[id]/tailored-resume/route.ts";
import { APP_ID, CV_FIXTURE, line, USER_ID, VERIFIED } from "./fixtures/tailor.js";

const USER = USER_ID;
const ID = APP_ID;
const NOT_A_UUID = "42";

const APP = {
  id: ID,
  company: "Acme Corp",
  role: "Backend Engineer",
  score: "4.2/5",
  scoreNumeric: 4.2,
  url: null,
  jdText: "We need a backend engineer.",
  reportName: "",
};

function stored(overrides: Partial<TailoredResume> = {}): TailoredResume {
  return {
    id: "row-1",
    userId: USER,
    applicationId: ID,
    status: "draft",
    draft: VERIFIED as unknown as TailoredResume["draft"],
    error: null,
    pdfKey: null,
    approvedAt: null,
    createdAt: new Date("2026-12-10"),
    updatedAt: new Date("2026-12-10"),
    ...overrides,
  };
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const url = (id: string) => `http://localhost/api/applications/${id}/tailored-resume`;

const read = (id = ID) => GET(new Request(url(id)), ctx(id));
const start = (id = ID) => POST(new Request(url(id), { method: "POST" }), ctx(id));
const download = (id = ID) => getPdf(new Request(`${url(id)}/pdf`), ctx(id));
function save(body: unknown, id = ID) {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  return PUT(
    new Request(url(id), {
      method: "PUT",
      body: raw,
      headers: { "Content-Type": "application/json" },
    }),
    ctx(id),
  );
}

/** A copy of the saved draft, as the browser would send it back. */
const copy = (draft: TailoredCv): TailoredCv => structuredClone(draft);

/** The draft with one highlight's text replaced, as the modal sends it. */
function withText(entry: number, index: number, text: string): TailoredCv {
  const draft = copy(VERIFIED);
  draft.experience[entry].highlights[index].text = text;
  return draft;
}

const savedDraft = () => vi.mocked(saveUserDraft).mock.calls[0]?.[2];
const loggedText = () => JSON.stringify(vi.mocked(console.error).mock.calls);

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.mocked(requireUserId).mockResolvedValue(USER);
  vi.mocked(getOwnedApplication).mockResolvedValue(APP);
  vi.mocked(getCV).mockResolvedValue(CV_FIXTURE);
  vi.mocked(rateLimitCooldown).mockResolvedValue({ limited: false, retryAfterMs: 0 });
  vi.mocked(startTailoring).mockResolvedValue("started");
  vi.mocked(saveUserDraft).mockResolvedValue("saved");
  vi.mocked(enqueueJob).mockResolvedValue({ id: "job-1" } as never);
  vi.mocked(getTailoredResume).mockResolvedValue(stored());
  vi.mocked(reconcileTailoredResume).mockResolvedValue(stored());
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ─── Who may ask ──────────────────────────────────────────────────────────────

describe("who may ask", () => {
  const handlers = [
    ["GET", () => read()],
    ["POST", () => start()],
    ["PUT", () => save({ draft: copy(VERIFIED) })],
    ["GET pdf", () => download()],
  ] as const;

  it.each(handlers)("%s refuses a visitor who isn't signed in", async (_name, call) => {
    vi.mocked(requireUserId).mockResolvedValue(null);

    const res = await call();

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Unauthorized" });
    expect(getOwnedApplication).not.toHaveBeenCalled();
  });

  it.each([
    ["GET", (id: string) => read(id)],
    ["POST", (id: string) => start(id)],
    ["PUT", (id: string) => save({ draft: copy(VERIFIED) }, id)],
    ["GET pdf", (id: string) => download(id)],
  ] as const)("%s answers 404 for an id that isn't a UUID", async (_name, call) => {
    const res = await call(NOT_A_UUID);

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: TAILOR_ERRORS.noApplication });
    expect(getOwnedApplication).not.toHaveBeenCalled();
  });

  // The key ownership test: another user's application looks exactly like a missing one, and
  // nothing about it is read, started, saved or streamed.
  it.each(handlers)("%s answers 404 for an application that isn't the user's", async (_n, call) => {
    vi.mocked(getOwnedApplication).mockResolvedValue(null);

    const res = await call();

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: TAILOR_ERRORS.noApplication });
    expect(getOwnedApplication).toHaveBeenCalledWith(USER, ID);
    expect(getTailoredResume).not.toHaveBeenCalled();
    expect(reconcileTailoredResume).not.toHaveBeenCalled();
    expect(rateLimitCooldown).not.toHaveBeenCalled();
    expect(startTailoring).not.toHaveBeenCalled();
    expect(saveUserDraft).not.toHaveBeenCalled();
    expect(enqueueJob).not.toHaveBeenCalled();
    expect(openCvPdf).not.toHaveBeenCalled();
  });
});

// ─── GET ──────────────────────────────────────────────────────────────────────

describe("GET /api/applications/[id]/tailored-resume", () => {
  it("returns the stored draft beside the CV, with its badges, after failing a stuck run", async () => {
    const res = await read();

    expect(res.status).toBe(200);
    expect(reconcileTailoredResume).toHaveBeenCalledWith(USER, ID);
    const view = await res.json();
    expect(view).toMatchObject({ status: "draft", error: null, hasPdf: false, cvChanged: false });
    expect(view.draft.summary.flags).toEqual(["rewritten"]);
    expect(view.originals.summary).toBe(CV_FIXTURE.summary);
    expect(view.jobs[0]).toMatchObject({ company: "Initech", period: "2021 – Present" });
  });

  it("says nothing has been tailored when there's no row", async () => {
    vi.mocked(reconcileTailoredResume).mockResolvedValue(null);

    const res = await read();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: "none",
      error: null,
      draft: null,
      originals: {},
      jobs: [],
      hasPdf: false,
      cvChanged: false,
    });
  });

  it("answers 500 in plain words, and logs only the error's name", async () => {
    vi.mocked(reconcileTailoredResume).mockRejectedValue(
      Object.assign(new Error(`row for ${USER}: ${CV_FIXTURE.summary}`), { name: "DbDown" }),
    );

    const res = await read();

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: TAILOR_ERRORS.unknown });
    expect(console.error).toHaveBeenCalledWith("[tailored-resume] GET failed:", "DbDown");
    expect(loggedText()).not.toContain(CV_FIXTURE.summary);
  });
});

// ─── POST ─────────────────────────────────────────────────────────────────────

describe("POST /api/applications/[id]/tailored-resume", () => {
  it("starts tailoring and queues one tailor job for this application", async () => {
    vi.mocked(getTailoredResume).mockResolvedValue(stored({ status: "drafting", draft: null }));

    const res = await start();

    expect(res.status).toBe(202);
    expect(rateLimitCooldown).toHaveBeenCalledWith(`tailor:${USER}`, 10_000);
    expect(startTailoring).toHaveBeenCalledWith(USER, ID);
    expect(enqueueJob).toHaveBeenCalledTimes(1);
    expect(enqueueJob).toHaveBeenCalledWith(USER, "tailor", ID);
    expect(await res.json()).toMatchObject({ status: "drafting", draft: null });
  });

  it("answers 429 with Retry-After when the user started something seconds ago", async () => {
    vi.mocked(rateLimitCooldown).mockResolvedValue({ limited: true, retryAfterMs: 7_200 });

    const res = await start();

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("8");
    expect(await res.json()).toEqual({ error: TAILOR_ERRORS.startFailed });
    expect(startTailoring).not.toHaveBeenCalled();
    expect(enqueueJob).not.toHaveBeenCalled();
  });

  it("answers 422 for a job that hasn't been scored", async () => {
    vi.mocked(getOwnedApplication).mockResolvedValue({ ...APP, score: "N/A", scoreNumeric: null });

    const res = await start();

    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: TAILOR_ERRORS.notScored });
    expect(startTailoring).not.toHaveBeenCalled();
    expect(enqueueJob).not.toHaveBeenCalled();
  });

  it("answers 422 when the user has no CV", async () => {
    vi.mocked(getCV).mockResolvedValue(null);

    const res = await start();

    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: TAILOR_ERRORS.noCv });
    expect(startTailoring).not.toHaveBeenCalled();
  });

  it("answers 409 while a draft or PDF is already being made", async () => {
    vi.mocked(startTailoring).mockResolvedValue("busy");

    const res = await start();

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: TAILOR_ERRORS.busy });
    expect(enqueueJob).not.toHaveBeenCalled();
  });

  it("fails the fresh row when the job can't be queued, then answers 500", async () => {
    vi.mocked(enqueueJob).mockRejectedValue(Object.assign(new Error("db"), { name: "QueueDown" }));

    const res = await start();

    expect(markTailorFailed).toHaveBeenCalledWith(USER, ID, TAILOR_ERRORS.startFailed, "drafting");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: TAILOR_ERRORS.startFailed });
    expect(console.error).toHaveBeenCalledWith(
      "[tailored-resume] POST couldn't queue the tailor job:",
      "QueueDown",
    );
  });

  it("answers 500 in plain words when something else breaks", async () => {
    vi.mocked(startTailoring).mockRejectedValue(new TypeError("boom"));

    const res = await start();

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: TAILOR_ERRORS.unknown });
    expect(console.error).toHaveBeenCalledWith("[tailored-resume] POST failed:", "TypeError");
  });
});

// ─── PUT ──────────────────────────────────────────────────────────────────────

describe("PUT /api/applications/[id]/tailored-resume", () => {
  it("saves an edit as the user's own words and returns the saved view", async () => {
    const after = withText(0, 0, "Led a team of 4 engineers on billing");
    after.experience[0].highlights[0].flags = ["yours"];
    vi.mocked(getTailoredResume)
      .mockResolvedValueOnce(stored())
      .mockResolvedValueOnce(stored({ draft: after as unknown as TailoredResume["draft"] }));

    const res = await save({ draft: withText(0, 0, "Led a team of 4 engineers on billing") });

    expect(res.status).toBe(200);
    expect(saveUserDraft).toHaveBeenCalledWith(USER, ID, expect.anything(), false);
    expect(savedDraft()?.experience[0].highlights[0]).toEqual(
      line("Led a team of 4 engineers on billing", "experience[0].highlights[1]", ["yours"]),
    );
    expect(enqueueJob).not.toHaveBeenCalled();
    expect(rateLimitCooldown).not.toHaveBeenCalled();
    const view = await res.json();
    expect(view.status).toBe("draft");
    expect(view.draft.experience[0].highlights[0].flags).toEqual(["yours"]);
  });

  it("never takes flags from the browser: only the server's merge sets them", async () => {
    const sent = copy(VERIFIED);
    sent.summary.flags = []; // try to clear "rewritten"
    sent.experience[0].highlights[0].flags = ["yours"]; // try to claim an unchanged line
    sent.experience[1].highlights[0].flags = ["reverted:number:12"];

    await save({ draft: sent });

    expect(savedDraft()).toEqual(VERIFIED);
  });

  // Task 5 review: the renderer trusts `source`, so the browser can never set or change it.
  it.each([
    [
      "an entry's source",
      (d: TailoredCv) => {
        d.experience[0].source = 1;
      },
    ],
    [
      "a line's source",
      (d: TailoredCv) => {
        d.experience[0].highlights[0].source = "experience[0].highlights[2]";
      },
    ],
    [
      "the summary's source",
      (d: TailoredCv) => {
        d.summary.source = "experience[0].highlights[0]";
      },
    ],
    [
      "the order of the entries",
      (d: TailoredCv) => {
        d.experience.reverse();
      },
    ],
    [
      "an extra line",
      (d: TailoredCv) => {
        d.experience[1].highlights.push(line("Shipped 50 features", "experience[1].highlights[1]"));
      },
    ],
    [
      "an extra entry",
      (d: TailoredCv) => {
        d.experience.push({ source: 0, highlights: [] });
      },
    ],
  ])("refuses a draft that changes %s, and saves nothing", async (_what, change) => {
    const sent = copy(VERIFIED);
    change(sent);

    const res = await save({ draft: sent });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: TAILOR_ERRORS.draftMismatch });
    expect(saveUserDraft).not.toHaveBeenCalled();
  });

  it("keeps the server's skills, whatever the browser sends", async () => {
    const sent = { ...copy(VERIFIED), skills: ["Kubernetes", "Rust"] };

    await save({ draft: sent });

    expect(savedDraft()?.skills).toEqual(VERIFIED.skills);
  });

  it("answers 400 for a line over the limit", async () => {
    const res = await save({ draft: withText(0, 0, "x".repeat(501)) });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: TAILOR_ERRORS.lineTooLong });
    expect(saveUserDraft).not.toHaveBeenCalled();
  });

  it("answers 400, not 500, for a body that isn't JSON", async () => {
    const res = await save("{ not json");

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: TAILOR_ERRORS.unknown });
    expect(saveUserDraft).not.toHaveBeenCalled();
  });

  it.each([null, [], "draft", 7])("answers 400 for the JSON body %j", async (body) => {
    const res = await save(JSON.stringify(body));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: TAILOR_ERRORS.draftMismatch });
    expect(saveUserDraft).not.toHaveBeenCalled();
  });

  it.each(["drafting", "rendering"])("answers 409 while the row is %s", async (status) => {
    vi.mocked(getTailoredResume).mockResolvedValue(stored({ status }));

    const res = await save({ draft: copy(VERIFIED) });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: TAILOR_ERRORS.cantEdit });
    expect(saveUserDraft).not.toHaveBeenCalled();
  });

  it("answers 409 when nothing has been tailored", async () => {
    vi.mocked(getTailoredResume).mockResolvedValue(null);

    const res = await save({ draft: copy(VERIFIED) });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: TAILOR_ERRORS.cantEdit });
    expect(saveUserDraft).not.toHaveBeenCalled();
  });

  // P5-T7faileddraft: the store would save into a failed row with no draft; the route mustn't.
  it("answers 409 for a failed row that has no draft to edit", async () => {
    vi.mocked(getTailoredResume).mockResolvedValue(
      stored({ status: "failed", draft: null, error: TAILOR_ERRORS.aiFailed }),
    );

    const res = await save({ draft: copy(VERIFIED) });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: TAILOR_ERRORS.cantEdit });
    expect(saveUserDraft).not.toHaveBeenCalled();
  });

  it("lets the user edit a failed row that still has its draft", async () => {
    vi.mocked(getTailoredResume).mockResolvedValue(
      stored({ status: "failed", error: TAILOR_ERRORS.pdfFailed }),
    );

    const res = await save({ draft: copy(VERIFIED) });

    expect(res.status).toBe(200);
    expect(saveUserDraft).toHaveBeenCalledWith(USER, ID, VERIFIED, false);
  });

  // T9 M2 and P5-FW-I1: an edit sends a ready résumé back to draft, and the PDF the user already
  // made still downloads, as the last PDF, until a new one replaces it.
  it("lets the user edit a ready résumé, and its last PDF still downloads", async () => {
    const key = cvPdfObjectKey(USER, ID);
    vi.mocked(getTailoredResume)
      .mockResolvedValueOnce(stored({ status: "ready", pdfKey: key }))
      .mockResolvedValue(stored({ status: "draft", pdfKey: key }));
    const bytes = new TextEncoder().encode("%PDF-1.7 last");
    vi.mocked(openCvPdf).mockResolvedValue({
      stream: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      }),
      size: bytes.length,
    });

    const res = await save({ draft: withText(0, 0, "Led a team of 4 engineers on billing") });

    expect(res.status).toBe(200);
    expect(saveUserDraft).toHaveBeenCalledWith(USER, ID, expect.anything(), false);
    expect(enqueueJob).not.toHaveBeenCalled();
    expect(await res.json()).toMatchObject({ status: "draft", hasPdf: true });

    const pdf = await download();
    expect(pdf.status).toBe(200);
    expect(openCvPdf).toHaveBeenCalledWith(key);
    expect(new Uint8Array(await pdf.arrayBuffer())).toEqual(bytes);
  });

  it("answers 422 when the user has no CV", async () => {
    vi.mocked(getCV).mockResolvedValue(null);

    const res = await save({ draft: copy(VERIFIED) });

    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: TAILOR_ERRORS.noCv });
    expect(saveUserDraft).not.toHaveBeenCalled();
  });

  it("answers 409 when the store finds the row busy after all", async () => {
    vi.mocked(saveUserDraft).mockResolvedValue("busy");

    const res = await save({ draft: copy(VERIFIED), approve: true });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: TAILOR_ERRORS.cantEdit });
    expect(enqueueJob).not.toHaveBeenCalled();
  });

  describe("approving", () => {
    it("saves the approval and queues render-cv for this application", async () => {
      vi.mocked(getTailoredResume)
        .mockResolvedValueOnce(stored())
        .mockResolvedValueOnce(stored({ status: "rendering" }));

      const res = await save({ draft: copy(VERIFIED), approve: true });

      expect(res.status).toBe(200);
      expect(rateLimitCooldown).toHaveBeenCalledWith(`tailor:${USER}`, 10_000);
      expect(saveUserDraft).toHaveBeenCalledWith(USER, ID, VERIFIED, true);
      expect(enqueueJob).toHaveBeenCalledTimes(1);
      expect(enqueueJob).toHaveBeenCalledWith(USER, "render-cv", ID);
      expect(await res.json()).toMatchObject({ status: "rendering" });
    });

    it.each([["true"], [1], [{}], [null]])(
      "only approves on approve === true: %j only saves",
      async (approve) => {
        const res = await save({ draft: copy(VERIFIED), approve });

        expect(res.status).toBe(200);
        expect(saveUserDraft).toHaveBeenCalledWith(USER, ID, VERIFIED, false);
        expect(enqueueJob).not.toHaveBeenCalled();
        expect(rateLimitCooldown).not.toHaveBeenCalled();
      },
    );

    it("answers 409 when the CV was saved after the draft started", async () => {
      vi.mocked(getTailoredResume).mockResolvedValue(stored({ createdAt: new Date("2026-11-30") }));

      const res = await save({ draft: copy(VERIFIED), approve: true });

      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: TAILOR_ERRORS.cvChanged });
      expect(saveUserDraft).not.toHaveBeenCalled();
      expect(enqueueJob).not.toHaveBeenCalled();
    });

    it("still saves edits to a draft made before the CV changed", async () => {
      vi.mocked(getTailoredResume).mockResolvedValue(stored({ createdAt: new Date("2026-11-30") }));

      const res = await save({ draft: copy(VERIFIED), approve: false });

      expect(res.status).toBe(200);
      expect(saveUserDraft).toHaveBeenCalledWith(USER, ID, VERIFIED, false);
    });

    it("answers 429 with Retry-After when the user started something seconds ago", async () => {
      vi.mocked(rateLimitCooldown).mockResolvedValue({ limited: true, retryAfterMs: 3_000 });

      const res = await save({ draft: copy(VERIFIED), approve: true });

      expect(res.status).toBe(429);
      expect(res.headers.get("Retry-After")).toBe("3");
      expect(saveUserDraft).not.toHaveBeenCalled();
      expect(enqueueJob).not.toHaveBeenCalled();
    });

    it("fails the row when render-cv can't be queued, then answers 500", async () => {
      vi.mocked(enqueueJob).mockRejectedValue(Object.assign(new Error("x"), { name: "QueueDown" }));

      const res = await save({ draft: copy(VERIFIED), approve: true });

      expect(markTailorFailed).toHaveBeenCalledWith(
        USER,
        ID,
        TAILOR_ERRORS.startFailed,
        "rendering",
      );
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: TAILOR_ERRORS.startFailed });
      expect(console.error).toHaveBeenCalledWith(
        "[tailored-resume] PUT couldn't queue the render-cv job:",
        "QueueDown",
      );
    });
  });

  it("answers 500 in plain words, and never logs the draft or the CV", async () => {
    const edit = "Led a team of 4 engineers on billing";
    vi.mocked(saveUserDraft).mockRejectedValue(
      Object.assign(new Error(`could not save ${edit}`), {
        name: "PrismaClientUnknownRequestError",
      }),
    );

    const res = await save({ draft: withText(0, 0, edit) });

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: TAILOR_ERRORS.unknown });
    expect(console.error).toHaveBeenCalledWith(
      "[tailored-resume] PUT failed:",
      "PrismaClientUnknownRequestError",
    );
    expect(loggedText()).not.toContain(edit);
    expect(loggedText()).not.toContain(USER);
  });
});

// ─── GET …/pdf ────────────────────────────────────────────────────────────────

describe("GET /api/applications/[id]/tailored-resume/pdf", () => {
  const PDF_BYTES = new TextEncoder().encode("%PDF-1.7 tailored");
  const pdfStream = () =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(PDF_BYTES);
        controller.close();
      },
    });

  beforeEach(() => {
    vi.mocked(getTailoredResume).mockResolvedValue(
      stored({ status: "ready", pdfKey: cvPdfObjectKey(USER, ID) }),
    );
    vi.mocked(openCvPdf).mockResolvedValue({ stream: pdfStream(), size: PDF_BYTES.length });
  });

  it("streams the PDF as a private download named after the company", async () => {
    const res = await download();

    expect(res.status).toBe(200);
    expect(openCvPdf).toHaveBeenCalledWith(`cv/${USER}/${ID}.pdf`);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="resume-acme-corp.pdf"',
    );
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("Content-Length")).toBe(String(PDF_BYTES.length));
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PDF_BYTES);
  });

  it("leaves out Content-Length when the size isn't known", async () => {
    vi.mocked(openCvPdf).mockResolvedValue({ stream: pdfStream(), size: null });

    const res = await download();

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Length")).toBeNull();
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PDF_BYTES);
  });

  // P5-FW-I1: an edit or "Tailor again" keeps the key, and the last PDF stays the user's to
  // download (the review calls it "Download last PDF") until a new one replaces it.
  it.each(["draft", "drafting", "rendering", "failed"])(
    "streams the last PDF while the row is %s",
    async (status) => {
      vi.mocked(getTailoredResume).mockResolvedValue(
        stored({ status, pdfKey: cvPdfObjectKey(USER, ID) }),
      );

      const res = await download();

      expect(res.status).toBe(200);
      expect(openCvPdf).toHaveBeenCalledWith(`cv/${USER}/${ID}.pdf`);
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(PDF_BYTES);
    },
  );

  it("answers 404 when nothing has been tailored", async () => {
    vi.mocked(getTailoredResume).mockResolvedValue(null);

    const res = await download();

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "No PDF yet" });
    expect(openCvPdf).not.toHaveBeenCalled();
  });

  it.each(["ready", "draft", "rendering", "failed"])(
    "answers 404 and streams nothing for a %s row with no key",
    async (status) => {
      vi.mocked(getTailoredResume).mockResolvedValue(stored({ status, pdfKey: null }));

      const res = await download();

      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "No PDF yet" });
      expect(openCvPdf).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["another user's key", cvPdfObjectKey("user-2", ID)],
    ["another job's key", cvPdfObjectKey(USER, "00000000-0000-4000-8000-000000000000")],
    ["a key outside cv/", `Resumes/${USER}/resume.pdf`],
  ])("answers 404 and streams nothing when the row holds %s", async (_what, pdfKey) => {
    for (const status of ["ready", "draft"]) {
      vi.mocked(getTailoredResume).mockResolvedValue(stored({ status, pdfKey }));

      const res = await download();

      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "No PDF yet" });
      expect(openCvPdf).not.toHaveBeenCalled();
    }
  });

  it("answers 404 when the stored PDF is missing", async () => {
    vi.mocked(openCvPdf).mockResolvedValue(null);

    const res = await download();

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "No PDF yet" });
  });

  it("names the file resume.pdf when the company has no letters or digits", async () => {
    vi.mocked(getOwnedApplication).mockResolvedValue({ ...APP, company: "—" });

    const res = await download();

    expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="resume.pdf"');
  });

  it("answers 500 in plain words when the store breaks", async () => {
    vi.mocked(getTailoredResume).mockRejectedValue(new RangeError("x"));

    const res = await download();

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: TAILOR_ERRORS.unknown });
    expect(console.error).toHaveBeenCalledWith("[tailored-resume] GET pdf failed:", "RangeError");
  });
});
