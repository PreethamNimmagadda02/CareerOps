import { afterAll, describe, expect, it, vi } from "vitest";

// There is no DOM library here, so the box is rendered with react-dom/server, and react is loaded
// the way the web app's files find it (web/, or the root in CI), as tests/web-salary.test.ts does.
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

// Both come from packages that are only installed under web/.
vi.mock("@/lib/utils", () => ({ cn: (...parts: unknown[]) => parts.filter(Boolean).join(" ") }));
vi.mock("lucide-react", () => ({ Check: () => null, ChevronDown: () => null, Plus: () => null }));

import { Combobox } from "../web/components/ui/combobox.tsx";

afterAll(() => {
  delete (globalThis as { React?: unknown }).React;
});

const render = (props: object) =>
  renderToStaticMarkup(
    createElement(Combobox, {
      value: "",
      onChange: () => {},
      source: () => [{ value: "India" }, { value: "Indonesia" }],
      ...props,
    }),
  );

describe("the dropdown box, before it is used", () => {
  it("is a combobox that says its list is closed, and shows none", () => {
    const html = render({ id: "country", placeholder: "e.g. Canada" });
    const input = /<input[^>]*>/.exec(html)?.[0] ?? "";
    expect(input).toContain('id="country"');
    expect(input).toContain('role="combobox"');
    expect(input).toContain('aria-autocomplete="list"');
    expect(input).toContain('aria-expanded="false"');
    expect(input).not.toContain("aria-controls");
    expect(input).not.toContain("aria-activedescendant");
    // The browser's own suggestions would cover ours.
    expect(input).toContain('autoComplete="off"');
    expect(html).not.toContain('role="listbox"');
    expect(html).not.toContain('role="option"');
  });

  it("keeps the form's look and what describes the box, and leaves room for its arrow", () => {
    const html = render({
      value: "Indi",
      className: "field h-10",
      boxClassName: "min-w-[10rem]",
      "aria-describedby": "help",
      "aria-invalid": true,
    });
    const input = /<input[^>]*>/.exec(html)?.[0] ?? "";
    expect(input).toContain('value="Indi"');
    expect(input).toContain('aria-describedby="help"');
    expect(input).toContain('aria-invalid="true"');
    expect(/class="([^"]+)"/.exec(input)?.[1]?.split(" ")).toEqual(
      expect.arrayContaining(["field", "h-10", "pr-9"]),
    );
    expect(/^<div class="([^"]+)"/.exec(html)?.[1]?.split(" ")).toEqual(
      expect.arrayContaining(["relative", "min-w-[10rem]"]),
    );
  });

  it("has a place that tells a screen reader how many options there are, empty until then", () => {
    expect(render({})).toMatch(/<span aria-live="polite" class="sr-only"><\/span>/);
  });
});
