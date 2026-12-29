import { beforeEach, describe, expect, it, vi } from "vitest";

// Both file readers are stand-ins.
const m = await vi.hoisted(async () => {
  const { webModule } = await import("./helpers/web-module.ts");
  return {
    mammoth: webModule("mammoth", "mammoth/lib/index.js"),
    unpdf: webModule("unpdf", "unpdf/dist/index.mjs"),
    extractRawText: vi.fn(),
    getDocumentProxy: vi.fn(),
    extractText: vi.fn(),
  };
});
vi.mock(m.mammoth, () => ({ extractRawText: m.extractRawText }));
vi.mock(m.unpdf, () => ({ getDocumentProxy: m.getDocumentProxy, extractText: m.extractText }));

import { extractResumeText, UnreadableResumeError } from "../web/lib/resume-extract.ts";

const file = Buffer.from("not really a document");

beforeEach(() => vi.resetAllMocks());

describe("extractResumeText", () => {
  it("returns the text of a file it can open", async () => {
    m.extractRawText.mockResolvedValue({ value: " Ada, Engineer " });
    expect(await extractResumeText(file, "docx")).toBe("Ada, Engineer");
    m.extractText.mockResolvedValue({ text: "Ada, Engineer\n" });
    expect(await extractResumeText(file, "PDF")).toBe("Ada, Engineer");
  });

  // The libraries' own words ("Can't find end of central directory : is this a zip file ?")
  // used to reach the user.
  it("says what to do about a damaged file, and keeps the library's words out of it", async () => {
    const raw = "Can't find end of central directory : is this a zip file ?";
    m.extractRawText.mockRejectedValue(new Error(raw));
    m.getDocumentProxy.mockRejectedValue(new Error(raw));
    for (const ext of ["docx", "pdf"]) {
      const error = await extractResumeText(file, ext).catch((e: unknown) => e as Error);
      expect(error, ext).toBeInstanceOf(UnreadableResumeError);
      expect((error as Error).message).toBe(
        "We couldn't open this file. It may be damaged or locked with a password. Save it again as a PDF or DOCX, then upload the new copy.",
      );
      expect(((error as Error).cause as Error).message).toBe(raw);
    }
  });

  it("asks for another format for an old Word file", async () => {
    await expect(extractResumeText(file, "doc")).rejects.toThrow(UnreadableResumeError);
    await expect(extractResumeText(file, "doc")).rejects.toThrow(/PDF or DOCX/);
  });
});
