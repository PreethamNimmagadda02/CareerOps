import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import type { Profile } from "../src/lib/profile-store.js";
import { ownCountry } from "../src/lib/picked-places.js";
import { askedCountries, workRights } from "../src/lib/work-rights.js";
import {
  addCountryRow,
  type AnswerRow,
  type Answers,
  answerRows,
  answersText,
  answersToSave,
  openAnswers,
  placeLabel,
  removeCountries,
  setAnswer,
  tickCountries,
  tickTyped,
  type Where,
} from "../web/lib/right-to-work.ts";

const NONE: Answers = { yes: [], no: [], added: [] };
const answers = (some: Partial<Answers>): Answers => ({ ...NONE, ...some });
const inIndia = (...places: string[]): Where => ({ country: "India", places });
const EEA = "All EU/EEA countries and Switzerland";
/** Yes for the 31, as the shortcut answers them. */
const EU_YES = addCountryRow(NONE, "EU").answers;

const countryRow = (rows: AnswerRow[], code: string) =>
  rows.find((row) => row.kind === "country" && row.code === code);
const regionRow = (rows: AnswerRow[]) => {
  const row = rows.find((each) => each.kind === "region");
  if (row?.kind !== "region") throw new Error("no region row");
  return row;
};

describe("the rows of the right-to-work question", () => {
  it("are home, the picked countries, then the regions with what is ticked in them", () => {
    const rows = answerRows(
      answers({ yes: ["IN", "IE"], no: ["DE"] }),
      inIndia("bengaluru", "berlin", "europe"),
    );
    expect(rows.slice(0, 2)).toEqual([
      {
        kind: "country",
        code: "IN",
        label: "India",
        because: null,
        answer: "yes",
        removable: false,
      },
      {
        kind: "country",
        code: "DE",
        label: "Germany",
        because: "you chose Berlin",
        answer: "no",
        removable: false,
      },
    ]);
    expect(rows).toHaveLength(3);
    const europe = regionRow(rows);
    expect(europe).toMatchObject({ name: "europe", ticked: ["IE"] });
    expect(europe.members).not.toContain("DE");
    expect(europe.members).toHaveLength(57);
  });

  it("say which places brought a country, unless it was picked itself", () => {
    const because = (...places: string[]) => {
      const row = countryRow(answerRows(NONE, { country: "", places }), "DE");
      return row?.kind === "country" ? row.because : undefined;
    };
    expect(because("berlin", "munich")).toBe("you chose Berlin and Munich");
    expect(because("germany")).toBeNull();
  });

  it("offer the shortcut a region holds: the EU/EEA, all of a small one, or none", () => {
    const shortcut = (region: string) => regionRow(answerRows(NONE, inIndia(region))).shortcut;
    expect(shortcut("europe")).toMatchObject({ label: EEA });
    expect(shortcut("europe")?.codes).toHaveLength(31);
    expect(shortcut("dach")).toEqual({ label: "All of them", codes: ["AT", "CH", "DE"] });
    expect(shortcut("eu")).toMatchObject({ label: "All of them" });
    expect(shortcut("apac")).toBeNull();
    // A country with a row of its own is answered there.
    const beside = regionRow(answerRows(NONE, inIndia("europe", "berlin"))).shortcut;
    expect(beside).toMatchObject({ label: EEA });
    expect(beside?.codes).not.toContain("DE");
  });

  it("show an answer nothing picked asks for on its own, and let it be removed", () => {
    const rows = answerRows(answers({ yes: ["CA"], no: ["US"], added: ["BR"] }), inIndia());
    expect(rows.map((row) => row.kind === "country" && [row.code, row.removable])).toEqual([
      ["IN", false],
      ["BR", true],
      ["CA", true],
      ["US", true],
    ]);
  });

  it("show the whole EU/EEA as one row, for the countries without one of their own", () => {
    const rows = answerRows(EU_YES, inIndia("berlin"));
    expect(countryRow(rows, "DE")).toMatchObject({ answer: "yes", removable: false });
    const last = rows.at(-1);
    if (last?.kind !== "eea") throw new Error("no EU/EEA row");
    expect(last.label).toBe(EEA);
    expect(last.codes).toHaveLength(30);
    // One of them taken away, and the rest are named again.
    const less = removeCountries(EU_YES, ["SE"]);
    expect(answerRows(less, inIndia()).some((row) => row.kind === "eea")).toBe(false);
  });

  it("keep a country added by hand in place while it is answered, inside a picked region too", () => {
    const { answers: added } = addCountryRow(NONE, "France");
    for (const next of [added, setAnswer(added, "FR", "no"), setAnswer(added, "FR", "yes")]) {
      expect(countryRow(answerRows(next, inIndia("europe")), "FR")).toMatchObject({
        removable: true,
      });
    }
  });

  it("show a No inside a picked region too, once no picked place asks about it", () => {
    const rows = answerRows(answers({ no: ["FR"] }), inIndia("europe"));
    expect(countryRow(rows, "FR")).toMatchObject({ answer: "no", removable: true });
    expect(regionRow(rows).members).not.toContain("FR");
    expect(answersToSave(rows)).toEqual({ work_countries: [], sponsor_countries: ["FR"] });
    const cleared = answerRows(removeCountries(answers({ no: ["FR"] }), ["FR"]), inIndia("europe"));
    expect(countryRow(cleared, "FR")).toBeUndefined();
    expect(regionRow(cleared).members).toContain("FR");
  });

  it("ask about the countries the checks count as asked, and no region as a home", () => {
    for (const where of [inIndia("berlin", "austin"), { country: "Europe", places: ["pune"] }]) {
      const asked = answerRows(NONE, where).flatMap((row) =>
        row.kind === "country" ? [row.code] : [],
      );
      expect(asked).toEqual(askedCountries(where.country, where.places));
      expect(asked.length).toBeLessThan(4);
    }
  });
});

