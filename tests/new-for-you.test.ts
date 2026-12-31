import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AlertItemView } from "../web/lib/types.ts";

// There is no DOM library here, so the strip is rendered with react-dom/server, and
// react is loaded the way the web app's files find it (web/, or the root in CI), as
// tests/alerts-switch.test.ts does. Hoisted so the stand-ins below can use it.
const { createElement, renderToStaticMarkup } = await vi.hoisted(async () => {
  const { createRequire } = await import("node:module");
  const webRequire = createRequire(new URL("../web/package.json", import.meta.url));
  return { ...webRequire("react"), ...webRequire("react-dom/server") } as {
    createElement: (type: unknown, props?: unknown, ...children: unknown[]) => unknown;
    renderToStaticMarkup: (element: unknown) => string;
  };
});

const alerts = vi.hoisted(() => ({
  current: {
    count: 0,
    items: [] as AlertItemView[],
    marking: false,
    refresh: async () => {},
    markAllSeen: async () => {},
  },
}));

// The component imports through the web app's "@/" alias, which vitest doesn't
// resolve. The alerts state comes from a stand-in provider; the UI pieces are plain
// elements, since their styling packages are only installed under web/. The view
// helpers are the real ones. lucide-react is only installed under web/: where it is
// installed the real icon renders, and in CI the stand-in does. No check reads it.
vi.mock("@/components/alerts-provider", () => ({ useAlerts: () => alerts.current }));
vi.mock("@/lib/alerts-view", () => import("../web/lib/alerts-view.ts"));
vi.mock("@/lib/use-leaving", () => import("../web/lib/use-leaving.ts"));
vi.mock("@/components/ui/button", () => ({
  Button: ({ variant: _variant, size: _size, ...props }: Record<string, unknown>) =>
    createElement("button", props),
}));
vi.mock("@/components/ui/card", () => ({
  Card: (props: Record<string, unknown>) => createElement("div", props),
}));
vi.mock("@/components/ui/spinner", () => ({
  Spinner: () => createElement("span", { "data-spinner": "" }),
}));
vi.mock("@/components/status-badge", () => ({
  RecommendationBadge: ({ recommendation }: { recommendation: string }) => recommendation,
  ScoreBadge: ({ score }: { score: number | null }) => (score === null ? "—" : score.toFixed(1)),
}));
vi.mock("lucide-react", () => ({ ExternalLink: () => null }));
// Only the real provider (imported by path below, so the stand-in above doesn't
// replace it) uses toasts; the region test never shows one.
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ error: () => {} }) }));

import { AlertsProvider } from "../web/components/alerts-provider.tsx";
import { NewForYou } from "../web/components/new-for-you.tsx";

const NOW = new Date("2026-12-22T12:00:00Z");

const item = (o: Partial<AlertItemView>): AlertItemView => ({
  id: "a1",
  company: "Acme",
  role: "Staff Engineer",
  url: "https://jobs.example.com/a1",
  score: 4.3,
  recommendation: "APPLY_NOW",
  foundAt: new Date(NOW.getTime() - 5 * 3_600_000).toISOString(),
  ...o,
});

function show(state: Partial<typeof alerts.current>): string {
  alerts.current = { ...alerts.current, count: 0, items: [], marking: false, ...state };
  return renderToStaticMarkup(createElement(NewForYou));
}

interface ElementLike {
  type?: unknown;
  props?: Record<string, unknown> & { children?: unknown };
}

/** The props of the "Mark all as seen" button, with its real onClick handler. */
function markButtonProps(): Record<string, unknown> {
  let tree: unknown;
  // Hooks only run inside a render, so the component is called from inside one.
  const Probe = () => {
    tree = NewForYou();
    return null;
  };
  renderToStaticMarkup(createElement(Probe));

  const find = (node: unknown): Record<string, unknown> | undefined => {
    if (Array.isArray(node)) return node.map(find).find(Boolean);
    const el = node as ElementLike | null;
    if (!el || typeof el !== "object") return undefined;
    const children = el.props?.children;
    const text = Array.isArray(children) ? children : [children];
    if (text.includes("Mark all as seen")) return el.props;
    return find(children);
  };
  const found = find(tree);
  if (!found) throw new Error('no "Mark all as seen" button in the strip');
  return found;
}

