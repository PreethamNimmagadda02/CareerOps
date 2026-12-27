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
import { Logo, LOGO_POINTS, LOGO_STOPS, LOGO_TILE, Wordmark } from "../web/components/brand.tsx";

afterAll(() => {
  delete (globalThis as { React?: unknown }).React;
});

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const render = (type: unknown, props: object = {}) =>
  renderToStaticMarkup(createElement(type, props));

describe("the product's name", () => {
  it("is one word people can say, with a file-name form and a line that starts with it", () => {
    expect(BRAND.name).toMatch(/^[A-Z][a-z]+$/);
    expect(BRAND.slug).toBe(BRAND.name.toLowerCase());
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
    const spelled = ["web/app", "web/components", "web/lib", "src"]
      .flatMap((dir) => files(join(ROOT, dir)))
      .filter((path) => !path.endsWith(join("src", "lib", "brand.ts")))
      .filter((path) => readFileSync(path, "utf8").includes(BRAND.name))
      .map((path) => path.slice(ROOT.length));
    expect(spelled).toEqual([]);
  });
});

describe("the logo", () => {
  it("is three points on one rising line, each larger and further on than the last", () => {
    expect(LOGO_POINTS).toHaveLength(3);
    const [a, b, c] = LOGO_POINTS;
    // One line, at 45°: each step moves as far up as it moves right.
    for (const [from, to] of [
      [a, b],
      [b, c],
    ] as const) {
      expect(to.cx - from.cx).toBeGreaterThan(0);
      expect(from.cy - to.cy).toBeCloseTo(to.cx - from.cx, 1);
    }
    expect(b.r).toBeGreaterThan(a.r);
    expect(c.r).toBeGreaterThan(b.r);
    // The points never touch, and the space between them grows with them.
    const gap = (from: (typeof LOGO_POINTS)[number], to: (typeof LOGO_POINTS)[number]) =>
      Math.hypot(to.cx - from.cx, to.cy - from.cy) - from.r - to.r;
    expect(gap(a, b)).toBeGreaterThan(2);
    expect(gap(b, c)).toBeGreaterThan(gap(a, b));
  });

  it("sits inside its tile with the same margin left and right, and top and bottom", () => {
    const left = Math.min(...LOGO_POINTS.map((p) => p.cx - p.r));
    const right = 32 - Math.max(...LOGO_POINTS.map((p) => p.cx + p.r));
    const top = Math.min(...LOGO_POINTS.map((p) => p.cy - p.r));
    const bottom = 32 - Math.max(...LOGO_POINTS.map((p) => p.cy + p.r));
    expect(left).toBeGreaterThan(4);
    expect(right).toBeCloseTo(left, 1);
    expect(bottom).toBeCloseTo(top, 1);
  });

  it("draws the tile and the three points, and is an image named for the product", () => {
    const html = render(Logo);
    expect(html).toContain(`role="img"`);
    expect(html).toContain(`aria-label="${BRAND.name}"`);
    expect(html).toContain(`d="${LOGO_TILE}"`);
    for (const p of LOGO_POINTS) {
      expect(html).toContain(`<circle cx="${p.cx}" cy="${p.cy}" r="${p.r}" fill="#fff"`);
    }
    expect(html).not.toContain("logo-point");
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

  it("brings its points in one after another only when asked to", () => {
    const html = render(Logo, { animated: true });
    const delays = [...html.matchAll(/class="logo-point" style="--i:(\d)"/g)].map((m) => m[1]);
    expect(delays).toEqual(["0", "1", "2"]);
  });

  it("is the same drawing in the browser tab's icon", () => {
    const icon = readFileSync(join(ROOT, "web/app/icon.svg"), "utf8");
    expect(icon).toContain(`d="${LOGO_TILE}"`);
    for (const stop of LOGO_STOPS) expect(icon).toContain(`stop-color="${stop}"`);
    for (const p of LOGO_POINTS) {
      expect(icon).toContain(`<circle cx="${p.cx}" cy="${p.cy}" r="${p.r}" fill="#fff"/>`);
    }
    expect(icon.match(/<circle /g)).toHaveLength(LOGO_POINTS.length);
  });

  it("has an entrance that someone who asked for less motion sees as a fade", () => {
    const css = readFileSync(join(ROOT, "web/app/globals.css"), "utf8");
    expect(css).toMatch(/\.logo-point \{[^}]*animation: logo-point /);
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/\.logo-point,[^{]*\{\s*animation: fade-in /);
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