describe("changing an answer", () => {
  it("moves a country between yes and no", () => {
    const yes = setAnswer(NONE, "DE", "yes");
    expect(yes).toMatchObject({ yes: ["DE"], no: [] });
    expect(setAnswer(yes, "DE", "no")).toMatchObject({ yes: [], no: ["DE"] });
  });

  it("ticks and unticks several at once", () => {
    const ticked = tickCountries(answers({ no: ["FR"] }), ["FR", "IE"], true);
    expect(ticked).toMatchObject({ yes: ["FR", "IE"], no: [] });
    expect(tickCountries(ticked, ["FR"], false)).toMatchObject({ yes: ["IE"], no: [] });
  });

  it("adds a country to answer, the EU as a yes, and refuses a name it doesn't know", () => {
    expect(addCountryRow(NONE, " Canada ")).toEqual({
      answers: answers({ added: ["CA"] }),
      error: null,
    });
    expect(EU_YES.yes).toHaveLength(31);
    expect(addCountryRow(NONE, "Narnia")).toEqual({
      answers: NONE,
      error: "We don't know that country. Pick one from the list.",
    });
    expect(addCountryRow(NONE, "  ")).toEqual({ answers: NONE, error: null });
    // One that is there already stays as it was answered.
    const no = answers({ no: ["CA"] });
    expect(addCountryRow(no, "Canada").answers).toMatchObject({ yes: [], no: ["CA"] });
  });
});

