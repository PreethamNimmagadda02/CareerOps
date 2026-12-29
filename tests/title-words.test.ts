import { describe, expect, it } from "vitest";

import { unicodeWordPattern } from "../src/lib/geo/fold.js";
import {
  namesOtherWork,
  namesWorkAlone,
  sameNouns,
  splitTitle,
  titleCountries,
  titleLanguages,
  titleText,
} from "../src/lib/title-words.js";

describe("splitTitle", () => {
  it.each([
    ["Machine Learning Engineer", { domain: "machine learning", noun: "engineer" }],
    ["Staff Backend Engineer", { domain: "backend", noun: "engineer" }],
    ["Tech Lead", { domain: "tech", noun: "lead" }],
    ["Ingénieur logiciel", {}],
    ["", {}],
  ])("%s", (title, parts) => {
    expect(splitTitle(title)).toEqual(parts);
  });
});

describe("titleText", () => {
  it.each([
    ["Front-End Engineer", "frontend engineer"],
    ["Sr. Full Stack Developer", "senior fullstack developer"],
    ["Sr.Staff Engineer", "senior staff engineer"],
    ["Jr.Developer", "junior developer"],
    ["Site Reliability Engineer", "sre"],
    ["Machine Learning Scientist", "ml scientist"],
    ["Quality Assurance Lead", "qa lead"],
    // A building full of servers, not a job with data.
    ["Data Center Engineer", "datacenter engineer"],
    // The chip, and the security operations centre.
    ["SoC Design Engineer", "system-on-chip design engineer"],
    ["SOC Analyst", "soc analyst"],
  ])("writes %s as %s", (title, text) => {
    expect(titleText(title)).toBe(text);
  });
});

describe("nouns", () => {
  it("knows the ones that name one job, and leaves the rest alone", () => {
    expect(sameNouns("developer")).toContain("engineer");
    expect(sameNouns("scientist")).toContain("researcher");
    expect(sameNouns("manager")).toEqual(["manager"]);
  });

  it.each([
    ["software engineering, backend", true],
    ["engineering manager", false],
    ["head of engineering", false],
    ["software engineer", false],
  ])("%s names the work and nobody: %s", (title, alone) => {
    expect(namesWorkAlone(title)).toBe(alone);
  });
});

describe("namesOtherWork", () => {
  const other = (title: string, wanted: string) => {
    const { domain = "", noun = "" } = splitTitle(wanted);
    return namesOtherWork(
      titleText(title),
      unicodeWordPattern([titleText(domain)]),
      unicodeWordPattern(sameNouns(noun)),
    );
  };

  it.each([
    ["Product Marketing Manager", "Product Manager"],
    ["Technical Product Operations Manager", "Product Manager"],
    ["Manager, Product Design", "Product Manager"],
    ["Marketing Manager, Product", "Product Manager"],
    ["Senior Account Based Marketing Manager", "Account Manager"],
    ["Manager, Account Executives - Startups", "Account Manager"],
    ["Manager, Applied AI Architects", "AI Manager"],
    ["Software Sales Engineer", "Software Engineer"],
    ["Materials Engineer, Design Allowables & Materials Data", "Data Engineer"],
    ["Data Hall Design Engineer", "Data Engineer"],
  ])("%s isn't a job for a %s", (title, wanted) => {
    expect(other(title, wanted)).toBe(true);
  });

  it.each([
    ["Product Growth Manager", "Product Manager"],
    ["Senior Manager, Product", "Product Manager"],
    ["Manager, Revenue Operations", "Operations Manager"],
    ["Senior Manager, Software Engineering", "Engineering Manager"],
    ["Software Development Engineer", "Software Engineer"],
    ["Software Engineer II, Backend", "Backend Engineer"],
    ["Backend Platform Engineer", "Backend Engineer"],
    ["Machine Learning Operations Engineer", "Machine Learning Engineer"],
  ])("%s may be one for a %s", (title, wanted) => {
    expect(other(title, wanted)).toBe(false);
  });
});

describe("titleLanguages", () => {
  it.each([
    ["Account Executive (German speaking)", ["de"]],
    ["BDR - French", ["fr"]],
    ["Customer Success Manager, Spanish/Portuguese", ["es", "pt"]],
    ["Bilingual Japanese Support Specialist", ["ja"]],
    // English is on every posting, and a market isn't a language asked for.
    ["Teacher (English)", []],
    ["Spanish Market Insights Analyst", []],
    ["Go Engineer", []],
    ["Software Engineer", []],
  ])("%s", (title, codes) => {
    expect(titleLanguages(title).sort()).toEqual(codes);
  });
});

describe("titleCountries", () => {
  it.each([
    ["Account Executive - USA (Chicago)", ["US"]],
    ["Engineer (Remote, Germany)", ["DE"]],
    ["Engineer (UK or Ireland)", ["GB", "IE"]],
    // The state and the country share a name.
    ["Sales Manager - Georgia", ["GE", "US"]],
    // Cities, states and sides of a place, as boards write sales territories.
    ["Senior Majors Account Executive - Minnesota", ["US"]],
    ["Senior Named Account Executive, Austin/San Antonio", ["US"]],
    ["Territory Account Executive, Montreal", ["CA"]],
    ["Presales Customer Engineer (based in Brisbane)", ["AU"]],
    ["Senior Account Executive, SLED (IL/MO)", ["US"]],
    ["Senior Account Executive, SLED (PacNW)", ["US"]],
    ["Account Executive - North Eastern USA", ["US"]],
    ["Customer Engineer (Pre-sales), South China", ["CN"]],
    ["Marketing Manager, ANZ", ["AU", "NZ"]],
    ["Account Executive - South Africa", ["ZA"]],
    ["Account Executive - North Carolina", ["US"]],
  ])("%s", (title, codes) => {
    expect(titleCountries(title)?.sort()).toEqual(codes);
  });

  it("reads a region as every country in it", () => {
    expect(titleCountries("Engineer (EMEA)")).toEqual(expect.arrayContaining(["DE", "AE", "ZA"]));
    expect(titleCountries("Engineer (EMEA)")).not.toContain("US");
  });

  it.each([
    "Software Engineer",
    "Engineer (PT time zone)",
    "Engineer, Payments",
    "IT Manager",
    "Engineer, AI/ML",
    "Software Engineer, Mobile",
    "Account Executive - Central",
  ])("%s names none", (title) => {
    expect(titleCountries(title)).toBeNull();
  });
});
