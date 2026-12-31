import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// Rendered with react-dom/server, as tests/web-work-rights-fields.test.ts explains. Every element
// made is kept with its props, so that a test can press what a render drew.
type Made = { type: unknown; props: Record<string, unknown>; children: unknown[] };
const { createElement, renderToStaticMarkup, made } = await vi.hoisted(async () => {
  const { createRequire } = await import("node:module");
  const webRequire = createRequire(new URL("../web/package.json", import.meta.url));
  const react = webRequire("react");
  const made: Made[] = [];
  const create = react.createElement as (...args: unknown[]) => unknown;
  react.createElement = (type: unknown, props: Record<string, unknown>, ...children: unknown[]) => {
    made.push({ type, props: props ?? {}, children });
    return create(type, props, ...children);
  };
  (globalThis as { React?: unknown }).React = react;
  return { ...react, ...webRequire("react-dom/server"), made } as {
    createElement: (type: unknown, props?: unknown, ...children: unknown[]) => unknown;
    renderToStaticMarkup: (element: unknown) => string;
    made: Made[];
  };
});
const plain = vi.hoisted(
  () => (tag: string) => (props: { children?: unknown }) => createElement(tag, {}, props.children),
);
vi.mock("lucide-react", () =>
  Object.fromEntries(["Check", "ChevronDown", "Plus", "X"].map((name) => [name, () => null])),
);
vi.mock("@/lib/utils", () => ({ cn: (...parts: unknown[]) => parts.filter(Boolean).join(" ") }));
vi.mock("@/lib/work-rights-options", () => import("../web/lib/work-rights-options.ts"));
vi.mock("@/components/ui/button", () => ({ Button: plain("button") }));

import { WhereYouWorkFields } from "../web/components/where-you-work-fields.tsx";
import { answerRows } from "../web/lib/right-to-work.ts";
import { openWhere, type WhereDraft } from "../web/lib/work-save.ts";

afterAll(() => {
  delete (globalThis as { React?: unknown }).React;
});

let draft: WhereDraft;
beforeEach(() => {
  draft = openWhere({
    location: { country: "Germany", work_countries: ["DE"], sponsor_countries: [] },
    matching: { preferred_locations: ["berlin", "europe"] },
  });
});

/** Draws the questions as they are now, as the page does after each change. */
function draw() {
  made.length = 0;
  renderToStaticMarkup(
    createElement(WhereYouWorkFields, {
      value: draft,
      onChange: (update: (before: WhereDraft) => WhereDraft) => {
        draft = update(draft);
      },
      editing: true,
    }),
  );
}
type Box = { adds: { onAdd: (text: string) => void }; onChange: (text: string) => void };
type InputRef = { current: { focus: () => void } | null };
/** The list box under a label, with its props. */
function box(label: string): Box & { inputRef: InputRef } {
  draw();
  const id = made.find(
    ({ type, props, children }) => type === "label" && props.htmlFor && children.includes(label),
  )?.props.htmlFor;
  const found = made.find(({ props }) => props.id === id && "source" in props);
  if (!id || !found) throw new Error(`no box for ${label}`);
  return found.props as unknown as Box & { inputRef: InputRef };
}
/** Types a text, then adds it from the box as it is drawn by then. */
function add(label: string, text: string) {
  box(label).onChange(text);
  box(label).adds.onAdd(text);
}
const rows = () => answerRows(draft.answers, draft.places.value);
/** Presses the button of this name, as it is drawn by then. */
function press(name: string) {
  draw();
  const button = made.find(({ type, props }) => type === "button" && props["aria-label"] === name);
  if (!button) throw new Error(`no button ${name}`);
  (button.props.onClick as () => void)();
}

describe("adding from a box", () => {
  it("keeps the place and clears the box", () => {
    add("Where do you want to work?", "Paris");
    expect(draft.places).toEqual({ value: ["berlin", "europe", "Paris"], text: "" });
    expect(draft.changed).toBe(true);
  });

  it("ticks a country in a region and clears the box", () => {
    add("Europe", "France");
    expect(rows()).toContainEqual(expect.objectContaining({ kind: "region", ticked: ["FR"] }));
    expect(draft.regionText).toEqual({ europe: "" });
  });

  it("keeps the text of a place it can't add", () => {
    add("Europe", "Narnia");
    expect(draft.regionText).toEqual({ europe: "Narnia" });
    add("Where do you want to work?", "94107");
    expect(draft.places.text).toBe("94107");
  });

  it("and taking it back leaves the answers there were before", () => {
    // Canada was answered without a place; the box adds one, and × takes it back.
    const said = { yes: ["CA", "DE"], no: [] };
    draft = openWhere({
      location: { country: "", work_countries: said.yes, sponsor_countries: said.no },
      matching: { preferred_locations: ["berlin"] },
    });
    add("Where do you want to work?", "Toronto");
    press("Remove Toronto");
    expect(draft.answers).toEqual(said);
    // An answer they removed themselves isn't one to keep.
    press("Remove Canada");
    add("Where do you want to work?", "Toronto");
    draft = { ...draft, answers: { yes: ["CA", "DE"], no: [] } };
    press("Remove Toronto");
    expect(draft.answers).toEqual({ yes: ["DE"], no: [] });
  });

  it("gives a new country its row, and takes the answer along with its last place", () => {
    add("Where do you want to work?", "Tokyo");
    expect(rows()).toContainEqual(
      expect.objectContaining({ kind: "country", label: "Japan", answer: null }),
    );
    draft = { ...draft, answers: { yes: ["DE"], no: ["JP"] } };
    press("Remove Tokyo");
    expect(draft.places.value).toEqual(["berlin", "europe"]);
    expect(draft.answers).toEqual({ yes: ["DE"], no: [] });
    press("Remove Europe");
    press("Remove Berlin");
    expect(draft).toMatchObject({ places: { value: [] }, answers: { yes: [], no: [] } });
  });

  it("moves to the region's box when its shortcut goes", () => {
    const { inputRef } = box("Europe");
    const focus = vi.fn();
    inputRef.current = { focus };
    const shortcut = made.find(
      ({ type, children }) =>
        type === "button" && children.includes("All EU/EEA countries and Switzerland"),
    );
    (shortcut?.props.onClick as () => void)();
    expect(rows()).toContainEqual(
      expect.objectContaining({
        kind: "region",
        ticked: expect.arrayContaining(["FR", "IS", "CH"]),
      }),
    );
    expect(focus).toHaveBeenCalledOnce();
  });
});
