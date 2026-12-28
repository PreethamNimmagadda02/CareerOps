import { describe, expect, it } from "vitest";

import {
  avoidWords,
  levelsToAvoid,
  placesOnly,
  plainAddress,
  withHeldTitle,
  withStatedSetup,
  workSetup,
} from "../web/lib/resume-preferences.ts";

describe("withHeldTitle", () => {
  it.each([
    [["Backend Engineer", "Backend Developer"], "Software Engineer", "Software Engineer"],
    [["Backend Developer"], "Senior Software Engineer II, Payments", "Software Engineer"],
    [["Product Manager"], "Growth Manager", "Growth Manager"],
  ])("%j, held %s: adds it without its level", (titles, held, added) => {
    expect(withHeldTitle(titles, held)).toEqual([...titles, added]);
  });

  it.each([
    [["Data Analyst"], "Maths Teacher"],
    [["Data Analyst"], "Software Engineer"],
    [["Software Engineer"], "Software Development Intern"],
    [["Front-End Engineer"], "Senior Frontend Engineer"],
    [["Software Engineer"], "Engineer"],
    [["Software Engineer"], undefined],
    [[], "Software Engineer"],
  ])("%j, held %s: stays as it is", (titles, held) => {
    expect(withHeldTitle(titles, held)).toEqual(titles);
  });
});

describe("levelsToAvoid", () => {
  const engineer = ["Backend Engineer"];

  it.each([
    [0.5, ["senior", "lead", "staff", "fellow", "manager"], ["intern", "junior", "graduate"]],
    // One level up stays, as a stretch.
    [2, ["intern", "senior", "staff", "director"], ["junior", "graduate"]],
    [4, ["intern", "junior", "staff", "principal", "vp"], ["senior", "lead"]],
    [6, ["junior", "fellow", "head of"], ["senior", "staff", "principal", "lead"]],
    [12, ["junior", "intern", "manager"], ["senior", "staff", "principal", "fellow"]],
  ])("%s years", (years, out, kept) => {
    const words = levelsToAvoid(years, engineer);
    expect(words).toEqual(expect.arrayContaining(out));
    for (const word of kept) expect(words).not.toContain(word);
  });

  it("keeps management for someone who leads people", () => {
    expect(levelsToAvoid(12, ["Engineering Manager"])).not.toContain("manager");
    expect(levelsToAvoid(12, ["Head of Sales"])).not.toContain("director");
  });

  it("leaves nothing out without readable dates", () => {
    expect(levelsToAvoid(null, engineer)).toEqual([]);
  });

  it("replaces the AI's level words and keeps its kinds of work", () => {
    const words = avoidWords(["Senior", "sales", "junior", "recruiter"], 6, engineer);
    expect(words).toEqual(expect.arrayContaining(["sales", "recruiter", "junior"]));
    expect(words).not.toContain("Senior");
  });
});

describe("workSetup", () => {
  it.each([
    ["Remote only", "remote"],
    ["Only open to remote roles", "remote"],
    ["Fully remote roles only", "remote"],
    ["Nur Homeoffice", "remote"],
    ["Solo remoto", "remote"],
    ["No remote work", "on_site"],
    ["Hybrid or on-site only", "on_site"],
    ["Not interested in remote roles", "on_site"],
    ["Keine Remote-Arbeit", "on_site"],
    ["vor Ort oder hybrid in Berlin, keine reine Remote-Arbeit", "on_site"],
    ["Hybrid in Leeds, no purely remote roles", "on_site"],
    ["Remote, hybrid or on site", "either"],
    ["Open to relocating to Berlin", "either"],
    ["No preference between remote and office", "either"],
    ["", "either"],
    [undefined, "either"],
  ])("%s: %s", (text, setup) => {
    expect(workSetup(text)).toBe(setup);
  });
});

describe("withStatedSetup", () => {
  const german =
    "Produktdesignerin mit 7 Jahren Erfahrung. Ich suche eine Stelle vor Ort oder hybrid in Berlin, keine reine Remote-Arbeit. 75.000 € im Jahr.";

  it.each([
    ["Remote or on site", german, "On site or hybrid only"],
    ["", "I only take remote roles.", "Remote only"],
    [
      "Remote or on site; Open to relocating to Lisbon",
      "Remote work only.",
      "Remote only; Open to relocating to Lisbon",
    ],
  ])("%j is settled by the summary", (flexibility, summary, settled) => {
    expect(withStatedSetup(flexibility, summary)).toBe(settled);
  });

  it.each([
    // The AI settled it already.
    ["Remote only", german],
    // About where they worked, or no refusal at all.
    ["", "Led support for remote-only companies."],
    ["Remote or on site", "Open to remote work, or on site in Pune."],
    ["", "Not only remote roles: I like an office too."],
    ["", ""],
  ])("%j stays with %j", (flexibility, summary) => {
    expect(withStatedSetup(flexibility, summary)).toBe(flexibility);
  });
});

describe("placesOnly", () => {
  it.each([
    ["Dubai or Abu Dhabi, United Arab Emirates", ["Dubai", "Abu Dhabi", "United Arab Emirates"]],
    ["Looking for roles in Berlin", ["Berlin"]],
    ["Remote; Paris", ["Paris"]],
    ["Works from the Berlin office", []],
    ["Remote or hybrid", []],
    ["", []],
    [undefined, []],
  ])("%s", (text, places) => {
    expect(placesOnly(text)).toEqual(places);
  });
});

describe("plainAddress", () => {
  it("writes brackets as commas and look-alike letters as plain ones", () => {
    expect(plainAddress("東京都, ⽇本（Tokyo, Japan）")).toBe("東京都, 日本, Tokyo, Japan");
    expect(plainAddress(" Berlin ")).toBe("Berlin");
    expect(plainAddress(undefined)).toBeUndefined();
  });
});
