import { afterAll, describe, expect, it, vi } from "vitest";

// There is no DOM library here, so the row labels are rendered with react-dom/server, and react is
// loaded the way the web app's files find it (web/, or the root in CI), as
// tests/tailored-review-ui.test.ts does. Hoisted so the stand-ins below can use it.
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

// The components import through the web app's "@/" alias, which vitest doesn't resolve. The view
// helpers are the real ones; the button is a plain element and the class helper a join, since
// their packages are only installed under web/. lucide-react is too: where web/ has it installed
// the real icons render, so nothing here depends on how an icon looks.
vi.mock("@/lib/trust-view", () => import("../web/lib/trust-view.ts"));
vi.mock("@/lib/tracker-rules", () => import("../web/lib/tracker-rules.ts"));
vi.mock("@/lib/utils", () => ({
  cn: (...parts: unknown[]) => parts.filter(Boolean).join(" "),
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({ variant: _variant, size: _size, ...props }: Record<string, unknown>) =>
    createElement("button", props),
}));
vi.mock("lucide-react", () => ({
  Clock: () => null,
  BellRing: () => null,
  TriangleAlert: () => null,
}));

import { RowSignal } from "../web/components/tracker-signals.tsx";
import { TrustLabel } from "../web/components/trust-label.tsx";
import type { Application } from "../web/lib/types.ts";

afterAll(() => {
  delete (globalThis as { React?: unknown }).React;
});

/** An application with only the fields these labels read; the rest don't matter here. */
const app = (fields: Partial<Application>): Application => fields as Application;

describe("TrustLabel", () => {
  it("shows nothing, not a bare clock, when the label has no text", () => {
    const html = renderToStaticMarkup(
      createElement(TrustLabel, {
        app: app({
          trustLevel: "high",
          trustReasons: [],
          postingPostedAt: null,
          postingFirstSeenAt: null,
        }),
        variant: "row",
      }),
    );
    expect(html).toBe("");
  });

  it("shows a label that has text", () => {
    const html = renderToStaticMarkup(
      createElement(TrustLabel, {
        app: app({
          trustLevel: "low",
          trustReasons: ["Listed for 90+ days"],
          postingPostedAt: null,
          postingFirstSeenAt: null,
        }),
        variant: "row",
      }),
    );
    expect(html).toContain('title="Listed for 90+ days"');
    expect(html).toContain(">Listed for 90+ days</span>");
  });
});

describe("RowSignal", () => {
  it("leaves out the applied line when its date can't be read", () => {
    const html = renderToStaticMarkup(
      createElement(RowSignal, {
        app: app({ status: "Applied", normStatus: "applied", appliedAt: "not a date" }),
      }),
    );
    expect(html).not.toContain("Applied");
  });

  it("says when the candidate applied", () => {
    // Yesterday, so no follow-up is due yet and the applied line is the one shown.
    const appliedAt = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const html = renderToStaticMarkup(
      createElement(RowSignal, {
        app: app({ status: "Applied", normStatus: "applied", appliedAt }),
      }),
    );
    expect(html).toMatch(/>Applied \d{1,2} [A-Z][a-z]{2} \d{4}</);
  });
});
