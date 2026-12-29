import { beforeEach, describe, expect, it, vi } from "vitest";

import { paths } from "../src/lib/paths.js";
import { generatePdf, rewriteFontUrls } from "../src/lib/pdf.js";

// No real browser and no real disk: both are replaced. Fonts are read from a fake fonts
// directory, `/f`, unless a test reads the real one.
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
  return {
    page,
    browser,
    launch: vi.fn(),
    readFile: vi.fn(),
    writeFile: vi.fn(),
    readFileSync: vi.fn(),
  };
});

vi.mock("playwright", () => ({ chromium: { launch: m.launch } }));
vi.mock("node:fs/promises", () => ({ readFile: m.readFile, writeFile: m.writeFile }));
vi.mock("node:fs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs")>()),
  readFileSync: m.readFileSync,
}));

const { page, browser, readFile, writeFile, readFileSync } = m;

/** The fake fonts directory: two fonts, as bytes. */
const FONTS: Record<string, Buffer> = {
  "/f/a.woff2": Buffer.from("wOF2 font a"),
  "/f/b.woff2": Buffer.from("wOF2 font b"),
};
const dataUrl = (path: string) => `url('data:font/woff2;base64,${FONTS[path].toString("base64")}')`;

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
  readFileSync.mockImplementation((path: string) => {
    const font = FONTS[path];
    if (font) return font;
    throw Object.assign(new Error(`ENOENT: no such file or directory, open '${path}'`), {
      code: "ENOENT",
    });
  });
});

// P5-FW-I2: Chromium won't load file:// fonts into an in-memory page, so they're inlined.
describe("rewriteFontUrls", () => {
  const style = (css: string) => `<style>${css}</style>`;

  it("inlines a single-quoted font as a data URL", () => {
    expect(rewriteFontUrls(style("src: url('./fonts/a.woff2') format('woff2');"), "/f")).toBe(
      style(`src: ${dataUrl("/f/a.woff2")} format('woff2');`),
    );
  });

  it("inlines double-quoted and unquoted fonts the same way", () => {
    expect(rewriteFontUrls(style('src: url("./fonts/b.woff2")'), "/f")).toBe(
      style(`src: ${dataUrl("/f/b.woff2")}`),
    );
    // T6 M4: the unquoted form used to come out with a stray quote.
    expect(rewriteFontUrls(style("src: url(./fonts/a.woff2) format('woff2')"), "/f")).toBe(
      style(`src: ${dataUrl("/f/a.woff2")} format('woff2')`),
    );
    expect(rewriteFontUrls(style("src: url( './fonts/a.woff2' )"), "/f")).toBe(
      style(`src: ${dataUrl("/f/a.woff2")}`),
    );
  });

  it("reads each font once, however often it's named", () => {
    const css = style("src: url('./fonts/a.woff2'); src: url(./fonts/a.woff2)");
    expect(rewriteFontUrls(css, "/f")).toBe(
      style(`src: ${dataUrl("/f/a.woff2")}; src: ${dataUrl("/f/a.woff2")}`),
    );
    expect(readFileSync).toHaveBeenCalledTimes(1);
  });

  it("fails loudly, naming the file, when a font isn't in the fonts directory", () => {
    expect(() => rewriteFontUrls(style("src: url('./fonts/missing.woff2')"), "/f")).toThrow(
      /ENOENT.*missing\.woff2/,
    );
  });

  it("leaves other urls alone", () => {
    const css = style("background: url('https://example.com/x.png')");
    expect(rewriteFontUrls(css, "/f")).toBe(css);
    expect(rewriteFontUrls("background: url('https://example.com/x.png')", "/f")).toBe(
      "background: url('https://example.com/x.png')",
    );
  });

  it("changes nothing outside a <style> block, so résumé text stays text", () => {
    const text = "<p>Wrote url(./fonts/a.woff2) loaders</p>";
    expect(rewriteFontUrls(text, "/f")).toBe(text);
    expect(readFileSync).not.toHaveBeenCalled();
  });

  it("reads nothing outside the fonts directory", () => {
    for (const css of [
      "src: url('./fonts/../secret.woff2')",
      "src: url('./fonts/sub/a.woff2')",
      "src: url('./fonts/.hidden.woff2')",
      "src: url('./fonts/a.ttf')",
    ]) {
      expect(rewriteFontUrls(style(css), "/f")).toBe(style(css));
    }
    expect(readFileSync).not.toHaveBeenCalled();
  });

  it("inlines every font the résumé template names, from the app's fonts directory", async () => {
    const fs = await vi.importActual<typeof import("node:fs")>("node:fs");
    readFileSync.mockImplementation(fs.readFileSync);
    const template = fs.readFileSync(paths.cvTemplate, "utf-8");

    const html = rewriteFontUrls(template, paths.fontsDir);

    expect(html).not.toContain("./fonts/");
    const fonts = [...html.matchAll(/url\('data:font\/woff2;base64,([A-Za-z0-9+/=]+)'\)/g)];
    expect(fonts).toHaveLength(4);
    for (const [, base64] of fonts) {
      // A woff2 file starts with its signature, "wOF2".
      expect(Buffer.from(base64, "base64").subarray(0, 4).toString("latin1")).toBe("wOF2");
    }
  });
});

describe("generatePdf", () => {
  it("renders an HTML string with its fonts inlined, reading and writing no other file", async () => {
    const res = await generatePdf({
      html: "<style>src: url('./fonts/a.woff2')</style>",
      fontsDir: "/f",
    });

    expect(page.setContent.mock.calls[0][0]).toBe(`<style>src: ${dataUrl("/f/a.woff2")}</style>`);
    expect(readFileSync).toHaveBeenCalledWith("/f/a.woff2");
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

  // With hinting on, Linux Chromium rounds each letter's width and the PDF's text reads back as
  // "krish n an @ example.com". Employers' software would read it the same way.
  it("starts Chromium with font hinting off, so the text reads back as written", async () => {
    await generatePdf({ html: "<p/>" });
    expect(m.launch.mock.calls[0][0]).toMatchObject({ args: ["--font-render-hinting=none"] });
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

  it("fails before starting a browser when a font is missing", async () => {
    await expect(
      generatePdf({ html: "<style>src: url(./fonts/missing.woff2)</style>", fontsDir: "/f" }),
    ).rejects.toThrow(/missing\.woff2/);
    expect(m.launch).not.toHaveBeenCalled();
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
