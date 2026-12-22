import { describe, expect, it, vi } from "vitest";

import { line } from "./fixtures/tailor.js";

// There is no DOM library here, so the review's pieces are rendered with react-dom/server, and
// react is loaded the way the web app's files find it (web/, or the root in CI), as
// tests/new-for-you.test.ts does. Hoisted so the stand-ins below can use it.
const { createElement, renderToStaticMarkup } = await vi.hoisted(async () => {
  const { createRequire } = await import("node:module");
  const webRequire = createRequire(new URL("../web/package.json", import.meta.url));
  return { ...webRequire("react"), ...webRequire("react-dom/server") } as {
    createElement: (type: unknown, props?: unknown, ...children: unknown[]) => unknown;
    renderToStaticMarkup: (element: unknown) => string;
  };
});

// The components import through the web app's "@/" alias, which vitest doesn't resolve. The
// view helpers are the real ones; the button is a plain element and the class helper a join,
// since their styling packages are only installed under web/. lucide-react is too.
vi.mock("@/lib/tailored-resume", () => import("../web/lib/tailored-resume.ts"));
vi.mock("@/lib/utils", () => ({
  cn: (...parts: unknown[]) => parts.filter(Boolean).join(" "),
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({ variant: _variant, size: _size, ...props }: Record<string, unknown>) =>
    createElement("button", props),
}));
vi.mock("@/components/ui/spinner", () => ({
  Spinner: () => createElement("span", { "data-spinner": "" }),
}));
vi.mock("lucide-react", () => ({
  Check: () => null,
  Pencil: () => null,
  Undo2: () => null,
  X: () => null,
}));

import { TailoredLine } from "../web/components/tailored-line.tsx";

const PUT_BACK = `Put back: "Kubernetes" isn't in your CV`;

function renderLine(flags: string[]): string {
  return renderToStaticMarkup(
    createElement(TailoredLine, {
      original: "Cut payment failures by 30% by adding retries",
      line: line("Cut payment failures by 30%", "experience[0].highlights[0]", flags),
      disabled: false,
      onSave: async () => {},
    }),
  );
}

const decode = (html: string) =>
  html.replaceAll("&quot;", '"').replaceAll("&#x27;", "'").replaceAll("&amp;", "&");

/** The classes of the badge reading `label`, or null when there's no such badge. */
function badgeClasses(markup: string, label: string): string[] | null {
  for (const [, cls, text] of markup.matchAll(/<span class="([^"]*)">([^<]*)<\/span>/g)) {
    if (decode(text) === label) return cls.split(" ");
  }
  return null;
}

describe("TailoredLine badges", () => {
  // P5-FW-I3: the theme's yellow and blue fail AA as 12 px text on their own tint in the light
  // theme, so the light theme uses darker shades; dark keeps the theme's.
  it("draws the put-back reason and the user's words in shades that read in both themes", () => {
    const putBack = badgeClasses(renderLine(["reverted:term:Kubernetes"]), PUT_BACK);
    expect(putBack).toEqual(
      expect.arrayContaining(["bg-ctp-yellow/15", "text-amber-800", "dark:text-ctp-yellow"]),
    );
    expect(putBack).not.toContain("text-ctp-yellow");

    const yours = badgeClasses(renderLine(["yours"]), "Your words");
    expect(yours).toEqual(
      expect.arrayContaining(["bg-ctp-blue/15", "text-blue-700", "dark:text-ctp-blue"]),
    );
    expect(yours).not.toContain("text-ctp-blue");
  });

  it("lets a long word in a badge wrap instead of running out of the review", () => {
    for (const [flag, label] of [
      ["reverted:term:Kubernetes", PUT_BACK],
      ["yours", "Your words"],
      ["rewritten", "Reworded"],
    ]) {
      expect(badgeClasses(renderLine([flag]), label)).toContain("break-all");
    }
  });
});
