import { afterAll, describe, expect, it, vi } from "vitest";

// There is no DOM library here, so the fields are rendered with react-dom/server, and react is
// loaded the way the web app's files find it (web/, or the root in CI), as
// tests/tracker-labels-ui.test.ts does.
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

import { COUNTRY_CODES } from "../src/lib/geo/countries.js";
import type { Compensation } from "../src/lib/profile-store.js";
import { SalaryFields } from "../web/components/salary-fields.tsx";
import {
  compensationFromDraft,
  compensationToSave,
  salaryDraft,
  salaryText,
  type SalaryDraft,
} from "../web/lib/salary.ts";

afterAll(() => {
  delete (globalThis as { React?: unknown }).React;
});

const STORED = {
  min_amount: 3000000,
  max_amount: 4000000,
  currency_code: "INR",
  period: "year",
} as const;

describe("salaryDraft", () => {
  it("starts from the stored amounts", () => {
    expect(salaryDraft(STORED, "IN", "INR")).toEqual({
      from: "30,00,000",
      to: "40,00,000",
      currency: "INR",
      period: "year",
    });
  });

  it("prefers the stored amounts to the old text", () => {
    expect(
      salaryDraft({ max_amount: 9000, period: "month", target_range: "$180k" }, "US", "USD"),
    ).toEqual({ from: "", to: "9,000", currency: "USD", period: "month" });
  });

  const FROM_TEXT: ReadonlyArray<
    readonly [Partial<Compensation> | null, string | null, string | null, SalaryDraft]
  > = [
    [
      { target_range: "₹45–55 LPA" },
      "IN",
      "INR",
      { from: "45,00,000", to: "55,00,000", currency: "INR", period: "year" },
    ],
    [
      { target_range: "$180k–$220k" },
      "US",
      "USD",
      { from: "180,000", to: "220,000", currency: "USD", period: "year" },
    ],
    [
      { target_range: "€70.000" },
      "DE",
      "EUR",
      { from: "70,000", to: "", currency: "EUR", period: "year" },
    ],
    [
      { target_range: "AUD $150k + super" },
      "GB",
      "GBP",
      { from: "150,000", to: "", currency: "AUD", period: "year" },
    ],
    [
      { target_range: "Competitive" },
      "GB",
      "GBP",
      { from: "", to: "", currency: "GBP", period: "year" },
    ],
    [{}, "JP", "JPY", { from: "", to: "", currency: "JPY", period: "year" }],
    [null, null, null, { from: "", to: "", currency: "", period: "year" }],
    // A damaged field reads as none.
    [
      { target_range: 5 as never },
      "US",
      "USD",
      { from: "", to: "", currency: "USD", period: "year" },
    ],
  ];
  it.each(FROM_TEXT)(
    "reads the old salary text once when no amount is stored: %j (%s, %s)",
    (comp, country, currency, draft) => {
      expect(salaryDraft(comp, country, currency)).toEqual(draft);
    },
  );
});

describe("compensationFromDraft", () => {
  it("saves amounts, currency and period, and keeps the rest", () => {
    expect(
      compensationFromDraft(
        { from: "30 lakh", to: "40,00,000", currency: "inr", period: "year" },
        {
          target_range: "₹45–55 LPA",
          minimum: "",
          currency: "",
          location_flexibility: "Remote",
        },
      ),
    ).toEqual({
      ok: true,
      compensation: {
        target_range: "₹45–55 LPA",
        minimum: "",
        location_flexibility: "Remote",
        currency: "INR",
        min_amount: 3000000,
        max_amount: 4000000,
        currency_code: "INR",
        period: "year",
      },
    });
  });

  it("orders the amounts and allows just a maximum", () => {
    expect(
      compensationFromDraft({ from: "200k", to: "150k", currency: "USD", period: "year" }, null),
    ).toMatchObject({ ok: true, compensation: { min_amount: 150000, max_amount: 200000 } });

    const onlyMax = compensationFromDraft(
      { from: "", to: "200k", currency: "USD", period: "month" },
      null,
    );
    expect(onlyMax).toEqual({
      ok: true,
      compensation: { max_amount: 200000, currency: "USD", currency_code: "USD", period: "month" },
    });
    expect("min_amount" in (onlyMax as { compensation: object }).compensation).toBe(false);
  });

  it("clears the amounts when both boxes are empty", () => {
    const comp = { ...STORED, target_range: "note" };
    const cleared = compensationFromDraft(
      { from: "", to: " ", currency: "EUR", period: "year" },
      comp,
    );
    expect(cleared).toEqual({ ok: true, compensation: { target_range: "note" } });
    for (const key of ["min_amount", "max_amount", "currency_code", "period"]) {
      expect(key in (cleared as { compensation: object }).compensation, key).toBe(false);
    }
    // The stored compensation is React state: it is never changed in place.
    expect(comp).toEqual({ ...STORED, target_range: "note" });
  });

  it("says what to fix", () => {
    const amount = { ok: false, error: "Enter the amounts as numbers." };
    const currency = { ok: false, error: "Enter a three-letter currency code." };
    const draft: SalaryDraft = { from: "100", to: "", currency: "USD", period: "year" };
    expect(compensationFromDraft({ ...draft, from: "lots" }, null)).toEqual(amount);
    expect(compensationFromDraft({ ...draft, to: "more" }, null)).toEqual(amount);
    expect(compensationFromDraft({ ...draft, currency: "EURO" }, null)).toEqual(currency);
    expect(compensationFromDraft({ ...draft, currency: "zzz" }, null)).toEqual(currency);

    const none = compensationFromDraft({ ...draft, currency: "" }, null);
    expect(none).toEqual({ ok: true, compensation: { min_amount: 100, period: "year" } });
    expect("currency_code" in (none as { compensation: object }).compensation).toBe(false);
  });

  it("reads back every amount the way each country writes it", () => {
    const amounts = [15, 22.5, 999, 1000, 1234, 12345.67, 120000, 3000000, 1234567890];
    for (const country of COUNTRY_CODES) {
      for (const amount of amounts) {
        const comp = { min_amount: amount, currency_code: "USD", period: "hour" } as const;
        const draft = salaryDraft(comp, country, null);
        expect(compensationFromDraft(draft, comp), `${country} ${draft.from}`).toEqual({
          ok: true,
          compensation: { ...comp, currency: "USD" },
        });
      }
    }
  });
});