describe("a country typed in a region's box", () => {
  it("is ticked when the region has it, and refused when it doesn't", () => {
    const dach = ["AT", "CH", "DE"];
    expect(tickTyped(NONE, dach, " austria ")).toEqual({
      answers: answers({ yes: ["AT"] }),
      error: null,
    });
    expect(tickTyped(NONE, dach, "EU").answers.yes.sort()).toEqual(dach);
    expect(tickTyped(NONE, dach, "Canada")).toEqual({
      answers: NONE,
      error: "Canada isn't in this list.",
    });
    expect(tickTyped(NONE, dach, "Narnia").error).toMatch(/^We don't know that country/);
    expect(tickTyped(NONE, dach, " ")).toEqual({ answers: NONE, error: null });
  });
});

describe("the answers a saved profile opens with", () => {
  const profile = (location: object, places: string[] = []) =>
    ({
      location: { country: "India", visa_status: "", ...location },
      matching: { preferred_locations: places },
    }) as unknown as Profile;

  it("are the saved ones", () => {
    const saved = { work_countries: ["IN"], sponsor_countries: ["DE"], visa_status: "US citizen" };
    expect(openAnswers(profile(saved, ["berlin", "paris"]))).toEqual(
      answers({ yes: ["IN"], no: ["DE"] }),
    );
  });

  it("are what an older profile counts as today", () => {
    const india = answers({ yes: ["IN"], no: ["DE"] });
    expect(openAnswers(profile({ work_countries: ["IN"] }, ["berlin"]))).toEqual(india);
    expect(openAnswers(profile({ visa_status: "Indian citizen" }, ["berlin"]))).toEqual(india);
    // It says nothing about India, so that row is blank.
    const h1b = profile({ visa_status: "Need an H-1B to work in the US" });
    expect(openAnswers(h1b)).toEqual(answers({ no: ["US"] }));
    expect(openAnswers(profile({ visa_status: "Need visa sponsorship" }))).toEqual(
      answers({ no: ["IN"] }),
    );
  });

  it("are blank when nothing is known, or a whole region needs a visa", () => {
    expect(openAnswers(profile({}, ["berlin"]))).toEqual(NONE);
    expect(openAnswers(profile({ visa_status: "Ask me" }, ["berlin"]))).toEqual(NONE);
    expect(openAnswers(null)).toEqual(NONE);
    const europe = profile({ visa_status: "Need a visa to work in Europe" });
    expect(openAnswers(europe).no.length).toBeLessThan(4);
  });

  it("give the same work rights once saved, for every older profile", () => {
    const locations = [
      { work_countries: ["IN"] },
      { visa_status: "Indian citizen" },
      { visa_status: "German citizen" },
      { visa_status: "Need an H-1B to work in the US" },
      { visa_status: "Need visa sponsorship" },
      { visa_status: "Indian citizen", work_countries: ["DE", "CA"] },
      { country: "United States", visa_status: "H-1B" },
      { country: "United States", visa_status: "Green card holder" },
      { country: "France", visa_status: "EU citizen" },
      { country: "Puerto Rico", visa_status: "US citizen" },
      // The need is inside a picked region, and home isn't said.
      { visa_status: "Need sponsorship in the UK" },
      { country: "Puerto Rico", visa_status: "Need sponsorship in the UK" },
      { visa_status: "Indian citizen, need sponsorship in Germany" },
    ];
    for (const location of locations) {
      for (const places of [[], ["berlin"], ["europe"], ["europe", "austin"], ["dach", "pune"]]) {
        const old = profile(location, places);
        const rows = answerRows(openAnswers(old), {
          country: old.location.country,
          places,
        });
        const saved = answersToSave(rows);
        const now = workRights(profile({ ...location, visa_status: "", ...saved }, places));
        const before = workRights(old);
        const what = JSON.stringify([location, places]);
        expect([...now.countries].sort(), what).toEqual([...before.countries].sort());
        expect(now.known, what).toBe(before.known);
        // A territory and its country are one answer.
        expect((now.unsaid ?? []).map(ownCountry), what).toEqual(
          (before.unsaid ?? []).map(ownCountry),
        );
      }
    }
  });
});

describe("what a save sends", () => {
  const sent = (some: Partial<Answers>, where: Where) =>
    answersToSave(answerRows(answers(some), where));

  it("is the yes and the no countries, without a region's unticked ones or a blank row", () => {
    const where = inIndia("berlin", "paris", "europe");
    expect(sent({ yes: ["IN", "IE"], no: ["DE"] }, where)).toEqual({
      work_countries: ["IN", "IE"],
      sponsor_countries: ["DE"],
    });
    expect(sent({ no: ["DE"] }, inIndia("berlin"))).toEqual({
      work_countries: [],
      sponsor_countries: ["DE"],
    });
  });

  it("is nothing when no row has an answer", () => {
    expect(sent({}, inIndia("berlin", "europe"))).toBeNull();
    expect(sent({ added: ["CA"] }, inIndia())).toBeNull();
  });

  it("holds the whole EU/EEA, its own rows included", () => {
    expect(answersToSave(answerRows(EU_YES, inIndia("berlin")))?.work_countries).toHaveLength(31);
  });
});

describe("the answers as a sentence", () => {
  const said = (some: Partial<Answers>, where: Where) =>
    answersText(answerRows(answers(some), where));

  it("names each group that has any", () => {
    const where = inIndia("berlin", "paris", "europe");
    expect(said({ yes: ["IN", "IE"], no: ["DE"] }, where)).toBe(
      "Yes: India, Ireland. No: Germany. Not answered: France.",
    );
    expect(said({}, inIndia())).toBe("Not answered: India.");
    expect(answersText([])).toBe("Not set");
  });

  it("names the whole EU/EEA, or the whole of a region, as one", () => {
    expect(said(EU_YES, { country: "", places: [] })).toBe(`Yes: ${EEA}.`);
    expect(said({ yes: ["IN", ...EU_YES.yes] }, inIndia("europe"))).toBe(`Yes: India, ${EEA}.`);
    expect(said({ yes: ["AT", "CH", "DE"] }, { country: "", places: ["dach"] })).toBe(
      "Yes: all of DACH.",
    );
  });
});

describe("placeLabel", () => {
  it.each([
    ["berlin", "Berlin"],
    ["rio de janeiro", "Rio de Janeiro"],
    ["austin, tx", "Austin, TX"],
    ["dach", "DACH"],
    ["eu", "EU"],
    ["europe", "Europe"],
    ["münchen", "München"],
    ["São Paulo", "São Paulo"],
  ])("writes %s as %s", (stored, shown) => {
    expect(placeLabel(stored)).toBe(shown);
  });
});

describe("the module stays out of the judge", () => {
  it("never imports eligibility.ts, so the judge isn't in the browser's bundles", () => {
    const source = readFileSync(new URL("../web/lib/right-to-work.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/from "[^"]*\/eligibility(?:\.js)?"/);
  });
});
