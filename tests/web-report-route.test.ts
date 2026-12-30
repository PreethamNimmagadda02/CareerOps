import { gunzipSync } from "node:zlib";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// One job's report: read it, say how far it is, or have it written. The tables are arrays the
// queries are matched against, and the file store is a map; the queue's queries are the real ones.

interface JobRow {
  id: string;
  userId: string;
  command: string;
  target: string | null;
  status: string;
  createdAt: Date;
}
type Row = Record<string, unknown>;

const store = vi.hoisted(() => ({
  applications: [] as Row[],
  jobs: [] as JobRow[],
  files: new Map<string, string>(),
  postings: new Map<string, string>(),
}));

vi.mock("../src/lib/db.js", () => {
  /** Only what these queries use: equality, `in`, and the newest first. */
  const matches = (row: Row, where: Row) =>
    Object.entries(where).every(([key, want]) =>
      typeof want === "object" && want !== null
        ? (want as { in: unknown[] }).in.includes(row[key])
        : row[key] === want,
    );
  const newest = (a: JobRow, b: JobRow) => b.createdAt.getTime() - a.createdAt.getTime();
  const jobs = (where: Row) => store.jobs.filter((job) => matches({ ...job }, where)).sort(newest);
  return {
    db: {
      application: {
        findFirst: async ({ where }: { where: Row }) =>
          store.applications.find((row) => matches(row, where)) ?? null,
      },
      job: {
        findFirst: async ({ where }: { where: Row }) => jobs(where)[0] ?? null,
        count: async ({ where }: { where: Row }) => jobs(where).length,
        create: async ({ data }: { data: Omit<JobRow, "id" | "status" | "createdAt"> }) => {
          const at = new Date(2026, 11, 31, 0, 0, store.jobs.length);
          const row = { id: `job-${store.jobs.length}`, status: "Queued", createdAt: at, ...data };
          store.jobs.push(row);
          return row;
        },
      },
    },
  };
});
vi.mock("../src/lib/postings.js", () => ({
  getPostingJD: async (url: string) => store.postings.get(url) ?? null,
}));
vi.mock("@aws-sdk/client-s3", () => {
  class Command {
    constructor(readonly input: { Key: string; Prefix?: string }) {}
  }
  class S3Client {
    async send({ input }: Command) {
      // A file's place in the store says how old it is: the last one is the newest.
      if (input.Prefix !== undefined) {
        const Contents = [...store.files.keys()]
          .map((Key, age) => ({ Key, LastModified: new Date(age) }))
          .filter(({ Key }) => Key.startsWith(input.Prefix!));
        return { Contents: Contents.length > 0 ? Contents : undefined };
      }
      const text = store.files.get(input.Key);
      if (text === undefined) {
        throw Object.assign(new Error(`no ${input.Key} for user-1`), { name: "NoSuchKey" });
      }
      return { Body: { transformToString: async () => text } };
    }
  }
  return {
    S3Client,
    GetObjectCommand: Command,
    PutObjectCommand: Command,
    DeleteObjectsCommand: Command,
    ListObjectsV2Command: Command,
  };
});
// The route imports these through the web app's "@/" alias, which vitest doesn't resolve.
vi.mock("@/lib/session", () => ({ requireUserId: vi.fn() }));
vi.mock("@/lib/json-response", () => import("../web/lib/json-response.ts"));
vi.mock("@/lib/report-view", () => import("../web/lib/report-view.ts"));

import { requireUserId } from "@/lib/session";
import { GET, POST } from "../web/app/api/applications/[id]/report/route.ts";
import { APP_ID, USER_ID } from "./fixtures/tailor.js";

const OTHER_ID = "9c1d7a52-6f0b-4e3a-8d2c-5b4a3f2e1d0c";
const JD =
  "Backend Engineer, Payments. What you will do: own the payments API end to end and mentor " +
  "two engineers. Requirements: 5+ years of experience with Go and Postgres, and strong skills " +
  "in distributed systems. Benefits: health, dental and a yearly learning budget.";
const FILE = "007-acme-2026-12-31.md";
const MARKDOWN = `# Evaluation: Acme — Backend Engineer

**Date:** 2026-12-31
**URL:** https://jobs.test/1
**Provider:** Nvidia (nemotron)
**Report #:** 7

---

## A) ROLE SUMMARY
Payments.
`;