describe("compensationToSave", () => {
  const save = (comp: Partial<Compensation>, changed: boolean, edits: Partial<SalaryDraft> = {}) =>
    compensationToSave({ value: { ...salaryDraft(comp, "IN", "INR"), ...edits }, changed }, comp);

  it("never saves amounts it only read from the old text", () => {
    const comp = { target_range: "₹45–55 LPA", currency: "", location_flexibility: "Remote" };
    expect(save(comp, false)).toEqual({ ok: true, compensation: comp });
  });

  it("saves no currency or period for a profile with no salary at all", () => {
    expect(save({ location_flexibility: "Remote" }, false)).toEqual({
      ok: true,
      compensation: { location_flexibility: "Remote" },
    });
  });

  it("keeps the stored amounts, exactly, when the fields weren't touched", () => {
    const comp = { ...STORED, min_amount: 3000000.125, target_range: "note" };
    expect(save(comp, false)).toEqual({ ok: true, compensation: comp });
  });

  it("saves every field once the user changed one", () => {
    expect(save({ target_range: "₹45–55 LPA" }, true, { period: "month" })).toEqual({
      ok: true,
      compensation: {
        target_range: "₹45–55 LPA",
        min_amount: 4500000,
        max_amount: 5500000,
        currency: "INR",
        currency_code: "INR",
        period: "month",
      },
    });
    expect(save({ ...STORED }, true, { from: "", to: "" })).toEqual({ ok: true, compensation: {} });
    expect(save({ ...STORED }, true, { from: "lots" })).toMatchObject({ ok: false });
  });

  it("keeps the amounts shown when the user replaced the text they were read from", () => {
    // The old text was the only place this salary was stored, and the boxes still show it.
    const value = salaryDraft({ target_range: "₹45–55 LPA" }, "IN", "INR");
    expect(
      compensationToSave({ value, changed: false }, { target_range: "plus bonus" }),
    ).toMatchObject({
      ok: true,
      compensation: { target_range: "plus bonus", min_amount: 4500000, max_amount: 5500000 },
    });
    // Text that still states a salary is what the user means; the boxes hold the old one.
    expect(compensationToSave({ value, changed: false }, { target_range: "₹60 LPA" })).toEqual({
      ok: true,
      compensation: { target_range: "₹60 LPA" },
    });
  });
});

describe("salaryText", () => {
  it("shows the stored salary the user's way", () => {
    expect(salaryText(STORED, "IN")).toBe("₹30,00,000–₹40,00,000 a year");
    expect(salaryText({ max_amount: 200000, currency_code: "USD", period: "year" }, "US")).toBe(
      "up to $200,000 a year",
    );
    expect(salaryText({ target_range: "₹45–55 LPA" }, "IN")).toBe("");
    expect(salaryText(undefined, null)).toBe("");
  });
});

describe("SalaryFields", () => {
  const render = (draft: SalaryDraft, currencyHint: string | null) =>
    renderToStaticMarkup(
      createElement(SalaryFields, { draft, onChange: () => {}, currencyHint, inputClassName: "x" }),
    );

  it("renders the four salary fields", () => {
    const html = render({ from: "30,00,000", to: "", currency: "INR", period: "month" }, "INR");
    for (const text of ["From", "To (optional)", "Currency", "How often", "a year", "an hour"]) {
      expect(html, text).toContain(text);
    }
    expect(html).toContain('value="30,00,000"');
    expect(html).toContain('placeholder="INR"');
    expect(html).toMatch(
      /<option[^>]*value="month"[^>]*selected|<option[^>]*selected[^>]*value="month"/,
    );
  });

  it("ties a visible label to every control, and names the group", () => {
    const html = render({ from: "", to: "", currency: "", period: "year" }, null);
    const labels = html.match(/<label.*?<\/label>/g) ?? [];
    expect(labels).toHaveLength(4);
    for (const label of labels) expect(label).toMatch(/<span[^>]*>[^<]+<\/span><(?:input|select)/);
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Target salary"');
    expect(html).toContain('placeholder="Currency"');
  });
});

describe("loading web/lib/salary.ts", () => {
  it("builds no currency table until a salary is read", async () => {
    vi.resetModules();
    const currencies = vi.spyOn(Intl, "supportedValuesOf");
    const formats = vi.spyOn(Intl, "NumberFormat");
    try {
      const salary = await import("../web/lib/salary.ts");
      expect(currencies).not.toHaveBeenCalled();
      expect(formats).not.toHaveBeenCalled();
      // Nor does a profile with no salary text.
      salary.salaryDraft({}, "IN", "INR");
      expect(formats).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
    }
  });
});
