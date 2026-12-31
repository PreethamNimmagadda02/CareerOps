import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import type { Profile } from "../src/lib/profile-store.js";
import { ownCountry } from "../src/lib/picked-places.js";
import { askedCountries, workRights } from "../src/lib/work-rights.js";
import {
  type AnswerRow,
  type Answers,
  answerRows,
  answersToSave,
  openAnswers,
  placeLabel,
  removeAnswers,
  removePlaces,
  rowAnswer,
  setAnswer,
  tickCountries,
  tickTyped,
} from "../web/lib/right-to-work.ts";
import { eeaCodes } from "../web/lib/work-rights-options.ts";

const NONE: Answers = { yes: [], no: [] };
const answers = (some: Partial<Answers>): Answers => ({ ...NONE, ...some });
const EEA = "All EU/EEA countries and Switzerland";
/** Yes for the 31, as the shortcut answers them. */
const EU_YES = answers({ yes: [...eeaCodes()] });

const countryRow = (rows: AnswerRow[], code: string) => {
  const row = rows.find((each) => each.kind === "country" && each.code === code);
  return row?.kind === "country" ? row : undefined;
};
const regionRow = (rows: AnswerRow[]) => {
  const row = rows.find((each) => each.kind === "region");
  if (row?.kind !== "region") throw new Error("no region row");
  return row;
};
/** Every place a row shows, by the row's kind and name. */
const chips = (rows: AnswerRow[]) =>
  rows.map((row) => [
    row.kind === "country" ? row.code : row.kind === "region" ? row.name : row.kind,
    row.kind === "eea" ? [] : row.places.map(({ label }) => label),
  ]);