/** One of the user's jobs: scored, with the text the score was made from, and no report. */
function job(overrides: Row = {}): void {
  store.applications.push({
    id: APP_ID,
    userId: USER_ID,
    company: "Acme",
    role: "Backend Engineer",
    score: "4.1/5",
    scoreNumeric: 4.1,
    url: "https://jobs.test/1",
    jdText: null,
    scoredText: JD,
    reportName: "",
    ...overrides,
  });
}

function queued(overrides: Partial<JobRow> = {}): void {
  const n = store.jobs.length;
  store.jobs.push({
    id: `job-${n}`,
    userId: USER_ID,
    command: "report",
    target: APP_ID,
    status: "Queued",
    createdAt: new Date(2026, 11, 30, 0, 0, n),
    ...overrides,
  });
}

const ask = async (method: typeof GET, id = APP_ID, headers: HeadersInit = {}) => {
  const res = await method(new Request("http://app.test/", { headers }), {
    params: Promise.resolve({ id }),
  });
  return { status: res.status, body: await res.json() };
};
const read = (id?: string) => ask(GET, id);
const write = (id?: string) => ask(POST, id);

const logged = vi.spyOn(console, "error");
const warned = vi.spyOn(process.stderr, "write");

beforeEach(() => {
  store.applications = [];
  store.jobs = [];
  store.files.clear();
  store.postings.clear();
  vi.mocked(requireUserId).mockResolvedValue(USER_ID);
  vi.stubEnv("MINIO_ENDPOINT", "http://files.test");
  vi.stubEnv("MINIO_ACCESS_KEY", "key");
  vi.stubEnv("MINIO_SECRET_KEY", "secret");
  logged.mockReset();
  warned.mockReset().mockReturnValue(true);
});
afterEach(() => vi.unstubAllEnvs());

describe.each([
  ["GET", GET],
  ["POST", POST],
])("%s /api/applications/:id/report", (_name, method) => {
  it("needs a signed-in user", async () => {
    job();
    vi.mocked(requireUserId).mockResolvedValue(null as never);
    expect((await ask(method)).status).toBe(401);
    expect(store.jobs).toEqual([]);
  });

  it("knows no such job when the id is no id, the job is gone, or it is someone else's", async () => {
    job({ id: OTHER_ID, userId: "user-2", reportName: FILE });
    store.files.set(`Reports/user-2/${FILE}`, MARKDOWN);
    for (const id of ["42", APP_ID, OTHER_ID]) {
      expect(await ask(method, id)).toEqual({ status: 404, body: { error: "Job not found" } });
    }
    expect(store.jobs).toEqual([]);
  });

  it("answers with the report named on the job's row", async () => {
    job({ reportName: FILE });
    store.files.set(`Reports/${USER_ID}/${FILE}`, MARKDOWN);
    expect(await ask(method)).toEqual({
      status: 200,
      body: {
        state: "ready",
        report: {
          number: "007",
          path: `Reports/${USER_ID}/${FILE}`,
          absolutePath: `MinIO/Reports/${USER_ID}/${FILE}`,
          company: "Acme",
          role: "Backend Engineer",
          markdown: MARKDOWN,
          url: "https://jobs.test/1",
          provider: "Nvidia (nemotron)",
          date: "2026-12-31",
        },
      },
    });
    expect(store.jobs).toEqual([]);
  });

  // A run that went past midnight (UTC) named the file by one day and the row by the other.
  it("finds a report whose file has another date than the row says", async () => {
    job({ reportName: FILE });
    const file = (name: string) => `Reports/${USER_ID}/${name}`;
    store.files.set(file("007-acme-2026-12-30.md"), "an older one");
    store.files.set(file("007-acme-2027-01-01.md"), MARKDOWN);
    store.files.set(file("0071-globex-2027-01-02.md"), "another job's");
    store.files.set("Reports/user-2/007-acme-2027-01-02.md", "someone else's");
    const { status, body } = await ask(method);
    expect(status).toBe(200);
    expect(body).toMatchObject({
      state: "ready",
      report: { number: "007", path: file("007-acme-2027-01-01.md"), markdown: MARKDOWN },
    });
  });

  it("says so when the stored file can't be read, and logs only the error's name", async () => {
    job({ reportName: FILE });
    expect(await ask(method)).toEqual({
      status: 502,
      body: { error: "We couldn't open this report." },
    });
    const lines = [...logged.mock.calls, ...warned.mock.calls].map((line) => line.join(" "));
    expect(lines.join("\n")).toContain("NoSuchKey");
    expect(lines.join("\n")).not.toContain(USER_ID);
    expect(lines.join("\n")).not.toContain("acme");
  });

  it.each(["Queued", "Running"])("says it is being written while its job is %s", async (status) => {
    job();
    queued({ status });
    expect((await ask(method)).body).toEqual({ state: "writing" });
    expect(store.jobs).toHaveLength(1);
  });

  it("says there is nothing left to write it from", async () => {
    job({ scoredText: null });
    expect(await ask(method)).toEqual({ status: 200, body: { state: "no_text" } });
    expect(store.jobs).toEqual([]);
  });
});

