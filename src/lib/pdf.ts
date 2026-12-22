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

/**
 * Point self-hosted fonts referenced as `./fonts/` at absolute `file://` URLs
 * so Chromium can load them while rendering an in-memory page.
 */
export function rewriteFontUrls(html: string, fontsDir: string): string {
  return html
    .replace(/url\(['"]?\.\/fonts\//g, `url('file://${fontsDir}/`)
    .replace(/file:\/\/([^'")]+)\.woff2['"]\)/g, `file://$1.woff2')`);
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

  const browser = await chromium.launch({ headless: true });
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
