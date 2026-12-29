import { readFileSync } from "node:fs";

import { afterAll, describe, expect, it, vi } from "vitest";

// There is no DOM library here, so the fields are rendered with react-dom/server, and react is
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

// The components import through the web app's "@/" alias, which vitest doesn't resolve.
vi.mock("@/lib/ime", () => import("../web/lib/ime.ts"));
vi.mock("@/lib/work-rights-options", () => import("../web/lib/work-rights-options.ts"));
vi.mock("@/lib/matching-defaults", () => import("../web/lib/matching-defaults.ts"));
vi.mock("@/lib/matching-hints", () => import("../web/lib/matching-hints.ts"));
vi.mock("@/lib/onboarding-chain", () => import("../web/lib/onboarding-chain.ts"));
vi.mock("@/lib/salary", () => import("../web/lib/salary.ts"));
vi.mock("@/lib/work-save", () => import("../web/lib/work-save.ts"));
vi.mock("@/lib/scan-telemetry", () => import("../web/lib/scan-telemetry.ts"));
vi.mock("@/components/saving-fieldset", () => import("../web/components/saving-fieldset.tsx"));
vi.mock("@/components/salary-fields", () => import("../web/components/salary-fields.tsx"));
vi.mock("@/components/work-setup-field", () => import("../web/components/work-setup-field.tsx"));
vi.mock(
  "@/components/work-rights-fields",
  () => import("../web/components/work-rights-fields.tsx"),
);

// Stand-ins for what the onboarding card uses from packages that are only installed under web/,
// and for what the rest of its file imports. lucide-react is one: where web/ has it installed, the
// real icons draw instead, and `readable` strips them.
const plain = vi.hoisted(
  () => (tag: string) => (props: { children?: unknown }) => createElement(tag, {}, props.children),
);
vi.mock("lucide-react", () =>
  Object.fromEntries(
    [
      ...[
        "ArrowRight",
        "Check",
        "ChevronDown",
        "FileText",
        "MapPin",
        "PartyPopper",
        "Pencil",
        "Plus",
        "Radar",
      ],
      ...["RotateCw", "Search", "Sparkles", "Tags", "UploadCloud", "UserRound", "X"],
    ].map((name) => [name, () => null]),
  ),
);
const navigation = await vi.hoisted(async () =>
  (await import("./helpers/web-module.ts")).webModule("next/navigation", "next/navigation.js"),
);
vi.mock(navigation, () => ({ useRouter: () => ({}) }));
vi.mock("next/link", () => ({ default: plain("a") }));
vi.mock("@/lib/utils", () => ({ cn: (...parts: unknown[]) => parts.filter(Boolean).join(" ") }));
vi.mock("@/components/ai-note", () => ({ AiNote: plain("p") }));
vi.mock("@/components/ui/button", () => ({ Button: plain("button") }));
vi.mock("@/components/ui/card", () => ({ Card: plain("div") }));
vi.mock("@/components/ui/confetti", () => ({ Confetti: () => null }));
vi.mock("@/components/ui/spinner", () => ({ Spinner: () => null }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({}) }));
vi.mock("@/components/launch-pad", () => ({ RunProgress: () => null }));
vi.mock("@/components/pipeline-provider", () => ({ usePipeline: () => ({}) }));

import { locationMatch } from "../src/lib/matching.js";
import type { Profile } from "../src/lib/profile-store.js";
import { OnboardingFlow, WorkPrefsCard } from "../web/components/onboarding/onboarding-flow.tsx";
import { WorkCountriesField, WorkLanguagesField } from "../web/components/work-rights-fields.tsx";
import { WorkSetupField } from "../web/components/work-setup-field.tsx";
import { SavingFieldset } from "../web/components/saving-fieldset.tsx";
import { deriveMatchingDefaults } from "../web/lib/matching-defaults.ts";
import { savedWorkCountries, workCountrySources } from "../web/lib/work-rights-options.ts";

afterAll(() => {
  delete (globalThis as { React?: unknown }).React;
});

/** The countries field as either form shows it for a profile with this location. */
function countriesField(
  location: Partial<Profile["location"]>,
  editing = true,
  typed: { text?: string; problem?: { box: string; error: string } } = {},
): string {
  const profile = { location } as unknown as Profile;
  return readable(
    createElement(WorkCountriesField, {
      value: savedWorkCountries(profile),
      sources: workCountrySources(profile),
      onChange: () => {},
      text: "",
      onText: () => {},
      editing,
      ...typed,
    }),
  );
}

