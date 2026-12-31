import { afterAll, describe, expect, it, vi } from "vitest";

// Rendered with react-dom/server, as tests/web-work-rights-fields.test.ts explains.
const { createElement, renderToStaticMarkup } = await vi.hoisted(async () => {
  const { createRequire } = await import("node:module");
  const webRequire = createRequire(new URL("../web/package.json", import.meta.url));
  const react = webRequire("react");
  (globalThis as { React?: unknown }).React = react;
  return { ...react, ...webRequire("react-dom/server") } as {
    createElement: (type: unknown, props?: unknown, ...children: unknown[]) => unknown;
    renderToStaticMarkup: (element: unknown) => string;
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
import { openWhere, type StoredWork, type WhereDraft } from "../web/lib/work-save.ts";

afterAll(() => {
  delete (globalThis as { React?: unknown }).React;
});

const STORED = {
  compensation: { location_flexibility: "Can travel" },
  location: { country: "India", work_countries: ["IN", "IE"], sponsor_countries: ["DE"] },
  matching: { preferred_locations: ["bengaluru", "berlin", "paris", "europe"] },
} satisfies StoredWork;

const fields = (edits: Partial<WhereDraft> = {}, props: object = {}): string =>
  renderToStaticMarkup(
    createElement(WhereYouWorkFields, {
      value: { ...openWhere(STORED), ...edits },
      onChange: () => {},
      editing: true,
      ...props,
    }),
  )
    .replace(/<svg.*?<\/svg>/gs, "")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'");
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
/** The row of a country, by its name. */
const row = (html: string, country: string): string => {
  const found = html.split('<li class="px-3').find((part) => part.includes(`>${country}</p>`));
  if (found === undefined) throw new Error(`no row for ${country}`);
  return found;
};
const radios = (html: string) =>
  (html.match(/<input[^>]*type="radio"[^>]*>/g) ?? []).map((box) => box.includes('checked=""'));

describe("the questions about where they'll work", () => {
  it("are three, in this order, and none asks where they live", () => {
    const said = text(fields());
    const questions = [
      "How do you want to work?",
      "Where do you want to work?",
      "Anything else? (optional)",
    ];
    const places = questions.map((question) => said.indexOf(question));
    expect(places.every((at) => at >= 0)).toBe(true);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(said).not.toMatch(/Where do you live|Another country/);
  });

  it("ask yes or no for each country, with nothing chosen for one not answered", () => {
    const html = fields();
    expect(radios(row(html, "India"))).toEqual([true, false]);
    expect(radios(row(html, "Germany"))).toEqual([false, true]);
    expect(radios(row(html, "France"))).toEqual([false, false]);
    expect(text(row(html, "Germany"))).toMatch(
      /Germany .*Berlin .*Without a visa sponsor\? .*Yes .*No/,
    );
    expect(row(html, "Germany")).toContain(
      'aria-label="Germany: can you work there without a visa sponsor?"',
    );
    // Both boxes of a row are one choice, and no two rows share it.
    const names = [...html.matchAll(/type="radio"[^>]*name="([^"]+)"/g)].map(([, name]) => name);
    expect(names).toHaveLength(6);
    expect(new Set(names).size).toBe(3);
  });

  it("line up between a country with a remove button and one without", () => {
    const keptPlace = '<span aria-hidden="true" class="w-8 shrink-0"></span>';
    const location = { country: "India", work_countries: ["IN", "US"] };
    const mixed = fields(openWhere({ ...STORED, location }));
    expect(row(mixed, "United States")).toContain('aria-label="Remove United States"');
    expect(row(mixed, "United States")).not.toContain(keptPlace);
    expect(row(mixed, "India")).toContain(keptPlace);

    expect(fields()).not.toContain(keptPlace);
  });

  it("list a region's ticked countries and its shortcut, and say what the rest count as", () => {
    const html = fields();
    expect(html).toMatch(/<label[^>]*>Europe<\/label>/);
    expect(html).toContain('aria-label="Remove Ireland"');
    expect(html).toMatch(/<button[^>]*>All EU\/EEA countries and Switzerland<\/button>/);
    expect(text(html)).toContain("Countries you don't tick count as No.");
    // With nothing answered they count as nothing yet.
    const blank = text(fields({ answers: { yes: [], no: [] } }));
    expect(blank).not.toContain("Countries you don't tick");
    expect(blank).toContain("Once you answer for a country, the ones you don't tick count as No.");
  });

  it("let go of each place, and of an answer nothing picked asks for", () => {
    const html = fields({ answers: { yes: ["IN"], no: ["US"] } });
    for (const name of ["Bengaluru", "Berlin", "Paris", "Europe", "United States"]) {
      expect(html).toContain(`aria-label="Remove ${name}"`);
    }
    expect(html).not.toContain('aria-label="Remove India"');
    expect(text(row(html, "United States"))).toContain("No place picked here");
    const country = fields({ places: { value: ["germany"], text: "" } });
    expect(text(row(country, "Germany"))).toContain("Anywhere");
    expect(country).toContain('aria-label="Remove Germany"');
  });

  it("say what an answer does", () => {
    expect(text(fields())).toContain(
      "No hides only jobs that say they won't sponsor a visa or need you to have the right to work there already. No answer hides nothing.",
    );
  });

  it("ask for places with only remote ticked too, and show them as people write them", () => {
    const html = fields({ setups: ["remote"] });
    expect(text(html)).toContain("Where do you want to work?");
    expect(html).toContain('aria-label="Remove Berlin"');
  });

  it("give the note an example", () => {
    const html = fields();
    expect(html).toContain(`placeholder="e.g. "H-1B until 2028""`);
    expect(html).toMatch(/<textarea[^>]*>Can travel<\/textarea>/);
  });

  it("show the chosen answers and no boxes when not editing", () => {
    const html = fields({}, { editing: false });
    expect(html).not.toMatch(/<input|<textarea|<button/);
    expect(text(html)).toContain(
      "India Bengaluru No visa sponsor needed Germany Berlin Needs a visa sponsor France Paris Not answered Europe No visa sponsor needed in Ireland",
    );
    expect(text(html)).toContain("Can travel");
    const none = fields({ ...openWhere(null) }, { editing: false });
    expect(text(none).match(/Not set/g)).toHaveLength(2);
  });
});

describe("a save the questions refuse", () => {
  /** The label of the box, or group, that the error is tied to. */
  const tiedTo = (html: string, error: string): string => {
    const id = new RegExp(`<p[^>]*id="([^"]+)"[^>]*role="alert"[^>]*>${error}</p>`).exec(html)?.[1];
    const box = [...html.matchAll(/<(?:input|textarea|fieldset)[^>]*>/g)]
      .map(([tag]) => tag)
      .find((tag) =>
        /aria-describedby="([^"]+)"/
          .exec(tag)?.[1]
          ?.split(" ")
          .includes(id ?? "-"),
      );
    if (box === undefined) throw new Error(`nothing is tied to ${error}`);
    if (box.startsWith("<fieldset")) return "the setups";
    expect(box).toContain('aria-invalid="true"');
    const boxId = /\bid="([^"]+)"/.exec(box)?.[1];
    return text(
      new RegExp(`<label[^>]*for="${boxId}"[^>]*>(.*?)</label>`, "s").exec(html)?.[1] ?? "",
    ).trim();
  };

  it.each([
    [{ box: "setups" }, "the setups"],
    [{ box: "locations" }, "Where do you want to work?"],
    [{ box: "countries", region: "europe" }, "Europe"],
    [{ box: "note" }, "Anything else? (optional)"],
  ])("ties the error of %j to its own box", (where, label) => {
    const html = fields({}, { problem: { ...where, ok: false, error: "Fix this" } });
    expect(tiedTo(html, "Fix this")).toBe(label);
    expect(html.match(/role="alert"/g)).toHaveLength(1);
  });

  it("shows no error that is about another box", () => {
    const problem = { ok: false, box: "languages", error: "Fix this" };
    expect(fields({}, { problem })).not.toContain("Fix this");
  });
});
