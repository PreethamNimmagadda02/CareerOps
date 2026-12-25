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
import { PAY_PERIODS } from "../src/lib/money.js";
import type { Compensation } from "../src/lib/profile-store.js";
import { PAY_PERIOD_WORDS } from "../src/lib/world-words.js";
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
    // Pay per day or per week has no box here, so nothing is filled in.
    [
      { target_range: "£500/day" },
      "GB",
      "GBP",
      { from: "", to: "", currency: "GBP", period: "year" },
    ],
    [
      { target_range: "£2,000 a week" },
      "GB",
      "GBP",
      { from: "", to: "", currency: "GBP", period: "year" },
    ],
    [
      { target_range: "₹50,000/- pm" },
      "IN",
      "INR",
      { from: "50,000", to: "", currency: "INR", period: "month" },
    ],
    [
      { target_range: "25+ LPA" },
      "IN",
      "INR",
      { from: "25,00,000", to: "", currency: "INR", period: "year" },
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
    expect(cleared).toEqual({ ok: true, compensation: { target_range: "note", currency: "EUR" } });
    for (const key of ["min_amount", "max_amount", "currency_code", "period"]) {
      expect(key in (cleared as { compensation: object }).compensation, key).toBe(false);
    }
    // The stored compensation is React state: it is never changed in place.
    expect(comp).toEqual({ ...STORED, target_range: "note" });
  });

  it("says what to fix", () => {
    const amount = (box: "from" | "to") => ({
      ok: false,
      box,
      error: "Enter the amounts as numbers.",
    });
    const currency = {
      ok: false,
      box: "currency",
      error: "Enter a three-letter currency code.",
    };
    const draft: SalaryDraft = { from: "100", to: "", currency: "USD", period: "year" };
    expect(compensationFromDraft({ ...draft, from: "lots" }, null)).toEqual(amount("from"));
    expect(compensationFromDraft({ ...draft, to: "more" }, null)).toEqual(amount("to"));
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

describe("compensationFromDraft, reading a box", () => {
  const ERRORS = {
    amount: "Enter the amounts as numbers.",
    one: "Enter one amount in each box, like 120,000.",
    otherCurrency: "Put the currency in the Currency box, not with the amount.",
    otherPeriod: "Enter pay for a year, a month or an hour, and pick which under How often.",
  };
  const typed = (from: string, currency: string, period: SalaryDraft["period"] = "year", to = "") =>
    compensationFromDraft({ from, to, currency, period }, null);

  const REFUSED: ReadonlyArray<
    readonly [string, string, SalaryDraft["period"], keyof typeof ERRORS]
  > = [
    ["120k-150k", "INR", "year", "one"],
    ["120k to 150k", "USD", "year", "one"],
    ["1 20 000", "INR", "year", "one"],
    ["12 50,000", "INR", "year", "one"],
    ["1e6", "INR", "year", "one"],
    // Words the reader doesn't know may name a currency or a period, so they aren't dropped.
    ["70k euros", "INR", "year", "one"],
    ["25h", "USD", "year", "one"],
    // Nor are range words: "au" is one in French, and "a" in Spanish.
    ["au $120k", "USD", "year", "one"],
    ["A $120k", "USD", "year", "one"],
    ["up to 120k", "USD", "year", "one"],
    ["$120k", "INR", "year", "otherCurrency"],
    ["USD 120k", "INR", "year", "otherCurrency"],
    ["120k usd", "INR", "year", "otherCurrency"],
    ["70000eur", "INR", "year", "otherCurrency"],
    ["€70k", "INR", "year", "otherCurrency"],
    ["$120k CAD", "USD", "year", "otherCurrency"],
    ["$120k EUR", "USD", "year", "otherCurrency"],
    ["US$120k", "CAD", "year", "otherCurrency"],
    ["AU $120k", "USD", "year", "otherCurrency"],
    ["CDN$120k", "USD", "year", "otherCurrency"],
    ["kr 600 000", "INR", "year", "otherCurrency"],
    // No currency chosen: the one typed isn't dropped without a word.
    ["$120k", "", "year", "otherCurrency"],
    ["$25/hour", "USD", "year", "otherPeriod"],
    ["25/hr", "INR", "year", "otherPeriod"],
    ["25 / hour", "INR", "year", "otherPeriod"],
    ["5000 per month", "INR", "year", "otherPeriod"],
    ["25 LPA", "INR", "month", "otherPeriod"],
    ["£500/day", "GBP", "year", "otherPeriod"],
    ["$2,000 a week", "USD", "month", "otherPeriod"],
    ["₹50,000/- pm", "INR", "year", "otherPeriod"],
    ["Rs. 50,000/-p.m.", "INR", "year", "otherPeriod"],
    ["₹12,00,000/- pa", "INR", "month", "otherPeriod"],
    ["£5,000 (pm)", "GBP", "year", "otherPeriod"],
    ["£5,000/pm", "GBP", "year", "otherPeriod"],
    ["£5,000, pm", "GBP", "year", "otherPeriod"],
    ["pm 5000", "GBP", "year", "otherPeriod"],
    ["lots", "USD", "year", "amount"],
    ["10%", "USD", "year", "amount"],
    ["401k", "USD", "year", "amount"],
    // Pay is never below zero, and the minus isn't dropped without a word.
    ["-5", "USD", "hour", "amount"],
    ["-$5", "USD", "hour", "amount"],
    ["$-5", "USD", "hour", "amount"],
    ["CAD $-5", "CAD", "hour", "amount"],
    ["− 120k", "USD", "year", "amount"],
    // Above Number.MAX_SAFE_INTEGER.
    ["9007199254740992", "USD", "year", "amount"],
    ["99999999 billion", "USD", "year", "amount"],
  ];
  it.each(REFUSED)("refuses %s with %s and %s: %s", (from, currency, period, problem) => {
    const error = { ok: false, error: ERRORS[problem] };
    expect(typed(from, currency, period)).toEqual({ ...error, box: "from" });
    // The other box is read the same way.
    expect(typed("", currency, period, from)).toEqual({ ...error, box: "to" });
  });

  const TAKEN: ReadonlyArray<readonly [string, string, SalaryDraft["period"], number]> = [
    ["€70k", "EUR", "year", 70000],
    ["70k a year", "EUR", "year", 70000],
    ["$25/hour", "USD", "hour", 25],
    ["25 / hour", "USD", "hour", 25],
    ["$120k", "CAD", "year", 120000],
    ["CDN$120k", "CAD", "year", 120000],
    ["Cdn $120k", "CAD", "year", 120000],
    ["AU $120k", "AUD", "year", 120000],
    ["CAD 120k", "CAD", "year", 120000],
    ["120k cad", "CAD", "year", 120000],
    ["¥20,000", "CNY", "month", 20000],
    ["kr 600 000", "SEK", "year", 600000],
    ["25 LPA", "INR", "year", 2500000],
    ["120k+", "USD", "year", 120000],
    ["500万円", "JPY", "year", 5000000],
    ["₹50,000/- pm", "INR", "month", 50000],
    ["₹12,00,000/-", "INR", "year", 1200000],
    ["£5,000 (pm)", "GBP", "month", 5000],
    ["£5,000, pm", "GBP", "month", 5000],
    // Dashes that aren't a minus.
    ["CHF 120'000.–", "CHF", "year", 120000],
    ["120.000,- €", "EUR", "year", 120000],
    ["Monthly - 5000", "USD", "month", 5000],
  ];
  it.each(TAKEN)("takes %s with %s and %s", (from, currency, period, amount) => {
    expect(typed(from, currency, period)).toEqual({
      ok: true,
      compensation: { min_amount: amount, currency_code: currency, currency, period },
    });
  });

  it("never drops a period word that isn't the one chosen", () => {
    for (const period of PAY_PERIODS) {
      for (const word of PAY_PERIOD_WORDS[period]) {
        for (const beside of [" ", "", "/", " / ", " (", ", ", "/- ", " - ", ". "]) {
          const text = `₹50,000${beside}${word}${beside === " (" ? ")" : ""}`;
          for (const chosen of PAY_PERIODS) {
            if (chosen !== period) expect(typed(text, "INR", chosen).ok, text).toBe(false);
          }
        }
      }
    }
  });

  it("shares a scale between the boxes, as the same range in text would", () => {
    const range = (from: string, to: string, currency = "USD") => {
      const saved = typed(from, currency, "year", to);
      if (!saved.ok) throw new Error(saved.error);
      return [saved.compensation.min_amount, saved.compensation.max_amount];
    };
    expect(range("120", "150k")).toEqual([120000, 150000]);
    expect(range("120k", "150")).toEqual([120000, 150000]);
    expect(range("20", "30 lakh", "INR")).toEqual([2000000, 3000000]);
    expect(range("3000", "4000만", "KRW")).toEqual([30000000, 40000000]);
    // Not when the bare number is the larger one, already whole, or both have their own scale.
    expect(range("900", "1.2k")).toEqual([900, 1200]);
    expect(range("120,000", "150k")).toEqual([120000, 150000]);
    expect(range("900k", "1.2M")).toEqual([900000, 1200000]);
    expect(range("120", "150")).toEqual([120, 150]);
    // A lone box has nothing to share with.
    expect(typed("120", "USD")).toMatchObject({ compensation: { min_amount: 120 } });
  });

  it("keeps a currency typed without amounts", () => {
    expect(
      compensationFromDraft(
        { from: "", to: "", currency: "eur", period: "year" },
        { currency: "INR", minimum: "" },
      ),
    ).toEqual({ ok: true, compensation: { currency: "EUR", minimum: "" } });
  });
});

describe("compensationToSave", () => {
  const save = (
    stored: Partial<Compensation>,
    edits: Partial<SalaryDraft> | null,
    note = stored.target_range,
  ) =>
    compensationToSave(
      {
        value: { ...salaryDraft(stored, "IN", "INR"), ...edits },
        changed: edits !== null,
      },
      stored,
      { ...stored, ...(note === undefined ? {} : { target_range: note }) },
    );

  it("never saves amounts it only read from the old text", () => {
    for (const target_range of ["₹45–55 LPA", "180k-220k", "30万", "$120k + equity", "£500/day"]) {
      const comp = { target_range, currency: "", location_flexibility: "Remote" };
      expect(save(comp, null), target_range).toEqual({ ok: true, compensation: comp });
    }
  });

  it("saves no currency or period for a profile with no salary at all", () => {
    expect(save({ location_flexibility: "Remote" }, null)).toEqual({
      ok: true,
      compensation: { location_flexibility: "Remote" },
    });
  });

  it("keeps the stored amounts, exactly, when the fields weren't touched", () => {
    const comp = { ...STORED, min_amount: 3000000.125, target_range: "note" };
    expect(save(comp, null)).toEqual({ ok: true, compensation: comp });
    expect(save(comp, null, "other note")).toEqual({
      ok: true,
      compensation: { ...comp, target_range: "other note" },
    });
  });

  it("saves every field once the user changed one, and drops the old text they replace", () => {
    const amounts = { min_amount: 4500000, max_amount: 5500000 };
    const money = { currency: "INR", currency_code: "INR", period: "month" };
    expect(save({ target_range: "₹45–55 lakh" }, { period: "month" })).toEqual({
      ok: true,
      compensation: { target_range: "", ...amounts, ...money },
    });
    expect(save({ ...STORED }, { from: "lots" })).toMatchObject({ ok: false });
  });

  it("keeps old text that says more than the salary, as the note", () => {
    for (const target_range of [
      "€70k + equity",
      "₹45–55 LPA or €75k",
      "Competitive",
      "$180k, 4-day week",
      "€70k, 4-day week",
      "£500 a day, 3 days a week",
    ]) {
      expect(save({ target_range }, { from: "90,000", to: "" }), target_range).toMatchObject({
        ok: true,
        compensation: { target_range, min_amount: 90000 },
      });
    }
  });

  it("drops old text that says nothing but a salary when the amounts change", () => {
    for (const target_range of ["€70k", "$180k–$220k", "₹45–55 LPA", "£500/day", "₹50,000/- pm"]) {
      expect(save({ target_range }, { from: "90,000", to: "" }), target_range).toMatchObject({
        ok: true,
        compensation: { target_range: "", min_amount: 90000 },
      });
    }
  });

  it("clears the old text with the amounts, so the boxes stay empty", () => {
    const empty = { from: "", to: "" };
    for (const [stored, currency] of [
      [{ target_range: "€70k" }, "EUR"],
      [{ target_range: "€70k + equity" }, "EUR"],
      [{ ...STORED, target_range: "₹30–40 LPA" }, "INR"],
    ] as const) {
      const cleared = save(stored, empty);
      expect(cleared).toEqual({ ok: true, compensation: { target_range: "", currency } });
      const next = (cleared as { compensation: Partial<Compensation> }).compensation;
      expect(salaryDraft(next, "IN", "INR")).toMatchObject(empty);
    }
  });

  it("clears no text when the boxes were empty all along", () => {
    // Only the currency changed; there was no salary to clear.
    for (const target_range of ["Competitive", "£500/day"]) {
      expect(save({ target_range, currency: "INR" }, { currency: "EUR" })).toEqual({
        ok: true,
        compensation: { target_range, currency: "EUR" },
      });
    }
  });

  it("leaves a note the user edited in the same save as they wrote it", () => {
    expect(save({ target_range: "€70k" }, { from: "", to: "" }, "€80k")).toMatchObject({
      compensation: { target_range: "€80k" },
    });
    expect(save({ target_range: "€70k" }, { from: "90,000" }, "€80k")).toMatchObject({
      compensation: { target_range: "€80k", min_amount: 90000 },
    });
  });

  it("keeps the amounts shown when the user replaced the text they were read from", () => {
    // The old text was the only place this salary was stored, and the boxes still show it.
    for (const note of [
      "plus bonus",
      "plus 10% bonus and 401k",
      "4-day week preferred",
      "RSUs vesting over 4 years",
      "open to 2 days on site",
      "",
      // No currency, so it may not be pay: both are kept, and nothing is lost.
      "200k-240k",
    ]) {
      expect(save({ target_range: "₹45–55 LPA" }, null, note), note).toMatchObject({
        ok: true,
        compensation: { target_range: note, min_amount: 4500000, max_amount: 5500000 },
      });
    }
    // Text that still states a salary is what the user means; the boxes hold the old one.
    for (const note of ["₹60 LPA", "$60k"]) {
      expect(save({ target_range: "₹45–55 LPA" }, null, note), note).toEqual({
        ok: true,
        compensation: { target_range: note },
      });
    }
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
  const render = (
    draft: SalaryDraft,
    currencyHint: string | null,
    problem: { box: string; error: string } | null = null,
  ) =>
    renderToStaticMarkup(
      createElement(SalaryFields, {
        draft,
        onChange: () => {},
        currencyHint,
        inputClassName: "x",
        problem,
      }),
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

  it.each([
    ["from", 0],
    ["to", 1],
    ["currency", 2],
  ])("ties an error to the box it is about: %s", (box, at) => {
    const draft: SalaryDraft = { from: "a", to: "b", currency: "c", period: "year" };
    const html = render(draft, null, { box, error: "Fix this." });
    const id = /<p id="([^"]+)" role="alert"[^>]*>Fix this\.<\/p>/.exec(html)?.[1];
    expect(id).toBeDefined();
    const boxes = html.match(/<(?:input|select)[^>]*>/g) ?? [];
    expect(boxes.map((tag) => tag.includes('aria-invalid="true"'))).toEqual(
      [0, 1, 2, 3].map((index) => index === at),
    );
    expect(boxes.map((tag) => tag.includes(`aria-describedby="${id}"`))).toEqual(
      [0, 1, 2, 3].map((index) => index === at),
    );
  });

  it("shows no error that is about another part of the form", () => {
    const draft: SalaryDraft = { from: "", to: "", currency: "", period: "year" };
    const html = render(draft, null, { box: "countries", error: "Fix this." });
    expect(html).toBe(render(draft, null));
    expect(html).not.toContain("aria-invalid");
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
