import { afterAll, describe, expect, it, vi } from "vitest";

// There is no DOM library here, so the components are rendered with react-dom/server, and react is
// loaded the way the web app's files find it (web/, or the root in CI), as
// tests/web-salary.test.ts does. Hoisted so the stand-ins below can use it.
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

// Stand-ins for what is only installed under web/, and for what uses it.
const plain = vi.hoisted(
  () => (tag: string) => (props: { children?: unknown }) => createElement(tag, {}, props.children),
);
vi.mock("next/link", () => ({ default: plain("a") }));
vi.mock("next-auth/react", () => ({ signOut: () => {} }));
vi.mock("@/lib/use-leaving", () => import("../web/lib/use-leaving.ts"));
vi.mock("@/lib/utils", () => ({ cn: (...parts: unknown[]) => parts.filter(Boolean).join(" ") }));
vi.mock("@/lib/your-data", () => import("../web/lib/your-data.ts"));
vi.mock("@/components/ui/button", () => ({ Button: plain("button") }));
vi.mock("@/components/ui/spinner", () => ({ Spinner: () => null }));

import { ProfileNav, showTab } from "../web/components/profile-nav.tsx";
import { YourData } from "../web/components/your-data.tsx";

afterAll(() => {
  delete (globalThis as { React?: unknown }).React;
});

describe("ProfileNav", () => {
  const tabs = ["Basics", "Career", "Your data"].map((label) => ({ id: label, label, icon: null }));
  const html = renderToStaticMarkup(
    createElement(ProfileNav, { tabs, active: "Your data", onSelect: () => {} }),
  );

  it("marks the open tab", () => {
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
    expect(html).toMatch(/<button[^>]*aria-current="true"[^>]*>(?:<span[^>]*>)?Your data</);
  });

  it("wraps on a wide screen, so every tab shows, and scrolls sideways on a narrow one", () => {
    const bar = /<nav[^>]*class="([^"]+)"/.exec(html)?.[1]?.split(" ");
    expect(bar).toEqual(expect.arrayContaining(["flex", "overflow-x-auto", "sm:flex-wrap"]));
    // The bar is what `offsetLeft` counts from, which only holds while it is positioned.
    expect(bar).toContain("sticky");
  });
});

describe("showTab", () => {
  /** Where the bar scrolls to for a tab, kept in range as a browser does. */
  const scrolled = (tab: { offsetLeft: number; offsetWidth: number }, clientWidth: number) => {
    const bar = {
      clientWidth,
      scrollWidth: 914,
      left: 0,
      scrollTo({ left }: { left: number }) {
        this.left = Math.max(0, Math.min(left, this.scrollWidth - this.clientWidth));
      },
    };
    showTab(bar as unknown as HTMLElement, tab as unknown as HTMLElement, "auto");
    return bar.left;
  };

  it("puts the tab in the middle of the bar", () => {
    expect(scrolled({ offsetLeft: 400, offsetWidth: 100 }, 390)).toBe(255);
  });

  it.each([390, 702])("shows the first and the last tab whole in a bar %i px wide", (width) => {
    expect(scrolled({ offsetLeft: 16, offsetWidth: 80 }, width)).toBe(0);
    const last = { offsetLeft: 800, offsetWidth: 98 };
    const left = scrolled(last, width);
    expect(last.offsetLeft).toBeGreaterThanOrEqual(left);
    expect(last.offsetLeft + last.offsetWidth).toBeLessThanOrEqual(left + width);
  });
});

describe("YourData", () => {
  it("starts with its heading: the hidden status line would add a gap above it", () => {
    const html = renderToStaticMarkup(createElement(YourData));
    expect(html).toMatch(/^<div[^>]*space-y-5[^>]*><div[^>]*><h2[^>]*>Your data<\/h2>/);
    expect(html).toContain('role="status"');
  });
});