/** An element's HTML, without the lists of options and the icons. */
function readable(element: unknown): string {
  return renderToStaticMarkup(element)
    .replace(/<datalist.*?<\/datalist>|<svg.*?<\/svg>/gs, "")
    .replace(/&quot;/g, '"');
}

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");

describe("WorkCountriesField", () => {
  it("offers a home country, and doesn't show it as chosen", () => {
    const html = countriesField({ country: "Nigeria", visa_status: "" });
    expect(html).not.toContain("<li");
    expect(text(html)).toContain("Can you work in Nigeria without a sponsor?");
    expect(html).toMatch(/<button[^>]*>\s*Add Nigeria<\/button>/);
    // An EU home gets the rest of the EU/EEA offered only once it is added.
    expect(text(countriesField({ country: "Germany" }))).not.toContain("Also add");
    expect(text(countriesField({ work_countries: ["DE"] }))).toContain("Also add");
  });

  it("offers nothing while the profile isn't being edited", () => {
    const html = countriesField({ country: "Nigeria" }, false);
    expect(text(html)).toContain("Not set");
    expect(html).not.toContain("<button");
  });

  it.each([true, false])("says which countries the visa status gives (editing: %s)", (editing) => {
    const html = countriesField(
      { country: "India", visa_status: "Indian citizen", work_countries: ["CA"] },
      editing,
    );
    expect(html.match(/<li/g)).toHaveLength(2);
    expect(text(html)).toContain(
      'From your visa status, "Indian citizen": India. Change that to change it.',
    );
    // Taking India off here would change nothing, so there is no button for it.
    expect(html).not.toContain('aria-label="Remove India"');
    expect(html.includes('aria-label="Remove Canada"')).toBe(editing);
  });

  it("lets go of a country the user listed too, and doesn't credit the visa status", () => {
    const html = countriesField({
      country: "United States",
      visa_status: "Authorized to work in the US (EAD)",
      work_countries: ["IN", "US"],
    });
    expect(html).toContain('aria-label="Remove United States"');
    expect(html).not.toContain("From your visa status");
  });

  it("ties the note to the box", () => {
    const html = countriesField({ visa_status: "Indian citizen" });
    const id = /<p id="([^"]+)"[^>]*>From your visa status/.exec(html)?.[1];
    expect(id).toBeDefined();
    expect(/<input[^>]*aria-describedby="([^"]+)"/.exec(html)?.[1]?.split(" ")).toContain(id);
  });
});

describe("the boxes' dropdowns", () => {
  it("are comboboxes of our own, closed until used, with no browser list", () => {
    const html = renderToStaticMarkup(
      createElement(WorkLanguagesField, {
        value: [],
        onChange: () => {},
        text: "",
        onText: () => {},
        editing: true,
      }),
    );
    const input = /<input[^>]*>/.exec(html)?.[0] ?? "";
    expect(input).toContain('role="combobox"');
    expect(input).toContain('aria-expanded="false"');
    expect(input).toContain('aria-autocomplete="list"');
    expect(input).toContain('autoComplete="off"');
    expect(html).not.toContain("<datalist");
    expect(html).not.toContain('role="listbox"');
    // The label still names the box.
    const id = /<label[^>]*for="([^"]+)"/.exec(html)?.[1];
    expect(input).toContain(`id="${id}"`);
  });
});

describe("a save the boxes refuse", () => {
  const problem = { box: "countries", error: "We don't know that country." };

  it("keeps the text, and ties the error to its box", () => {
    const html = countriesField({ country: "Nigeria" }, true, { text: "Narnia", problem });
    const input = /<input[^>]*>/.exec(html)?.[0] ?? "";
    expect(input).toContain('value="Narnia"');
    expect(input).toContain('aria-invalid="true"');
    const id = /<p id="([^"]+)" role="alert"[^>]*>We don&#x27;t know that country\./.exec(
      html,
    )?.[1];
    expect(id).toBeDefined();
    expect(/aria-describedby="([^"]+)"/.exec(input)?.[1]?.split(" ")).toContain(id);
  });

  it("shows no error that is about another box", () => {
    const other = { ...problem, box: "languages" };
    expect(countriesField({}, true, { problem: other })).toBe(countriesField({}));
  });
});

