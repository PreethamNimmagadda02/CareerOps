import { DeleteObjectsCommand, ListObjectVersionsCommand } from "@aws-sdk/client-s3";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

import {
  reportObjectKey,
  reportObjectUrl,
  cvPdfObjectKey,
  uploadCvPdf,
  uploadReport,
  downloadReport,
  listReports,
  migrateReportKey,
  userObjectPrefixes,
  listUserObjects,
  deleteUserObjects,
} from "../src/lib/minio.js";
import { resumeObjectKey } from "../web/lib/storage.ts";

// Mock the S3 SDK: capture command inputs and control `send`.
const { s3send } = vi.hoisted(() => ({ s3send: vi.fn() }));

vi.mock("@aws-sdk/client-s3", () => {
  class Cmd {
    constructor(public input: unknown) {}
  }
  return {
    S3Client: class {
      send = s3send;
    },
    PutObjectCommand: class extends Cmd {},
    GetObjectCommand: class extends Cmd {},
    ListObjectsV2Command: class extends Cmd {},
    CopyObjectCommand: class extends Cmd {},
    DeleteObjectCommand: class extends Cmd {},
    ListObjectVersionsCommand: class extends Cmd {},
    DeleteObjectsCommand: class extends Cmd {},
  };
});

const ENV_KEYS = [
  "MINIO_ENDPOINT",
  "MINIO_PUBLIC_ENDPOINT",
  "MINIO_ACCESS_KEY",
  "MINIO_SECRET_KEY",
] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  vi.clearAllMocks();
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  process.env.MINIO_ENDPOINT = "http://minio:9000";
  process.env.MINIO_ACCESS_KEY = "access";
  process.env.MINIO_SECRET_KEY = "secret";
  delete process.env.MINIO_PUBLIC_ENDPOINT;
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("report key + url helpers", () => {
  it("namespaces report keys per user", () => {
    expect(reportObjectKey("user-1", "001-acme.md")).toBe("Reports/user-1/001-acme.md");
  });

  it("builds a public URL from MINIO_PUBLIC_ENDPOINT and trims a trailing slash", () => {
    process.env.MINIO_PUBLIC_ENDPOINT = "https://files.example.com/";
    expect(reportObjectUrl("user-1", "001-acme.md")).toBe(
      "https://files.example.com/careerops/Reports/user-1/001-acme.md",
    );
  });

  it("falls back to MINIO_ENDPOINT when no public endpoint is set", () => {
    expect(reportObjectUrl("user-1", "001-acme.md")).toBe(
      "http://minio:9000/careerops/Reports/user-1/001-acme.md",
    );
  });
});

describe("uploadReport", () => {
  it("uploads to the user-scoped key and returns just the filename", async () => {
    s3send.mockResolvedValueOnce({});
    const result = await uploadReport("user-1", "001-acme.md", "# Report");

    expect(result).toBe("001-acme.md");
    const cmd = s3send.mock.calls[0][0];
    expect(cmd.input).toMatchObject({
      Bucket: "careerops",
      Key: "Reports/user-1/001-acme.md",
      Body: "# Report",
      ContentType: "text/markdown; charset=utf-8",
    });
  });

  it("throws a configuration error when MinIO env is missing", async () => {
    delete process.env.MINIO_ENDPOINT;
    await expect(uploadReport("user-1", "f.md", "x")).rejects.toThrow(/MinIO not configured/);
    expect(s3send).not.toHaveBeenCalled();
  });
});

describe("tailored résumé PDF", () => {
  it("keys a tailored résumé PDF per user and job", () => {
    expect(cvPdfObjectKey("user-1", "app-1")).toBe("cv/user-1/app-1.pdf");
  });

  it("uploads the PDF with its type and length", async () => {
    s3send.mockResolvedValueOnce({});
    const buf = Buffer.from("%PDF-1.7 body");

    const key = await uploadCvPdf("user-1", "app-1", buf);

    expect(key).toBe("cv/user-1/app-1.pdf");
    expect(s3send.mock.calls[0][0].input).toEqual({
      Bucket: "careerops",
      Key: "cv/user-1/app-1.pdf",
      Body: buf,
      ContentType: "application/pdf",
      ContentLength: buf.length,
    });
  });

  it("throws a configuration error when MinIO env is missing", async () => {
    delete process.env.MINIO_ENDPOINT;
    await expect(uploadCvPdf("user-1", "app-1", Buffer.from("x"))).rejects.toThrow(
      /MinIO not configured/,
    );
    expect(s3send).not.toHaveBeenCalled();
  });
});