describe("NewForYou", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders nothing when there are no new matches", () => {
    expect(show({ count: 0, items: [] })).toBe("");
  });

  it("is a region named by its heading, which sits one level below the page heading", () => {
    const html = show({ count: 1, items: [item({})] });
    const headingId = html.match(/<h2 id="([^"]+)"[^>]*>New for you<\/h2>/)?.[1];

    expect(headingId).toBeTruthy();
    expect(html).toMatch(
      new RegExp(`<div id="new-for-you" role="region" aria-labelledby="${headingId}"`),
    );
    expect(html).toContain("1 new match since your last visit");
  });

  it("counts every new match but says when it shows only the newest", () => {
    const html = show({ count: 14, items: [item({ id: "a1" }), item({ id: "a2" })] });

    expect(html).toContain("14 new matches since your last visit · showing the newest 2");
    expect(html.match(/<li /g)).toHaveLength(2);
  });

  it("shows each match's grade, company, role and age, with a named link to the posting", () => {
    const html = show({
      count: 2,
      items: [
        item({}),
        item({
          id: "b2",
          company: "Globex",
          role: "Platform Lead",
          url: "https://jobs.example.com/b2",
          score: null,
          recommendation: "APPLY_WITH_TWEAKS",
          foundAt: new Date(NOW.getTime() - 3 * 86_400_000).toISOString(),
        }),
      ],
    });

    expect(html).toContain("APPLY_NOW4.3");
    expect(html).toContain("APPLY_WITH_TWEAKS—");
    expect(html).toContain(">Acme<");
    expect(html).toContain(">Staff Engineer<");
    expect(html).toContain(">found 5 hours ago<");
    expect(html).toContain(">found 3 days ago<");
    expect(html).toContain(
      '<a href="https://jobs.example.com/a1" target="_blank" rel="noopener noreferrer" aria-label="Open the Staff Engineer posting at Acme"',
    );
    expect(html).toContain('aria-label="Open the Platform Lead posting at Globex"');
  });

  it("gives the role a line of its own on a phone, two at most", () => {
    const html = show({ count: 1, items: [item({})] });
    expect(html).toMatch(/<p class="[^"]*\bflex-col\b[^"]*\bsm:flex-row\b/);
    expect(html).toMatch(/class="line-clamp-2 [^"]*"[^>]*>Staff Engineer</);
  });

  it("lets the company and role read right to left when they are written so", () => {
    const html = show({ count: 1, items: [item({ company: "شركة", role: "مهندس برمجيات" })] });
    expect(html).toMatch(/<span [^>]*dir="auto"[^>]*>شركة<\/span>/);
    expect(html).toMatch(/<span [^>]*dir="auto"[^>]*>مهندس برمجيات<\/span>/);
  });

  it('has a real "Mark all as seen" button, aria-disabled with a spinner while it saves', () => {
    const idle = show({ count: 1, items: [item({})], marking: false });
    const saving = show({ count: 1, items: [item({})], marking: true });

    expect(idle).toMatch(/<button type="button"[^>]*>Mark all as seen<\/button>/);
    expect(idle).toContain('aria-disabled="false"');
    expect(idle).not.toContain("data-spinner");
    expect(saving).toMatch(
      /<button type="button"[^>]*aria-disabled="true"[^>]*><span data-spinner=""><\/span>Mark all as seen<\/button>/,
    );
    // Button's own `disabled:` styles don't apply to aria-disabled, so it carries its own.
    expect(saving).toContain("aria-disabled:pointer-events-none aria-disabled:opacity-50");
  });

  it("stays focusable while it saves: aria-disabled, never the disabled attribute", () => {
    // A focused button that becomes `disabled` loses keyboard focus, so after a failed
    // save a keyboard user would land on the page body.
    for (const marking of [false, true]) {
      expect(show({ count: 1, items: [item({})], marking })).not.toMatch(/\sdisabled[=\s>]/);
    }
    alerts.current = { ...alerts.current, count: 1, items: [item({})], marking: true };
    expect(markButtonProps().disabled).toBeUndefined();
  });

  it('clears the list through the provider when "Mark all as seen" is clicked', () => {
    const markAllSeen = vi.fn(async () => {});
    alerts.current = {
      ...alerts.current,
      count: 1,
      items: [item({})],
      marking: false,
      markAllSeen,
    };

    (markButtonProps().onClick as () => void)();

    expect(markAllSeen).toHaveBeenCalledTimes(1);
  });

  it("ignores a click while it saves, so a second click can't send a second save", () => {
    const markAllSeen = vi.fn(async () => {});
    alerts.current = {
      ...alerts.current,
      count: 1,
      items: [item({})],
      marking: true,
      markAllSeen,
    };

    (markButtonProps().onClick as () => void)();

    expect(markAllSeen).not.toHaveBeenCalled();
  });
});

describe("AlertsProvider", () => {
  it("renders an empty status region beside the page, ready to announce a cleared list", () => {
    // Effects don't run under react-dom/server, so this render never polls.
    const html = renderToStaticMarkup(
      createElement(AlertsProvider, null, createElement("p", null, "page")),
    );

    expect(html).toBe('<p>page</p><div role="status" class="sr-only"></div>');
  });
});
