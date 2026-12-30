import { afterAll, describe, expect, it, vi } from "vitest";

// There is no DOM library here, so the panel is rendered with react-dom/server, and react is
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

// The components import through the web app's "@/" alias, which vitest doesn't resolve. What the panel
// is made of is a plain element here, and the icons nothing.
vi.mock("@/lib/utils", () => ({
  cn: (...parts: unknown[]) => parts.filter(Boolean).join(" "),
}));
vi.mock("@/components/status-badge", () => ({
  RecommendationBadge: ({ recommendation }: { recommendation: string }) =>
    createElement("b", {}, recommendation),
}));
vi.mock("@/components/gap-quest", () => ({
  GapQuest: ({ gaps }: { gaps: string[] }) => createElement("i", {}, gaps.join()),
}));
vi.mock("@/components/trust-label", () => ({ TrustLabel: () => null }));
vi.mock("@/components/ui/skeleton", () => ({
  Skeleton: () => createElement("span", { "data-waiting": true }),
}));
vi.mock("lucide-react", () => {
  const Icon = () => null;
  return {
    Banknote: Icon,
    Globe2: Icon,
    Landmark: Icon,
    Quote: Icon,
    ShieldAlert: Icon,
    ShieldCheck: Icon,
    ShieldX: Icon,
    Tag: Icon,
  };
});

import { ApplicationInsights } from "../web/components/application-detail.tsx";
import type { Application, ApplicationDetails } from "../web/lib/types.ts";

afterAll(() => {
  delete (globalThis as { React?: unknown }).React;
});

const SCORED = { num: "1", score: 4.2, recommendation: "APPLY_NOW", eligibility: null };
const DETAILS: ApplicationDetails = {
  archetype: "Platform engineer",
  tldr: "Builds the payments platform.",
  remote: null,
  comp: null,
  recommendationNote: "Strong fit",
  dimensions: [{ key: "skills", label: "Skills", weight: 0.4, score: 4, reason: "Go" }],
  gaps: ["No Kotlin"],
};
const EMPTY: ApplicationDetails = {
  archetype: null,
  tldr: null,
  remote: null,
  comp: null,
  recommendationNote: null,
  dimensions: [],
  gaps: [],
};

const panel = (app: object, details: ApplicationDetails | "loading" | "failed") =>
  renderToStaticMarkup(
    createElement(ApplicationInsights, { app: app as Application, details, onRetry: () => {} }),
  );

describe("ApplicationInsights", () => {
  it("shows the details once they are read", () => {
    const html = panel(SCORED, DETAILS);
    for (const text of [
      "Builds the payments platform.",
      "Strong fit",
      "No Kotlin",
      "Why this score",
    ])
      expect(html).toContain(text);
    expect(html).not.toContain("data-waiting");
  });

  it("shows the verdict at once, with the rest on its way", () => {
    const html = panel(SCORED, "loading");
    expect(html).toContain("APPLY_NOW");
    expect(html).toContain("data-waiting");
    expect(html).not.toContain("No breakdown saved");
  });

  it("offers another try when the details couldn't be read", () => {
    const html = panel(SCORED, "failed");
    expect(html).toContain("Couldn&#x27;t load the breakdown.");
    expect(html).toContain("Try again</button>");
    expect(html).not.toContain("data-waiting");
  });

  it("says why there is nothing for a job that isn't scored or has no breakdown", () => {
    const unscored = { ...SCORED, score: null, recommendation: null };
    expect(panel(unscored, EMPTY)).toContain("Not scored yet");
    expect(panel({ ...unscored, jdError: "blocked" }, EMPTY)).toContain("couldn&#x27;t read");
    expect(panel({ ...SCORED, recommendation: null }, EMPTY)).toContain("No breakdown saved");
  });
});
