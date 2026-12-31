/** The line that says how far a run is, and the way to stop it. */
import { describe, expect, it, vi } from "vitest";

const { createElement, renderToStaticMarkup } = await vi.hoisted(async () => {
  const { createRequire } = await import("node:module");
  const webRequire = createRequire(new URL("../web/package.json", import.meta.url));
  const react = webRequire("react");
  // Next compiles JSX with the automatic runtime, and vitest with the classic one, which calls a
  // global `React`.
  (globalThis as { React?: unknown }).React = react;
  return { ...react, ...webRequire("react-dom/server") } as {
    createElement: (type: unknown, props?: unknown, ...children: unknown[]) => unknown;
    renderToStaticMarkup: (element: unknown) => string;
  };
});
vi.mock("@/lib/utils", () => ({ cn: (...parts: unknown[]) => parts.filter(Boolean).join(" ") }));

import { RunProgress } from "../web/components/run-progress.tsx";

const view = (props: object) =>
  renderToStaticMarkup(
    createElement(RunProgress, { percent: 40, progressLabel: "8 of 20", ...props }),
  );

describe("RunProgress", () => {
  it("has a button that stops the run", () => {
    expect(view({ onStop: () => {} })).toMatch(/<button type="button"[^>]*>Stop<\/button>/);
  });

  it("has none while the run can't be stopped: before it is queued, and once it is stopping", () => {
    const html = view({ onStop: null });
    expect(html).toContain("8 of 20");
    expect(html).not.toContain("<button");
  });

  it("is nothing when nothing runs", () => {
    expect(view({ progressLabel: null, onStop: () => {} })).toBe("");
  });
});