describe("downloadReport", () => {
  it("returns the markdown body as a string", async () => {
    s3send.mockResolvedValueOnce({
      Body: { transformToString: async () => "# Hello" },
    });
    expect(await downloadReport("user-1", "001-acme.md")).toBe("# Hello");
  });

  it("returns null when the object is missing", async () => {
    s3send.mockRejectedValueOnce(new Error("NoSuchKey"));
    expect(await downloadReport("user-1", "missing.md")).toBeNull();
  });
});

describe("listReports", () => {
  it("strips the user prefix and ignores empty keys", async () => {
    s3send.mockResolvedValueOnce({
      Contents: [
        { Key: "Reports/user-1/001-acme.md" },
        { Key: "Reports/user-1/002-globex.md" },
        { Key: "" },
        {},
      ],
    });

    const files = await listReports("user-1");
    expect(files).toEqual(["001-acme.md", "002-globex.md"]);

    const cmd = s3send.mock.calls[0][0];
    expect(cmd.input).toMatchObject({ Bucket: "careerops", Prefix: "Reports/user-1/" });
  });

  it("returns an empty array when there are no contents", async () => {
    s3send.mockResolvedValueOnce({});
    expect(await listReports("user-1")).toEqual([]);
  });
});

describe("migrateReportKey", () => {
  it("copies the flat legacy key to the user prefix then deletes the original", async () => {
    s3send.mockResolvedValue({});
    await migrateReportKey("user-1", "001-acme.md");

    expect(s3send).toHaveBeenCalledTimes(2);
    const copy = s3send.mock.calls[0][0];
    const del = s3send.mock.calls[1][0];
    expect(copy.input).toMatchObject({
      Bucket: "careerops",
      CopySource: "careerops/001-acme.md",
      Key: "Reports/user-1/001-acme.md",
    });
    expect(del.input).toMatchObject({ Bucket: "careerops", Key: "001-acme.md" });
  });
});

// ─── One user's files ────────────────────────────────────────────────────────

type Page = Record<string, unknown>;
type Input = Record<string, unknown>;

/** The `input` of every request of one command type, in the order it was sent. */
function inputsOf(command: new (input: never) => unknown): Input[] {
  return s3send.mock.calls
    .map(([cmd]) => cmd)
    .filter((cmd) => cmd instanceof command)
    .map((cmd) => (cmd as { input: Input }).input);
}
const deleteInputs = () => inputsOf(DeleteObjectsCommand);
const listVersionPrefixes = () => inputsOf(ListObjectVersionsCommand).map((i) => i.Prefix);

/** Answers each ListObjectVersions request with the next page queued for its prefix, `{}` when none is left. */
function fakeVersionListing(pagesByPrefix: Record<string, Page[]>, deleteResult: Page = {}) {
  const queues = Object.fromEntries(
    Object.entries(pagesByPrefix).map(([prefix, pages]) => [prefix, [...pages]]),
  );
  s3send.mockImplementation(async (cmd: unknown) => {
    if (cmd instanceof ListObjectVersionsCommand) {
      const { Prefix } = (cmd as unknown as { input: { Prefix: string } }).input;
      return queues[Prefix]?.shift() ?? {};
    }
    return deleteResult;
  });
}

describe("userObjectPrefixes", () => {
  it("gives the user's three folders, each ending in a slash", () => {
    expect(userObjectPrefixes("ck1")).toEqual(["Reports/ck1/", "Resumes/ck1/", "cv/ck1/"]);
  });

  it("refuses an id that could reach other users' files", () => {
    for (const id of ["", " ", "a/b", "..", "a b", "*", "ck1\n"]) {
      expect(() => userObjectPrefixes(id)).toThrow("Unsafe user id");
    }
  });

  it("covers every key the app writes for a user", () => {
    const [reports, resumes, cv] = userObjectPrefixes("u1");
    expect(reportObjectKey("u1", "001-acme.md").startsWith(reports)).toBe(true);
    expect(resumeObjectKey("u1", "docx").startsWith(resumes)).toBe(true);
    expect(cvPdfObjectKey("u1", "app-1").startsWith(cv)).toBe(true);
  });
});

