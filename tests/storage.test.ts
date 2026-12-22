import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

import {
  resumeObjectKey,
  extFromMime,
  uploadResume,
  downloadResume,
  deleteResume,
  openCvPdf,
  RESUME_MAX_BYTES,
} from "../web/lib/storage.ts";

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
    DeleteObjectCommand: class extends Cmd {},
  };
});

const ENV_KEYS = ["MINIO_ENDPOINT", "MINIO_ACCESS_KEY", "MINIO_SECRET_KEY"] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  vi.clearAllMocks();
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  process.env.MINIO_ENDPOINT = "http://minio:9000";
  process.env.MINIO_ACCESS_KEY = "access";
  process.env.MINIO_SECRET_KEY = "secret";
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("resumeObjectKey", () => {
  it("namespaces a resume per user and defaults to pdf", () => {
    expect(resumeObjectKey("user-1")).toBe("Resumes/user-1/resume.pdf");
    expect(resumeObjectKey("user-1", "docx")).toBe("Resumes/user-1/resume.docx");
  });
});

describe("extFromMime", () => {
  it("maps known résumé MIME types", () => {
    expect(extFromMime("application/pdf")).toBe("pdf");
    expect(extFromMime("application/msword")).toBe("doc");
    expect(
      extFromMime("application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    ).toBe("docx");
  });

  it("falls back to pdf for unknown types", () => {
    expect(extFromMime("image/png")).toBe("pdf");
  });
});

describe("RESUME_MAX_BYTES", () => {
  it("is 8 MB", () => {
    expect(RESUME_MAX_BYTES).toBe(8 * 1024 * 1024);
  });
});

describe("uploadResume", () => {
  it("uploads to the user key with content length and returns the key", async () => {
    s3send.mockResolvedValueOnce({});
    const buf = Buffer.from("PDFDATA");
    const key = await uploadResume("user-1", buf, "application/pdf", "pdf");

    expect(key).toBe("Resumes/user-1/resume.pdf");
    const cmd = s3send.mock.calls[0][0];
    expect(cmd.input).toMatchObject({
      Bucket: "careerops",
      Key: "Resumes/user-1/resume.pdf",
      ContentType: "application/pdf",
      ContentLength: buf.length,
    });
  });

  it("throws when MinIO env is not configured", async () => {
    delete process.env.MINIO_ENDPOINT;
    await expect(
      uploadResume("user-1", Buffer.from("x"), "application/pdf", "pdf"),
    ).rejects.toThrow(/MinIO is not configured/);
  });
});

describe("downloadResume", () => {
  it("returns the buffer and content type", async () => {
    s3send.mockResolvedValueOnce({
      Body: { transformToByteArray: async () => new Uint8Array([1, 2, 3]) },
      ContentType: "application/pdf",
    });

    const res = await downloadResume("Resumes/user-1/resume.pdf");
    expect(res).not.toBeNull();
    expect(res!.contentType).toBe("application/pdf");
    expect(Array.from(res!.buffer)).toEqual([1, 2, 3]);
  });

  it("defaults the content type when the object omits it", async () => {
    s3send.mockResolvedValueOnce({
      Body: { transformToByteArray: async () => new Uint8Array([9]) },
    });
    const res = await downloadResume("Resumes/user-1/resume.pdf");
    expect(res!.contentType).toBe("application/octet-stream");
  });

  it("returns null when the object is missing", async () => {
    s3send.mockRejectedValueOnce(new Error("NoSuchKey"));
    expect(await downloadResume("Resumes/user-1/missing.pdf")).toBeNull();
  });

  it("returns null when the response has no body", async () => {
    s3send.mockResolvedValueOnce({});
    expect(await downloadResume("Resumes/user-1/resume.pdf")).toBeNull();
  });
});

describe("deleteResume", () => {
  it("issues a delete for the given key", async () => {
    s3send.mockResolvedValueOnce({});
    await deleteResume("Resumes/user-1/resume.pdf");
    const cmd = s3send.mock.calls[0][0];
    expect(cmd.input).toMatchObject({
      Bucket: "careerops",
      Key: "Resumes/user-1/resume.pdf",
    });
  });
});

describe("openCvPdf", () => {
  it("opens a stored PDF as a web stream", async () => {
    const stream = new ReadableStream<Uint8Array>();
    s3send.mockResolvedValueOnce({
      Body: { transformToWebStream: () => stream },
      ContentLength: 7,
    });

    const res = await openCvPdf("cv/user-1/app-1.pdf");

    expect(res).toEqual({ stream, size: 7 });
    expect(res!.stream).toBe(stream);
    expect(s3send.mock.calls[0][0].input).toEqual({
      Bucket: "careerops",
      Key: "cv/user-1/app-1.pdf",
    });
  });

  it("reports an unknown size as null", async () => {
    const stream = new ReadableStream<Uint8Array>();
    s3send.mockResolvedValueOnce({ Body: { transformToWebStream: () => stream } });

    expect(await openCvPdf("cv/user-1/app-1.pdf")).toEqual({ stream, size: null });
  });

  it("returns null when the PDF is missing", async () => {
    const err = Object.assign(new Error("gone"), { name: "NoSuchKey" });
    s3send.mockRejectedValueOnce(err);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await openCvPdf("cv/user-1/missing.pdf")).toBeNull();
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("returns null and logs only the error name when the read fails", async () => {
    s3send.mockRejectedValueOnce(
      Object.assign(new Error("secret detail"), { name: "AccessDenied" }),
    );
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await openCvPdf("cv/user-1/app-1.pdf")).toBeNull();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("[storage] openCvPdf failed: AccessDenied");
    log.mockRestore();
  });

  it("returns null when the response has no body", async () => {
    s3send.mockResolvedValueOnce({ ContentLength: 7 });
    expect(await openCvPdf("cv/user-1/app-1.pdf")).toBeNull();
  });
});
