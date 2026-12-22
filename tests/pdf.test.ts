import { beforeEach, describe, expect, it, vi } from "vitest";

import { generatePdf, rewriteFontUrls } from "../src/lib/pdf.js";

// No real browser and no real disk: both are replaced.
const m = vi.hoisted(() => {
  const page = {
    setContent: vi.fn(),
    evaluate: vi.fn(),
    pdf: vi.fn(),
  };
  const browser = {
    newPage: vi.fn(),
    close: vi.fn(),
  };
  return { page, browser, launch: vi.fn(), readFile: vi.fn(), writeFile: vi.fn() };
});

vi.mock("playwright", () => ({ chromium: { launch: m.launch } }));
vi.mock("node:fs/promises", () => ({ readFile: m.readFile, writeFile: m.writeFile }));

const { page, browser, readFile, writeFile } = m;

beforeEach(() => {
  vi.clearAllMocks();
  m.launch.mockResolvedValue(browser);
  browser.newPage.mockResolvedValue(page);
  browser.close.mockResolvedValue(undefined);
  page.setContent.mockResolvedValue(undefined);
  page.evaluate.mockResolvedValue(undefined);
  page.pdf.mockResolvedValue(Buffer.from("%PDF-1.7 /Type /Page "));
  readFile.mockResolvedValue("<p>from disk</p>");
  writeFile.mockResolvedValue(undefined);
});

describe("rewriteFontUrls", () => {
  it("points ./fonts/ at the fonts directory", () => {
    expect(rewriteFontUrls("src: url('./fonts/a.woff2') format", "/f")).toBe(
      "src: url('file:///f/a.woff2') format",
    );
  });

  it("normalises a double-quoted font url to single quotes", () => {
    expect(rewriteFontUrls('src: url("./fonts/b.woff2")', "/f")).toBe(
      "src: url('file:///f/b.woff2')",
    );
  });

  it("leaves other urls alone", () => {
    const css = "background: url('https://example.com/x.png')";
    expect(rewriteFontUrls(css, "/f")).toBe(css);
  });
});

describe("generatePdf", () => {
  it("renders an HTML string without touching the disk", async () => {
    const res = await generatePdf({
      html: "<style>src: url('./fonts/a.woff2')</style>",
      fontsDir: "/f",
    });

    expect(page.setContent.mock.calls[0][0]).toContain("url('file:///f/a.woff2')");
    expect(readFile).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    expect(res.outputPath).toBeNull();
    expect(res.buffer.toString()).toContain("%PDF");
    expect(res.pageCount).toBe(1);
    expect(res.size).toBe(res.buffer.length);
  });

  it("prints on the requested paper size and defaults to A4", async () => {
    await generatePdf({ html: "<p/>", format: "letter" });
    expect(page.pdf.mock.calls[0][0]).toMatchObject({ format: "letter", printBackground: true });

    await generatePdf({ html: "<p/>" });
    expect(page.pdf.mock.calls[1][0]).toMatchObject({ format: "a4" });
  });

  it("still reads and writes files for the CLI", async () => {
    const res = await generatePdf({
      inputPath: "in.html",
      outputPath: "out.pdf",
      fontsDir: "/f",
    });

    expect(readFile).toHaveBeenCalledTimes(1);
    expect(readFile.mock.calls[0][0]).toMatch(/in\.html$/);
    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(writeFile.mock.calls[0][0]).toMatch(/out\.pdf$/);
    expect(writeFile.mock.calls[0][1]).toBe(res.buffer);
    expect(res.outputPath).toMatch(/out\.pdf$/);
    expect(page.setContent.mock.calls[0][0]).toBe("<p>from disk</p>");
  });

  it("reads a file without writing when no output path is given", async () => {
    const res = await generatePdf({ inputPath: "in.html" });

    expect(readFile).toHaveBeenCalledTimes(1);
    expect(writeFile).not.toHaveBeenCalled();
    expect(res.outputPath).toBeNull();
  });

  it("closes the browser when rendering fails", async () => {
    page.pdf.mockRejectedValueOnce(new Error("boom"));

    await expect(generatePdf({ html: "<p/>" })).rejects.toThrow("boom");
    expect(browser.close).toHaveBeenCalled();
  });

  it("closes the browser after a successful render", async () => {
    await generatePdf({ html: "<p/>" });
    expect(browser.close).toHaveBeenCalledTimes(1);
  });
});
