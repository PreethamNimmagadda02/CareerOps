import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

// The component imports through the web app's "@/" alias, which vitest doesn't
// resolve, so both helpers are stand-ins: the spinner relies on the web app's JSX
// setup, and the class helper on packages that only the web app installs. Neither
// matters here, so the test needs nothing but react and react-dom.
vi.mock("@/components/ui/spinner", () => ({ Spinner: () => null }));
vi.mock("@/lib/utils", () => ({
  cn: (...parts: unknown[]) => parts.filter(Boolean).join(" "),
}));

import { BRAND } from "../src/lib/brand.js";
import { AlertsSwitch } from "../web/components/alerts-switch.tsx";

// There is no DOM library here and react is only installed under web/, so the
// component is rendered with react-dom/server and its element tree is read directly.
const webRequire = createRequire(new URL("../web/package.json", import.meta.url));
const { createElement } = webRequire("react");
const { renderToStaticMarkup } = webRequire("react-dom/server");

interface Props {
  enabled: boolean;
  saving: boolean;
  onChange: (next: boolean) => void;
}

interface ElementLike {
  type?: unknown;
  props?: Record<string, unknown> & { children?: unknown };
}

const markup = (props: Props): string => renderToStaticMarkup(createElement(AlertsSwitch, props));

/** The props React would put on the <button>, with the real onClick handler. */
function buttonProps(props: Props): Record<string, unknown> {
  let tree: unknown;
  // Hooks only run inside a render, so the component is called from inside one.
  const Probe = () => {
    tree = AlertsSwitch(props);
    return null;
  };
  renderToStaticMarkup(createElement(Probe));

  const find = (node: unknown): Record<string, unknown> | undefined => {
    if (Array.isArray(node)) return node.map(find).find(Boolean);
    const el = node as ElementLike | null;
    if (!el || typeof el !== "object") return undefined;
    return el.type === "button" ? el.props : find(el.props?.children);
  };
  const found = find(tree);
  if (!found) throw new Error("no <button> in the rendered switch");
  return found;
}

function click(props: Props): void {
  (buttonProps(props).onClick as () => void)();
}

describe("AlertsSwitch", () => {
  it("asks for the opposite value when it is clicked", () => {
    const onChange = vi.fn();

    click({ enabled: true, saving: false, onChange });
    click({ enabled: false, saving: false, onChange });

    expect(onChange.mock.calls).toEqual([[false], [true]]);
  });

  it("ignores a click while it saves, so a second click can't send a second save", () => {
    const onChange = vi.fn();

    click({ enabled: true, saving: true, onChange });

    expect(onChange).not.toHaveBeenCalled();
  });

  it("stays focusable while it saves: aria-disabled, never the disabled attribute", () => {
    const saving = { enabled: true, saving: true, onChange: vi.fn() };

    // A focused button that becomes `disabled` loses keyboard focus.
    expect(markup(saving)).toContain('aria-disabled="true"');
    expect(markup(saving)).not.toMatch(/\sdisabled[=\s>]/);
    expect(buttonProps(saving).disabled).toBeUndefined();
    expect(markup({ ...saving, saving: false })).toContain('aria-disabled="false"');
    expect(markup({ ...saving, saving: false })).not.toMatch(/\sdisabled[=\s>]/);
  });

  it("shows the saved value as a switch, with On or Off as text", () => {
    const on = markup({ enabled: true, saving: false, onChange: vi.fn() });
    const off = markup({ enabled: false, saving: false, onChange: vi.fn() });

    expect(on).toContain('role="switch"');
    expect(on).toContain('aria-checked="true"');
    expect(on).toContain(">On<");
    expect(off).toContain('aria-checked="false"');
    expect(off).toContain(">Off<");
  });

  it("is named by its title and described by its help text", () => {
    const html = markup({ enabled: true, saving: false, onChange: vi.fn() });
    const id = (attr: string) => html.match(new RegExp(`${attr}="([^"]+)"`))?.[1];

    const titleId = id("aria-labelledby");
    const helpId = id("aria-describedby");
    expect(titleId).toBeTruthy();
    expect(helpId).toBeTruthy();
    expect(html).toMatch(
      new RegExp(`id="${titleId}"[^>]*>Find and score new matches for me automatically<`),
    );
    expect(html).toMatch(
      new RegExp(
        `id="${helpId}"[^>]*>When new jobs are posted, ${BRAND.name} adds the ones that fit`,
      ),
    );
  });
});