describe("GET /api/applications/:id/report", () => {
  it("sends a long report compressed", async () => {
    job({ reportName: FILE });
    store.files.set(`Reports/${USER_ID}/${FILE}`, MARKDOWN + "Long. ".repeat(500));
    const res = await GET(
      new Request("http://app.test/", { headers: { "accept-encoding": "gzip" } }),
      { params: Promise.resolve({ id: APP_ID }) },
    );
    expect(res.headers.get("content-encoding")).toBe("gzip");
    const body = JSON.parse(gunzipSync(Buffer.from(await res.arrayBuffer())).toString());
    expect(body.state).toBe("ready");
  });

  it("says it isn't written when nobody asked for it", async () => {
    job();
    // A résumé made for the same job, and another job's report, are neither here nor there.
    queued({ command: "tailor", status: "Running" });
    queued({ target: OTHER_ID, status: "Running" });
    expect(await read()).toEqual({ status: 200, body: { state: "none" } });
  });

  it.each(["Failed", "Canceled"])("says it failed when the last try was %s", async (status) => {
    job();
    queued({ status: "Succeeded" });
    queued({ status });
    expect(await read()).toEqual({ status: 200, body: { state: "failed" } });
  });

  it("finds the text in the job's own description or in the shared posting", async () => {
    job({ scoredText: null, jdText: JD });
    expect((await read()).body).toEqual({ state: "none" });
    store.applications = [];
    job({ scoredText: null });
    store.postings.set("https://jobs.test/1", JD);
    expect((await read()).body).toEqual({ state: "none" });
  });

  it("says it is being written even once its text is gone", async () => {
    job({ scoredText: null });
    queued({ status: "Running" });
    expect((await read()).body).toEqual({ state: "writing" });
  });
});

describe("POST /api/applications/:id/report", () => {
  it("queues the report of this job", async () => {
    job();
    expect(await write()).toEqual({ status: 202, body: { state: "writing" } });
    expect(store.jobs).toEqual([
      expect.objectContaining({ userId: USER_ID, command: "report", target: APP_ID }),
    ]);
  });

  it("queues it again after a failure", async () => {
    job();
    queued({ status: "Failed" });
    expect((await write()).status).toBe(202);
    expect(store.jobs.map((row) => row.status)).toEqual(["Failed", "Queued"]);
  });

  it("refuses a job that has no score", async () => {
    job({ score: "N/A", scoreNumeric: null, scoredText: null, jdText: JD });
    expect(await write()).toEqual({
      status: 422,
      body: { error: "This job isn't scored yet, so it has no report." },
    });
    expect(store.jobs).toEqual([]);
  });

  it("writes at most three of one person's reports at a time", async () => {
    job();
    queued({ target: OTHER_ID, status: "Running" });
    queued({ target: OTHER_ID });
    // Not theirs, not a report, and over: none of these count.
    queued({ target: OTHER_ID, userId: "user-2" });
    queued({ target: OTHER_ID, command: "tailor" });
    queued({ target: OTHER_ID, status: "Succeeded" });
    expect((await write()).status).toBe(202);

    store.jobs = store.jobs.filter((row) => row.target !== APP_ID);
    queued({ target: OTHER_ID });
    const before = store.jobs.length;
    expect(await write()).toEqual({
      status: 429,
      body: { error: "Three reports are already being written. Try again in a moment." },
    });
    expect(store.jobs).toHaveLength(before);
  });
});
