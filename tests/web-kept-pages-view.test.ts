/** The pages that stay in the browser: which of them the server draws. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { createElement, renderToStaticMarkup, at } = await vi.hoisted(async () => {
  const { createRequire } = await import("node:module");
  const webRequire = createRequire(new URL("../web/package.json", import.meta.url));
  const react = webRequire("react");
  // Next compiles JSX with the automatic runtime, and vitest with the classic one, which calls a
  // global `React`.
  (globalThis as { React?: unknown }).React = react;
  return { ...react, ...webRequire("react-dom/server"), at: { path: "/" } } as {
    createElement: (type: unknown, props?: unknown, ...children: unknown[]) => unknown;
    renderToStaticMarkup: (element: unknown) => string;
    at: { path: string };
  };
});
const navigation = await vi.hoisted(async () =>
  (await import("./helpers/web-module.ts")).webModule("next/navigation", "next/navigation.js"),
);
vi.mock(navigation, () => ({ usePathname: () => at.path, useRouter: () => ({ refresh() {} }) }));
vi.mock("@/lib/kept-pages", () => import("../web/lib/kept-pages.ts"));
vi.mock("@/lib/on-screen", () => import("../web/lib/on-screen.ts"));

import { KeptPages, PageOutlet, Place, useShownPath } from "../web/components/kept-pages.tsx";
import { useOnScreen } from "../web/lib/on-screen.ts";

const Says = ({ name }: { name: string }) =>
  createElement("p", null, `${name} ${useOnScreen() ? "on screen" : "out of sight"}`);
const Shown = () => createElement("i", null, `shown ${useShownPath()}`);

const draw = (pages: Record<string, unknown>) =>
  renderToStaticMarkup(
    createElement(
      KeptPages,
      { pages },
      createElement(Shown),
      createElement(PageOutlet, null, createElement("b", null, "the router's page")),
    ),
  );

const PAGES = {
  "/": createElement(Says, { name: "pipeline" }),
  "/profile": createElement(Says, { name: "profile" }),
};

describe("the kept pages", () => {
  beforeEach(() => {
    at.path = "/";
  });

  it("draws the page of the address, and leaves the other for the browser", () => {
    const html = draw(PAGES);
    expect(html).toContain("pipeline on screen");
    expect(html).not.toContain("profile");
    expect(html).toContain("shown /");
  });

  it("draws the other one at its address", () => {
    at.path = "/profile";
    const html = draw(PAGES);
    expect(html).toContain("profile on screen");
    expect(html).not.toContain("pipeline");
  });

  it("keeps the router's own page in the page, in sight", () => {
    expect(draw(PAGES)).toMatch(/<div class="contents"><b>the router&#x27;s page<\/b><\/div>/);
  });

  it("draws only the router's page at an address that has no kept page", () => {
    at.path = "/onboarding";
    const html = draw({ "/profile": PAGES["/profile"] });
    expect(html).toContain("the router&#x27;s page");
    expect(html).not.toContain("profile on screen");
    expect(html).not.toContain("out of sight");
  });
});

describe("a kept page's place", () => {
  const place = (away: boolean) =>
    renderToStaticMarkup(createElement(Place, { away }, createElement(Says, { name: "pipeline" })));

  // Safari builds a page's boxes anew when its place changes its kind (`contents`, `hidden`), a
  // tenth of a second and more for a full list of jobs. So the place is a plain box, always.
  it("is a plain box for the page on screen", () => {
    expect(place(false)).toBe("<div><p>pipeline on screen</p></div>");
  });

  it("keeps a page that is away laid out, cut down to no height, and out of the page's own", () => {
    const html = place(true);
    expect(html).toContain("pipeline out of sight");
    expect(html).not.toMatch(/\shidden(=|\s|>)/);
    const classes = /class="([^"]*)"/.exec(html)?.[1].split(" ") ?? [];
    expect(classes).toEqual(
      expect.arrayContaining([
        "absolute",
        "inset-x-0",
        "h-0",
        "overflow-hidden",
        "[contain:strict]",
      ]),
    );
    // Either would cost what the plain box saves: both restyle every part of the page.
    expect(classes).not.toContain("contents");
    expect(classes).not.toContain("invisible");
  });

  it("lets no one reach or hear a page that is away", () => {
    expect(place(true)).toMatch(/^<div[^>]*\sinert=""/);
    expect(place(false)).not.toContain("inert");
  });
});

describe("outside the kept pages", () => {
  it("a part is on screen, and the address is the router's", () => {
    at.path = "/profile";
    const html = renderToStaticMarkup(
      createElement("div", null, createElement(Says, { name: "alone" }), createElement(Shown)),
    );
    expect(html).toContain("alone on screen");
    expect(html).toContain("shown /profile");
  });
});