describe("the rows of the question", () => {
  it("are one per picked country with its places, then the regions with what is ticked in them", () => {
    const rows = answerRows(answers({ yes: ["IN", "IE"], no: ["DE"] }), [
      "bengaluru",
      "berlin",
      "europe",
      "hyderabad",
    ]);
    expect(rows.slice(0, 2)).toEqual([
      {
        kind: "country",
        code: "IN",
        label: "India",
        places: [
          { key: "bengaluru", label: "Bengaluru" },
          { key: "hyderabad", label: "Hyderabad" },
        ],
        within: null,
        answer: "yes",
      },
      {
        kind: "country",
        code: "DE",
        label: "Germany",
        places: [{ key: "berlin", label: "Berlin" }],
        within: null,
        answer: "no",
      },
    ]);
    expect(rows).toHaveLength(3);
    const europe = regionRow(rows);
    expect(europe).toMatchObject({
      name: "europe",
      places: [{ key: "europe", label: "Europe" }],
      ticked: ["IE"],
    });
    expect(europe.members).not.toContain("DE");
    expect(europe.members).toHaveLength(57);
  });

  it("call a country picked itself Anywhere, and by its name beside a city, which narrows it", () => {
    expect(chips(answerRows(NONE, ["germany"]))).toEqual([["DE", ["Anywhere"]]]);
    expect(chips(answerRows(NONE, ["germany", "berlin"]))).toEqual([["DE", ["Germany", "Berlin"]]]);
  });

  it("leave the country out of a city's name in its own row, and nothing else", () => {
    expect(chips(answerRows(NONE, ["Toronto, Canada", "austin, tx", "paris, france"]))).toEqual([
      ["CA", ["Toronto"]],
      ["US", ["Austin, TX"]],
      ["FR", ["Paris"]],
    ]);
  });

  it("show every place picked, one no table knows and a region's second name too", () => {
    expect(chips(answerRows(NONE, ["atlantis", "eu", "berlin", "european union"]))).toEqual([
      ["DE", ["Berlin"]],
      ["eu", ["EU", "European Union"]],
      ["places", ["Atlantis"]],
    ]);
    // Every country of this region has a row of its own, and its chip still needs a place.
    const dach = answerRows(NONE, ["dach", "berlin", "vienna", "zurich"]);
    expect(chips(dach).at(-1)).toEqual(["places", ["DACH"]]);
  });

  it("offer the shortcut a region holds: the EU/EEA, all of a small one, or none", () => {
    const shortcut = (region: string) => regionRow(answerRows(NONE, [region])).shortcut;
    expect(shortcut("europe")).toMatchObject({ label: EEA });
    expect(shortcut("europe")?.codes).toHaveLength(31);
    expect(shortcut("dach")).toEqual({ label: "All of them", codes: ["AT", "CH", "DE"] });
    expect(shortcut("eu")).toMatchObject({ label: "All of them" });
    expect(shortcut("apac")).toBeNull();
    // A country with a row of its own is answered there.
    const beside = regionRow(answerRows(NONE, ["europe", "berlin"])).shortcut;
    expect(beside).toMatchObject({ label: EEA });
    expect(beside?.codes).not.toContain("DE");
  });

  it("show a saved answer for a country nothing picked is in, and let it be removed", () => {
    const saved = answers({ yes: ["CA"], no: ["US"] });
    const rows = answerRows(saved, ["pune"]);
    expect(rows.map((row) => row.kind === "country" && [row.code, row.answer])).toEqual([
      ["IN", null],
      ["CA", "yes"],
      ["US", "no"],
    ]);
    expect(countryRow(rows, "CA")).toMatchObject({ places: [], within: null });
    expect(answerRows(removeAnswers(saved, ["CA"]), ["pune"])).toHaveLength(2);
  });

  it("show the whole EU/EEA as one row, for the countries without one of their own", () => {
    const rows = answerRows(EU_YES, ["berlin"]);
    expect(countryRow(rows, "DE")).toMatchObject({ answer: "yes" });
    const last = rows.at(-1);
    if (last?.kind !== "eea") throw new Error("no EU/EEA row");
    expect(last.label).toBe(EEA);
    expect(last.codes).toHaveLength(30);
    // One of them taken away, and the rest are named again.
    const less = removeAnswers(EU_YES, ["SE"]);
    expect(answerRows(less, []).some((row) => row.kind === "eea")).toBe(false);
  });

  it("show a No inside a picked region too, and say which", () => {
    const rows = answerRows(answers({ no: ["FR"] }), ["europe"]);
    expect(countryRow(rows, "FR")).toMatchObject({ answer: "no", places: [], within: "Europe" });
    expect(regionRow(rows).members).not.toContain("FR");
    expect(answersToSave(rows)).toEqual({ work_countries: [], sponsor_countries: ["FR"] });
    const cleared = answerRows(removeAnswers(answers({ no: ["FR"] }), ["FR"]), ["europe"]);
    expect(countryRow(cleared, "FR")).toBeUndefined();
    expect(regionRow(cleared).members).toContain("FR");
  });

  it("ask about the picked countries the checks count as asked", () => {
    const places = ["berlin", "austin", "europe"];
    const asked = answerRows(NONE, places).flatMap((row) =>
      row.kind === "country" ? [row.code] : [],
    );
    expect(asked).toEqual(askedCountries("", places));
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
});

describe("removing a place", () => {
  it("takes its country's answer along once no other place is in it", () => {
    const both = answers({ yes: ["IN"], no: ["DE", "US"] });
    expect(removePlaces(both, ["berlin", "munich", "pune"], ["berlin"])).toEqual({
      places: ["munich", "pune"],
      answers: both,
    });
    // The answer for the US was there without a place, and stays.
    expect(removePlaces(both, ["munich", "pune"], ["munich"])).toEqual({
      places: ["pune"],
      answers: answers({ yes: ["IN"], no: ["US"] }),
    });
  });

  it("keeps a Yes a picked region still shows, and lets a No go: not ticked says the same", () => {
    const places = ["berlin", "paris", "europe"];
    const said = answers({ yes: ["DE", "IE"], no: ["FR", "SE"] });
    expect(removePlaces(said, places, ["berlin"]).answers).toEqual(said);
    expect(removePlaces(said, places, ["paris"]).answers).toEqual(
      answers({ yes: ["DE", "IE"], no: ["SE"] }),
    );
  });

  it("takes a region's ticks along, but not those of a country picked by itself", () => {
    const said = answers({ yes: ["DE", "IE", "CA"], no: ["SE"] });
    expect(removePlaces(said, ["berlin", "europe"], ["europe"])).toEqual({
      places: ["berlin"],
      answers: answers({ yes: ["DE", "CA"] }),
    });
    // The EU is still picked, and Ireland is in it.
    expect(removePlaces(said, ["eu", "europe"], ["europe"]).answers.yes).toEqual([
      "DE",
      "IE",
      "CA",
    ]);
  });

  it("leaves the answers that had no place when the form opened", () => {
    // Europe added to a German citizen's search in Austin, then taken back.
    expect(removePlaces(EU_YES, ["austin", "europe"], ["europe"], [...eeaCodes()]).answers).toEqual(
      EU_YES,
    );
    const said = answers({ yes: ["CA", "DE", "IE"], no: ["US"] });
    expect(removePlaces(said, ["berlin", "austin"], ["berlin"], ["DE", "US"]).answers).toEqual(
      said,
    );
    // Ireland was ticked in Europe since.
    expect(removePlaces(said, ["europe"], ["europe"], ["DE", "CA", "US"]).answers).toEqual(
      answers({ yes: ["CA", "DE"], no: ["US"] }),
    );
  });

  it("only goes itself when no table knows its country", () => {
    const said = answers({ yes: ["IN"] });
    expect(removePlaces(said, ["atlantis", "pune"], ["atlantis"])).toEqual({
      places: ["pune"],
      answers: said,
    });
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
        const rows = answerRows(openAnswers(old), places);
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
  const sent = (some: Partial<Answers>, ...places: string[]) =>
    answersToSave(answerRows(answers(some), places));

  it("is the yes and the no countries, without a region's unticked ones or a blank row", () => {
    const places = ["pune", "berlin", "paris", "europe"];
    expect(sent({ yes: ["IN", "IE"], no: ["DE"] }, ...places)).toEqual({
      work_countries: ["IN", "IE"],
      sponsor_countries: ["DE"],
    });
    expect(sent({ no: ["DE"] }, "berlin")).toEqual({
      work_countries: [],
      sponsor_countries: ["DE"],
    });
  });

  it("is nothing when no row has an answer", () => {
    expect(sent({}, "berlin", "europe")).toBeNull();
    expect(sent({})).toBeNull();
  });

  it("holds the whole EU/EEA, its own rows included", () => {
    expect(answersToSave(answerRows(EU_YES, ["berlin"]))?.work_countries).toHaveLength(31);
  });
});

describe("a row's answer in words", () => {
  const said = (some: Partial<Answers>, ...places: string[]) =>
    answerRows(answers(some), places).map(rowAnswer);

  it("says whether a sponsor is needed, or that it isn't answered", () => {
    expect(said({ yes: ["IN"], no: ["DE"] }, "pune", "berlin", "paris")).toEqual([
      "No visa sponsor needed",
      "Needs a visa sponsor",
      "Not answered",
    ]);
    expect(said({ yes: ["IE", "FR"] }, "europe")).toEqual([
      "No visa sponsor needed in France and Ireland",
    ]);
    expect(said({}, "europe", "atlantis")).toEqual(["Not answered", null]);
  });

  it("names the whole EU/EEA, or the whole of a region, as one", () => {
    expect(said(EU_YES)).toEqual(["No visa sponsor needed"]);
    expect(said(EU_YES, "europe")).toEqual([
      "No visa sponsor needed in all EU/EEA countries and Switzerland",
    ]);
    expect(said({ yes: ["AT", "CH", "DE"] }, "dach")).toEqual([
      "No visa sponsor needed in all of DACH",
    ]);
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
