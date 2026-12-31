import { afterAll, describe, expect, it, vi } from "vitest";

import { line } from "./fixtures/tailor.js";

// There is no DOM library here, so the review's pieces are rendered with react-dom/server, and
// react is loaded the way the web app's files find it (web/, or the root in CI), as
// tests/new-for-you.test.ts does. Hoisted so the stand-ins below can use it.
const { createElement, renderToStaticMarkup } = await vi.hoisted(async () => {
  const { createRequire } = await import("node:module");
  const webRequire = createRequire(new URL("../web/package.json", import.meta.url));
  const react = webRequire("react");
  // spinner.tsx doesn't import React: Next compiles JSX with the automatic runtime, and vitest
  // with the classic one, which calls a global `React`.
  (globalThis as { React?: unknown }).React = react;
  return { ...react, ...webRequire("react-dom/server") } as {
    createElement: (type: unknown, props?: unknown, ...children: unknown[]) => unknown;
    renderToStaticMarkup: (element: unknown) => string;
  };
});

// The components import through the web app's "@/" alias, which vitest doesn't resolve. The
// view helpers are the real ones; the button is a plain element and the class helper a join,
// since their styling packages are only installed under web/. lucide-react is too.
vi.mock("@/lib/tailored-resume", () => import("../web/lib/tailored-resume.ts"));
vi.mock("@/lib/use-sheet-drag", () => import("../web/lib/use-sheet-drag.ts"));
vi.mock("@/lib/use-leaving", () => import("../web/lib/use-leaving.ts"));
vi.mock("@/lib/on-screen", () => import("../web/lib/on-screen.ts"));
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
// By path, so the stand-in spinner above (for TailoredLine) doesn't replace the real one.
import { Modal, wrapFocus } from "../web/components/ui/modal.tsx";
import { Spinner } from "../web/components/ui/spinner.tsx";
import { nextPhase } from "../web/lib/use-leaving.ts";

afterAll(() => {
  delete (globalThis as { React?: unknown }).React;
});

const PUT_BACK = `Put back: "Kubernetes" isn't in your CV`;

function renderLine(flags: string[]): string {
  return renderToStaticMarkup(
    createElement(TailoredLine, {
      original: "Cut payment failures by 30% by adding retries",
      line: line("Cut payment failures by 30%", "experience[0].highlights[0]", flags),
      disabled: false,
      onSave: async () => true,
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

describe("TailoredLine text", () => {
  it("lets the CV line and the tailored line set their own direction", () => {
    const markup = renderLine([]);
    expect(markup).toMatch(/<p dir="auto"[^>]*>Cut payment failures by 30% by adding retries<\/p>/);
    expect(markup).toMatch(/<p dir="auto"[^>]*>Cut payment failures by 30%<\/p>/);
  });
});

// P5-FW-I4: the shared dialog is named by its title and keeps Tab inside it.
describe("Modal", () => {
  it("names the dialog by its title", () => {
    const markup = renderToStaticMarkup(
      createElement(Modal, {
        open: true,
        onClose: () => {},
        title: "Acme — Backend Engineer",
        subtitle: "Tailored résumé",
        children: "body",
      }),
    );

    const labelledBy = /role="dialog" aria-modal="true" aria-labelledby="([^"]+)"/.exec(
      markup,
    )?.[1];
    expect(labelledBy).toBeTruthy();
    // dir="auto": a title in Arabic or Hebrew reads, and is cut short, from its own end.
    expect(markup).toMatch(
      new RegExp(`<div id="${labelledBy}" dir="auto" class="truncate [^"]*">`),
    );
    expect(markup).toMatch(new RegExp(`id="${labelledBy}"[^>]*>Acme — Backend Engineer</div>`));
  });

  it("can take the focus itself, and has a handle that says nothing to a screen reader", () => {
    const markup = renderToStaticMarkup(
      createElement(Modal, { open: true, onClose: () => {}, title: "Acme", children: "body" }),
    );
    expect(markup).toMatch(/<div tabindex="-1" class="window /);
    expect(markup).toMatch(/data-sheet-head="" [^>]*><span aria-hidden="true"/);
  });

  it("renders nothing while closed", () => {
    expect(
      renderToStaticMarkup(createElement(Modal, { open: false, onClose: () => {}, children: "x" })),
    ).toBe("");
  });

  describe("nextPhase", () => {
    it("starts an open dialog leaving when it is closed, so it can go the way it came", () => {
      expect(nextPhase("open", false)).toBe("leaving");
    });

    it("leaves a dialog that is leaving, or gone, as it is until it is opened", () => {
      // Only the leave timer ends the leaving: a re-render with the dialog still closed must not.
      expect(nextPhase("leaving", false)).toBe("leaving");
      expect(nextPhase("gone", false)).toBe("gone");
    });

    it("opens from any phase, so a dialog opened again while it leaves comes straight back", () => {
      expect(nextPhase("gone", true)).toBe("open");
      expect(nextPhase("leaving", true)).toBe("open");
      expect(nextPhase("open", true)).toBe("open");
    });
  });

  describe("wrapFocus", () => {
    const items = ["close", "edit", "approve"];

    it("wraps Tab from the last element to the first, and Shift+Tab from the first to the last", () => {
      expect(wrapFocus(items, "approve", true, false)).toBe("close");
      expect(wrapFocus(items, "close", true, true)).toBe("approve");
    });

    it("lets the browser move focus between the ends", () => {
      expect(wrapFocus(items, "close", true, false)).toBeNull();
      expect(wrapFocus(items, "edit", true, false)).toBeNull();
      expect(wrapFocus(items, "edit", true, true)).toBeNull();
      expect(wrapFocus(items, "approve", true, true)).toBeNull();
      // Focus on the dialog's body (not tabbable itself) moves on as usual.
      expect(wrapFocus(items, "body", true, false)).toBeNull();
      expect(wrapFocus(items, "body", true, true)).toBeNull();
    });

    it("brings focus that has left the dialog back in", () => {
      expect(wrapFocus(items, "row button", false, false)).toBe("close");
      expect(wrapFocus(items, "row button", false, true)).toBe("approve");
      expect(wrapFocus(items, null, false, false)).toBe("close");
    });

    it("does nothing in a dialog with nothing to focus", () => {
      expect(wrapFocus([], null, false, false)).toBeNull();
    });
  });
});

// P5-FW-M5: a spinner inside a button, or beside text saying the same, is hidden from screen
// readers, so the button keeps its name and there's one status message.
describe("Spinner", () => {
  it("is a status message on its own", () => {
    const markup = renderToStaticMarkup(createElement(Spinner, { className: "h-4 w-4" }));
    expect(markup).toMatch(
      /^<span role="status" aria-label="Loading" class="[^"]*h-4 w-4"><\/span>$/,
    );
  });

  it("is hidden, with no role or name, when decorative", () => {
    const markup = renderToStaticMarkup(
      createElement(Spinner, { className: "h-4 w-4", decorative: true }),
    );
    expect(markup).toMatch(/^<span aria-hidden="true" class="[^"]*h-4 w-4"><\/span>$/);
    expect(markup).not.toContain("role=");
    expect(markup).not.toContain("Loading");
  });
});