describe("listUserObjects", () => {
  beforeEach(() => {
    s3send.mockReset();
  });

  it("lists current files in all three folders, following continuation tokens", async () => {
    s3send.mockImplementation(async (cmd: { input: Input }) => {
      const { Prefix, ContinuationToken } = cmd.input;
      if (Prefix === "Reports/u1/" && !ContinuationToken) {
        return {
          Contents: [{ Key: "Reports/u1/b.md" }],
          IsTruncated: true,
          NextContinuationToken: "t",
        };
      }
      if (Prefix === "Reports/u1/") return { Contents: [{ Key: "Reports/u1/a.md" }] };
      if (Prefix === "Resumes/u1/") return { Contents: [{ Key: "Resumes/u1/resume.pdf" }] };
      return {};
    });

    expect(await listUserObjects("u1")).toEqual([
      "Reports/u1/a.md",
      "Reports/u1/b.md",
      "Resumes/u1/resume.pdf",
    ]);

    const inputs = s3send.mock.calls.map(([cmd]) => cmd.input);
    expect(inputs.map((i) => i.Prefix)).toEqual([
      "Reports/u1/",
      "Reports/u1/",
      "Resumes/u1/",
      "cv/u1/",
    ]);
    expect(inputs[0].ContinuationToken).toBeUndefined();
    expect(inputs[1].ContinuationToken).toBe("t");
    expect(inputs.every((i) => i.Bucket === "careerops")).toBe(true);
  });

  it("sends nothing for an unsafe id", async () => {
    await expect(listUserObjects("../other")).rejects.toThrow("Unsafe user id");
    expect(s3send).not.toHaveBeenCalled();
  });
});

describe("deleteUserObjects", () => {
  beforeEach(() => {
    s3send.mockReset();
  });

  it("deletes every version and delete marker by version id", async () => {
    fakeVersionListing(
      {
        "Reports/u1/": [
          {
            Versions: [
              { Key: "Reports/u1/a.md", VersionId: "v1" },
              { Key: "Reports/u1/a.md", VersionId: "v2" },
            ],
            DeleteMarkers: [{ Key: "Reports/u1/a.md", VersionId: "m1" }],
          },
        ],
        "Resumes/u1/": [{ Versions: [{ Key: "Resumes/u1/resume.pdf", VersionId: "null" }] }],
      },
      { Deleted: [], Errors: [] },
    );

    expect(await deleteUserObjects("u1")).toBe(4);
    expect(deleteInputs()).toEqual([
      {
        Bucket: "careerops",
        Delete: {
          Objects: [
            { Key: "Reports/u1/a.md", VersionId: "v1" },
            { Key: "Reports/u1/a.md", VersionId: "v2" },
            { Key: "Reports/u1/a.md", VersionId: "m1" },
            { Key: "Resumes/u1/resume.pdf", VersionId: "null" },
          ],
          Quiet: true,
        },
      },
    ]);
  });

  it("follows key and version-id markers across pages", async () => {
    fakeVersionListing({
      "Reports/u1/": [
        {
          Versions: [{ Key: "Reports/u1/a.md", VersionId: "v1" }],
          IsTruncated: true,
          NextKeyMarker: "k",
          NextVersionIdMarker: "vm",
        },
        { Versions: [{ Key: "Reports/u1/b.md", VersionId: "v2" }] },
      ],
    });

    expect(await deleteUserObjects("u1")).toBe(2);

    const reportCalls = inputsOf(ListObjectVersionsCommand).filter(
      (i) => i.Prefix === "Reports/u1/",
    );
    expect(reportCalls).toHaveLength(2);
    expect(reportCalls[0].KeyMarker).toBeUndefined();
    expect(reportCalls[0].VersionIdMarker).toBeUndefined();
    expect(reportCalls[1].KeyMarker).toBe("k");
    expect(reportCalls[1].VersionIdMarker).toBe("vm");
    expect(deleteInputs()).toHaveLength(1);
  });

  it("sends at most 1,000 objects per request", async () => {
    const versions = Array.from({ length: 2500 }, (_, i) => ({
      Key: `Reports/u1/${i}.md`,
      VersionId: `v${i}`,
    }));
    fakeVersionListing({ "Reports/u1/": [{ Versions: versions }] });

    expect(await deleteUserObjects("u1")).toBe(2500);

    const sent = deleteInputs().map((i) => (i.Delete as { Objects: unknown[] }).Objects);
    expect(sent.map((objects) => objects.length)).toEqual([1000, 1000, 500]);
    expect(sent.flat()).toEqual(versions);
  });

  it("fails when the store couldn't delete an object", async () => {
    fakeVersionListing(
      { "Reports/u1/": [{ Versions: [{ Key: "Reports/u1/a.md", VersionId: "v1" }] }] },
      { Errors: [{ Key: "Reports/u1/a.md", Code: "AccessDenied" }] },
    );

    await expect(deleteUserObjects("u1")).rejects.toThrow("Couldn't delete 1 stored file(s)");
  });

  it("asks only about the user's own folders and deletes nothing when they are empty", async () => {
    fakeVersionListing({});

    expect(await deleteUserObjects("u1")).toBe(0);
    expect(listVersionPrefixes()).toEqual(["Reports/u1/", "Resumes/u1/", "cv/u1/"]);
    expect(deleteInputs()).toEqual([]);
  });

  it("sends nothing for an unsafe id", async () => {
    await expect(deleteUserObjects("a/b")).rejects.toThrow("Unsafe user id");
    expect(s3send).not.toHaveBeenCalled();
  });
});