describe("WorkSetupField", () => {
  const field = (props: object) =>
    readable(
      createElement(WorkSetupField, { value: ["remote", "on_site"], onChange: () => {}, ...props }),
    );
  const ticked = (html: string) =>
    (html.match(/<input[^>]*>/g) ?? []).map((box) => [
      /type="(\w+)"/.exec(box)?.[1],
      box.includes('checked=""'),
    ]);

  it("is three boxes, each ticked on its own", () => {
    const html = field({});
    expect(html).toMatch(/<legend[^>]*>How do you want to work\?<\/legend>/);
    expect(ticked(html)).toEqual([
      ["checkbox", true],
      ["checkbox", false],
      ["checkbox", true],
    ]);
    expect(text(html)).toMatch(/Remote .*Hybrid .*On-site/);
  });

  it.each([
    [["remote"], "Remote jobs open to where you live or to a place you picked."],
    [["hybrid"], "Hybrid jobs in the places you picked."],
    [["on_site"], "On-site jobs in the places you picked."],
    [
      ["remote", "hybrid", "on_site"],
      "Remote jobs open to where you live or to a place you picked. Hybrid and on-site jobs in the places you picked.",
    ],
  ])("says what %j brings", (value, line) => {
    expect(text(field({ value })).trim()).toMatch(
      new RegExp(`On-site ${line.replace(/\./g, "\\.")}$`),
    );
  });

  it("ties an error to the boxes, in place of the line under them", () => {
    const html = field({ value: [], error: "Pick at least one." });
    const id = /<p[^>]*id="([^"]+)"[^>]*role="alert"[^>]*>Pick at least one\.<\/p>/.exec(html)?.[1];
    expect(id).toBeDefined();
    expect(html).toMatch(new RegExp(`<fieldset[^>]*aria-describedby="${id}"`));
    expect(html).toContain('aria-invalid="true"');
  });

  it("lists the chosen ones when not editing", () => {
    const html = field({ editing: false });
    expect(html).not.toContain("<input");
    expect(text(html)).toContain("Remote, On-site");
  });
});

describe("the onboarding card", () => {
  const card = (profile: object) =>
    readable(createElement(WorkPrefsCard, { extracted: { profile }, onSave: async () => {} }));

  it("starts with no countries for someone who only gave a home country", () => {
    const html = card({ location: { country: "Nigeria", visa_status: "" } });
    expect(html).not.toContain("<li");
    expect(html).toMatch(/<button[^>]*>\s*Add Nigeria<\/button>/);
  });

  it("shows the countries a visa status from the résumé gives, and says where they are from", () => {
    const html = card({ location: { country: "Nigeria", visa_status: "German citizen" } });
    expect(html.match(/<li/g)).toHaveLength(1);
    expect(text(html)).toContain(
      'From your visa status, "German citizen". Change that to change these.',
    );
    expect(html).not.toContain("Add Nigeria");
  });

  it("holds every field in the part that locks during a save, and Save outside it", () => {
    const html = card({ location: { country: "Germany", work_countries: ["DE"] } });
    // The outer one: the work setup is a group of its own inside it.
    const start = html.indexOf("<fieldset");
    const end = html.lastIndexOf("</fieldset>");
    const [before, fields, after] = [html.slice(0, start), html.slice(start, end), html.slice(end)];
    expect(fields.match(/<input|<select/g)).toHaveLength(11);
    expect(before + after).not.toMatch(/<input|<select/);
    expect(text(after)).toContain("Save preferences");
  });

  it("says what a blank card costs, and it is what the matcher does", () => {
    expect(text(card({}))).toContain(
      "Leave them blank and we'll skip most jobs abroad, and may skip on-site jobs in your own country too.",
    );
    const found = (location: string, country: string, job: string) =>
      locationMatch(
        job,
        deriveMatchingDefaults({
          target_roles: { primary: ["Backend Engineer"] },
          candidate: { location },
          location: { country },
        }),
      ).eligible;
    for (const [location, country, elsewhereAtHome] of [
      ["Austin, TX", "United States", "New York, NY"],
      ["Lagos, Nigeria", "Nigeria", "Port Harcourt"],
      ["Munich, Germany", "Germany", "Hamburg"],
      // A résumé with no address: everything on-site.
      ["", "", "Austin, TX"],
    ] as const) {
      expect(found(location, country, elsewhereAtHome), elsewhereAtHome).toBe(false);
      for (const abroad of ["Tokyo, Japan", "Remote - Canada"]) {
        expect(found(location, country, abroad), `${location}: ${abroad}`).toBe(false);
      }
    }
  });

  it("shows the list the user saved", () => {
    const html = card({ location: { country: "Nigeria", work_countries: ["CA"] } });
    expect(html).toContain('aria-label="Remove Canada"');
    expect(html).toMatch(/<button[^>]*>\s*Add Nigeria<\/button>/);
  });
});

