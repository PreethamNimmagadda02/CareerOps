import { readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { chromium } from "playwright";

import { paths } from "./paths.js";

export type PdfFormat = "a4" | "letter";

export interface PdfResult {
  /** Where the PDF was written, or null when it was only returned in memory. */
  outputPath: string | null;
  pageCount: number;
  size: number;
  buffer: Buffer;
}

/** A `<style>` block. Résumé text is HTML-escaped, so it can't open one. */
const STYLE_BLOCK = /<style\b[^>]*>[\s\S]*?<\/style>/gi;

/**
 * A self-hosted font in a stylesheet: `url(./fonts/<name>.woff2)`, quoted or not. The name is a
 * plain file name (no slash, no leading dot), so only files in the fonts directory are read.
 */
const FONT_URL = /url\(\s*(['"]?)\.\/fonts\/([\w-][\w.-]*\.woff2)\1\s*\)/g;

/**
 * Inline the self-hosted fonts that `<style>` blocks reference as `./fonts/<name>.woff2`, as
 * `data:` URLs read from `fontsDir`. Chromium renders the PDF from an in-memory page
 * (`about:blank`), which isn't allowed to load `file://` URLs: a font pointed at on disk never
 * loads, and the PDF falls back to a system font.
 *
 * Only `<style>` blocks change, so text that happens to read `url(./fonts/…)` stays text. A
 * referenced font that isn't in `fontsDir` throws (ENOENT, naming the file): the template's
 * fonts ship with the app, so a missing one is a broken build, not a reason to print quietly in
 * another font.
 */
export function rewriteFontUrls(html: string, fontsDir: string): string {
  const inlined = new Map<string, string>();
  const dataUrl = (name: string): string => {
    let url = inlined.get(name);
    if (url === undefined) {
      const font = readFileSync(resolve(fontsDir, name));
      url = `data:font/woff2;base64,${font.toString("base64")}`;
      inlined.set(name, url);
    }
    return url;
  };
  return html.replace(STYLE_BLOCK, (block) =>
    block.replace(FONT_URL, (_match, _quote: string, name: string) => `url('${dataUrl(name)}')`),
  );
}

/**
 * Render HTML to a PDF using headless Chromium. The HTML comes from a file
 * (`inputPath`) or straight from memory (`html`). The PDF is always returned
 * as `buffer`, and is written to disk only when `outputPath` is given.
 */
export async function generatePdf(
  opts: ({ inputPath: string } | { html: string }) & {
    outputPath?: string;
    format?: PdfFormat;
    fontsDir?: string;
  },
): Promise<PdfResult> {
  const format = opts.format ?? "a4";
  const fontsDir = opts.fontsDir ?? paths.fontsDir;

  const source = "html" in opts ? opts.html : await readFile(resolve(opts.inputPath), "utf-8");
  const html = rewriteFontUrls(source, fontsDir);

  // With font hinting on, Linux Chromium rounds each letter's width, and the PDF's text reads back
  // with gaps in its words ("krish n an @ example.com"): bad for the software employers read it with.
  const browser = await chromium.launch({
    headless: true,
    args: ["--font-render-hinting=none"],
  });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);

    const buffer = await page.pdf({
      format,
      printBackground: true,
      margin: { top: "0.6in", right: "0.6in", bottom: "0.6in", left: "0.6in" },
      preferCSSPageSize: false,
    });

    const outputPath = opts.outputPath ? resolve(opts.outputPath) : null;
    if (outputPath) await writeFile(outputPath, buffer);

    const pageCount = (buffer.toString("latin1").match(/\/Type\s*\/Page[^s]/g) || []).length;
    return { outputPath, pageCount, size: buffer.length, buffer };
  } finally {
    await browser.close();
  }
}
