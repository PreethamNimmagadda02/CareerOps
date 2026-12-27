import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";

// There is no DOM library here, so the logo is rendered with react-dom/server, and react is
// loaded the way the web app's files find it (web/, or the root in CI), as
// tests/web-combobox.test.ts does.
const { createElement, renderToStaticMarkup } = await vi.hoisted(async () => {
  const { createRequire } = await import("node:module");
  const webRequire = createRequire(new URL("../web/package.json", import.meta.url));
  const react = webRequire("react");
  // Next compiles JSX with the automatic runtime, and vitest with the classic one, which calls
  // a global `React`.
  (globalThis as { React?: unknown }).React = react;
  return { ...react, ...webRequire("react-dom/server") } as {
    createElement: (type: unknown, props?: unknown, ...children: unknown[]) => unknown;
    renderToStaticMarkup: (element: unknown) => string;
  };
});

// The class helper comes from packages only installed under web/.
vi.mock("@/lib/utils", () => ({ cn: (...parts: unknown[]) => parts.filter(Boolean).join(" ") }));

import { BRAND } from "../src/lib/brand.js";
import {
  Logo,
  LOGO_ARROW,
  LOGO_CASE,
  LOGO_HANDLE,
  LOGO_STOPS,
  LOGO_STROKES,
  LOGO_TILE,
  Wordmark,
} from "../web/components/brand.tsx";

afterAll(() => {
  delete (globalThis as { React?: unknown }).React;
});

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const render = (type: unknown, props: object = {}) =>
  renderToStaticMarkup(createElement(type, props));

describe("the product's name", () => {
  it("is CareerOps, with a file-name form and a line that starts with it", () => {
    expect(BRAND.name).toBe("CareerOps");
    expect(BRAND.slug).toBe("careerops");
    expect(BRAND.description.startsWith(`${BRAND.name} `)).toBe(true);
    expect(BRAND.tagline).not.toMatch(/[.!]$/);
  });

  it("is written in one place: no screen, page or message spells it out", () => {
    // The promise in src/lib/brand.ts is that a new name is one edit. A screen that typed the
    // name itself would keep the old one.
    const SKIP = new Set(["node_modules", ".next"]);
    const files = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        if (SKIP.has(entry.name)) return [];
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return files(path);
        return /\.(ts|tsx|css|svg)$/.test(entry.name) ? [path] : [];
      });
    // Comments may name it, and so does the agent the app calls other sites as.
    const shown = (path: string) =>
      readFileSync(path, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|\s)\/\/.*$/gm, "")
        .replace(/CareerOps\/1\.0/g, "");
    const spelled = ["web/app", "web/components", "web/lib"]
      .flatMap((dir) => files(join(ROOT, dir)))
      .filter((path) => shown(path).includes(BRAND.name))
      .map((path) => path.slice(ROOT.length));
    expect(spelled).toEqual([]);
  });
});

describe("the logo", () => {
  it("is a briefcase, centred on its tile with room around it", () => {
    const right = 32 - LOGO_CASE.x - LOGO_CASE.width;
    expect(right).toBeCloseTo(LOGO_CASE.x, 5);
    expect(LOGO_CASE.x).toBeGreaterThan(4);
    // From the top of the handle to the bottom of the case, as far from one edge as the other.
    const handleTop = 7.6 - LOGO_STROKES.handle / 2;
    expect(LOGO_HANDLE).toContain(" 7.6H");
    expect(32 - LOGO_CASE.y - LOGO_CASE.height).toBeCloseTo(handleTop, 0);
  });

  it("cuts an arrow into the case that points up and stays inside it", () => {
    const points = [...LOGO_ARROW.matchAll(/([\d.]+) ([\d.]+)/g)].map((m) => [
      Number(m[1]),
      Number(m[2]),
    ]) as [number, number][];
    const edge = LOGO_STROKES.arrow / 2;
    for (const [x, y] of points) {
      expect(x - edge).toBeGreaterThan(LOGO_CASE.x);
      expect(x + edge).toBeLessThan(LOGO_CASE.x + LOGO_CASE.width);
      expect(y - edge).toBeGreaterThan(LOGO_CASE.y);
      expect(y + edge).toBeLessThan(LOGO_CASE.y + LOGO_CASE.height);
    }
    // The tip is its highest point, on the middle line.
    const tip = points.reduce((a, b) => (b[1] < a[1] ? b : a));
    expect(tip[0]).toBe(16);
  });

  it("draws the tile, the case and the arrow, and is an image named for the product", () => {
    const html = render(Logo);
    expect(html).toContain(`role="img"`);
    expect(html).toContain(`aria-label="${BRAND.name}"`);
    for (const d of [LOGO_TILE, LOGO_HANDLE, LOGO_ARROW]) expect(html).toContain(`d="${d}"`);
    expect(html).toContain(`<rect x="${LOGO_CASE.x}" y="${LOGO_CASE.y}"`);
    expect(html).not.toContain("logo-arrow");
  });

  it("gives each mark on a page its own gradient", () => {
    const html = renderToStaticMarkup(
      createElement("div", null, createElement(Logo), createElement(Logo)),
    );
    const ids = [...html.matchAll(/<linearGradient id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) {
      expect(id).toMatch(/^[a-zA-Z][a-zA-Z0-9-]*$/);
      expect(html).toContain(`fill="url(#${id})"`);
    }
  });

  it("has its arrow rise into the case only when asked to", () => {
    expect(render(Logo, { animated: true }).match(/class="logo-arrow"/g)).toHaveLength(1);
  });

  it("is the same drawing in the browser tab's icon", () => {
    const icon = readFileSync(join(ROOT, "web/app/icon.svg"), "utf8");
    for (const d of [LOGO_TILE, LOGO_HANDLE, LOGO_ARROW]) expect(icon).toContain(`d="${d}"`);
    for (const stop of LOGO_STOPS) expect(icon).toContain(`stop-color="${stop}"`);
    const { x, y, width, height, rx } = LOGO_CASE;
    expect(icon).toContain(
      `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${rx}" fill="#fff"/>`,
    );
    expect(icon).toContain(`stroke="#fff" stroke-width="${LOGO_STROKES.handle}"`);
    expect(icon).toContain(`stroke="url(#tile)" stroke-width="${LOGO_STROKES.arrow}"`);
  });

  it("has an entrance that someone who asked for less motion sees as a fade", () => {
    const css = readFileSync(join(ROOT, "web/app/globals.css"), "utf8");
    expect(css).toMatch(/\.logo-arrow \{[^}]*animation: logo-arrow /);
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/\.logo-arrow,[^{]*\{\s*animation: fade-in /);
  });
});

describe("the wordmark", () => {
  it("writes the name once, beside a mark that screen readers skip", () => {
    const html = render(Wordmark, { subtitle: BRAND.tagline });
    expect(html.split(BRAND.name)).toHaveLength(2);
    expect(html).toContain(`aria-hidden="true"`);
    expect(html).not.toContain(`role="img"`);
    expect(html).toContain(BRAND.tagline);
  });
});