describe("SavingFieldset", () => {
  const html = (saving: boolean) =>
    renderToStaticMarkup(createElement(SavingFieldset, { saving }, createElement("input")));

  it("turns off everything in it while a save runs", () => {
    expect(html(true)).toMatch(/^<fieldset disabled=""[^>]*><input\/><\/fieldset>$/);
    expect(html(false)).not.toContain("disabled=");
    // Suggestions in a list aren't form controls, so `disabled` alone leaves them clickable.
    expect(html(true)).toContain("disabled:pointer-events-none");
  });
});

describe("the two fields' small print", () => {
  const html = [
    countriesField({ country: "Germany", work_countries: ["DE"] }),
    readable(
      createElement(WorkLanguagesField, {
        value: [],
        onChange: () => {},
        text: "",
        onText: () => {},
        editing: true,
      }),
    ),
  ].join("");

  it("uses the full-strength muted colour", () => {
    // The input's placeholder is an example, not a hint.
    expect(html.replaceAll("placeholder:text-muted-foreground", "")).not.toMatch(
      /text-muted-foreground\/\d/,
    );
  });

  it("reaches 4.5:1 on a card in both themes", () => {
    const css = readFileSync(new URL("../web/app/globals.css", import.meta.url), "utf8");
    for (const theme of [":root {", ".dark {"]) {
      const block = css.slice(css.indexOf(theme), css.indexOf("}", css.indexOf(theme)));
      expect(contrast(token(block, "muted-foreground"), token(block, "card"))).toBeGreaterThan(4.5);
    }
  });

  it("has no button with a fixed height, so wrapped text stays inside its box", () => {
    const labels = [/All EU\/EEA/, /Also add the other/];
    for (const label of labels) {
      const button = (html.match(/<button[^>]*>.*?<\/button>/gs) ?? []).find((b) => label.test(b));
      expect(button, String(label)).toMatch(/\bmin-h-8\b/);
      expect(button, String(label)).not.toMatch(/[" ]h-\d/);
    }
  });
});

/** A colour token's "h s% l%" as linear-light luminance. */
function token(css: string, name: string): number {
  const found = new RegExp(`--${name}: ([\\d.]+) ([\\d.]+)% ([\\d.]+)%`).exec(css);
  if (!found) throw new Error(`no --${name}`);
  const [h, s, l] = [Number(found[1]), Number(found[2]) / 100, Number(found[3]) / 100];
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    const value = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(8) + 0.0722 * channel(4);
}

function contrast(one: number, other: number): number {
  return (Math.max(one, other) + 0.05) / (Math.min(one, other) + 0.05);
}

describe("the scan step of setup, opened again", () => {
  const buttons = (over: object) => {
    const initial = {
      profile: { done: true, missing: [], started: true },
      keywords: { done: true, count: 1 },
      scan: { done: true, count: 92 },
      evaluate: { done: false, count: 0, strong: 0, pending: 92 },
      topScore: null,
      nextStep: "evaluate",
      complete: false,
      ...over,
    };
    const html = renderToStaticMarkup(createElement(OnboardingFlow, { initial }));
    return [...html.matchAll(/<button>(.*?)<\/button>/g)].map((m) =>
      m[1].replace(/<[^>]*>/g, "").trim(),
    );
  };

  it("always offers the preferences again, whether or not there are roles", () => {
    const none = {
      scan: { done: false, count: 0 },
      evaluate: { done: false, count: 0, strong: 0, pending: 0 },
    };
    expect(buttons(none)).toEqual(["Start the scan", "Change my preferences"]);
    expect(buttons({})).toEqual(["Score my roles", "Change my preferences"]);
  });

  it("lets a half-scored list be opened as it is", () => {
    expect(buttons({ evaluate: { done: false, count: 41, strong: 3, pending: 51 } })).toEqual([
      "Score my roles",
      "See my matches",
      "Change my preferences",
    ]);
  });
});
