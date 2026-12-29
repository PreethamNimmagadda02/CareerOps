import { describe, expect, it } from "vitest";

import { validTimeZone } from "../src/lib/dates.js";
import { isCurrencyCode } from "../src/lib/geo/locale-data.js";
import { engineeringMatch, locationMatch } from "../src/lib/matching.js";
import { workRights } from "../src/lib/work-rights.js";
import { buildMatchingPrefs } from "../web/lib/matching-defaults.ts";
import {
  countryList,
  currenciesFor,
  currencyList,
  EEA_SHORTCUT,
  languageList,
  visaList,
  workCountryList,
  yearList,
} from "../web/lib/options/built-in.ts";
import {
  COMMON_SKILLS,
  SKILL_CATEGORIES,
  SKILL_GROUPS,
  WELL_KNOWN_EMPLOYERS,
} from "../web/lib/options/common.ts";
import { isListName, searchList, searchSkills, type ListName } from "../web/lib/options/lists.ts";
import {
  findOptions,
  isOption,
  MAX_SHOWN,
  searchKey,
  type Option,
} from "../web/lib/options/match.ts";
import { allPlaces, findPlaces } from "../web/lib/options/places.ts";
import { readSkillGroup, skillGroupOf } from "../web/lib/options/skill-headings.ts";
import { avoidOptions, titleOptions } from "../web/lib/options/title-search.ts";
import { COMMON_TITLES, TO_AVOID } from "../web/lib/options/titles.ts";
import { findZones } from "../web/lib/options/zones.ts";
import { withTyped } from "../web/lib/typed-chips.ts";
import { addCountry, addLanguage } from "../web/lib/work-rights-options.ts";

const values = (options: readonly Option[]) => options.map(({ value }) => value);
const first = (options: readonly Option[]) => options[0]?.value;

describe("finding an option by what is typed", () => {
  const list: Option[] = [
    { value: "São Paulo" },
    { value: "C" },
    { value: "C++" },
    { value: "C#" },
    { value: "Node.js", also: "NodeJS|Node" },
    { value: "Kubernetes", also: "k8s" },
    { value: "Machine Learning", detail: "Data and AI", also: "ML" },
  ];

  it("ignores case, accents and punctuation", () => {
    expect(first(findOptions(list, "sao pau"))).toBe("São Paulo");
    expect(first(findOptions(list, "SÃO"))).toBe("São Paulo");
    expect(first(findOptions(list, "node js"))).toBe("Node.js");
  });

  it("keeps + and #, so C, C++ and C# are three things", () => {
    expect(searchKey("C++")).not.toBe(searchKey("C"));
    expect(first(findOptions(list, "c#"))).toBe("C#");
    expect(first(findOptions(list, "c++"))).toBe("C++");
    expect(first(findOptions(list, "c"))).toBe("C");
  });

  it("finds an option by its other names and by what is shown after it", () => {
    expect(first(findOptions(list, "k8"))).toBe("Kubernetes");
    expect(first(findOptions(list, "ml"))).toBe("Machine Learning");
    expect(values(findOptions(list, "data"))).toEqual(["Machine Learning"]);
  });

  it("puts the name itself before a name that only starts so", () => {
    const names = [{ value: "Java Developer" }, { value: "JavaScript" }, { value: "Java" }];
    expect(values(findOptions(names, "java"))).toEqual(["Java", "Java Developer", "JavaScript"]);
  });

  it("gives the whole list for a blank text, and nothing for punctuation alone", () => {
    expect(findOptions(list, "  ")).toHaveLength(list.length);
    expect(findOptions(list, "…")).toEqual([]);
    expect(findOptions(list, "zzz")).toEqual([]);
  });

  it("knows a text that is an option already", () => {
    expect(isOption({ value: "Pune, India", label: "Pune" }, "pune")).toBe(true);
    expect(isOption({ value: "Pune, India", label: "Pune" }, "PUNE,  india")).toBe(true);
    expect(isOption({ value: "Pune, India" }, "pun")).toBe(false);
    expect(isOption({ value: "Pune, India" }, "")).toBe(false);
  });
});

describe("places", () => {
  const india = { near: "India" };

  it("finds a city as the job matcher reads it best, the user's country first", () => {
    const [hyderabad] = findPlaces("hyd", india);
    expect(hyderabad).toMatchObject({
      value: "Hyderabad, India",
      label: "Hyderabad",
      detail: "Telangana, India",
    });
    expect(first(findPlaces("austin tx"))).toBe("Austin, TX");
    expect(findPlaces("hyd").some(({ detail }) => detail?.endsWith("Pakistan"))).toBe(true);
  });

  it.each([
    ["münchen", "Munich, Germany"],
    ["munchen", "Munich, Germany"],
    ["bombay", "Mumbai, India"],
    ["bangalore", "Bengaluru, India"],
    ["deutschland", "Germany"],
    ["san fran, cal", "San Francisco, CA"],
  ])("finds %s as %s, and Enter takes it", (typed, value) => {
    const [found] = findPlaces(typed);
    expect(found?.value).toBe(value);
    // Its shown name doesn't start with what was typed, so the search says it is meant.
    expect(found?.starts).toBe(true);
  });

  it("doesn't take a word inside a name for the start of it", () => {
    const york = findPlaces("york").find(({ label }) => label === "New York City");
    expect(york).toBeDefined();
    expect(york?.starts).toBeUndefined();
  });

  it("opens on the user's country and its biggest cities, or on every country", () => {
    const home = findPlaces("", india);
    expect(values(home).slice(0, 3)).toEqual(["India", "Mumbai, India", "Delhi, India"]);
    expect(home.every(({ value }) => value.endsWith("India"))).toBe(true);
    const anywhere = findPlaces("");
    expect(anywhere.every(({ detail }) => detail === "Country")).toBe(true);
    expect(values(anywhere)).toContain("Afghanistan");
  });

  it("offers regions and states to look for work in, and only real homes to live in", () => {
    expect(values(findPlaces("europe"))).toContain("Europe");
    expect(values(findPlaces("karnat"))).toContain("Karnataka, India");
    expect(values(findPlaces("europe", { homes: true }))).not.toContain("Europe");
    expect(values(findPlaces("karnat", { homes: true }))).not.toContain("Karnataka, India");
    expect(first(findPlaces("pune", { homes: true, ...india }))).toBe("Pune, India");
  });

  it("keeps a city the matcher takes for another place out of the places to look in", () => {
    const mistaken = allPlaces().filter((place) => "mistaken" in place && place.mistaken);
    expect(mistaken.length).toBeGreaterThan(0);
    for (const { value, label = "" } of mistaken.slice(0, 20)) {
      expect(values(findPlaces(label)), value).not.toContain(value);
      expect(values(findPlaces(label, { homes: true })), value).toContain(value);
    }
  });

  it("never lists more than fits, nor a place twice", () => {
    for (const typed of ["", "a", "san", "new", "st"]) {
      const found = values(findPlaces(typed, india));
      expect(found.length).toBeLessThanOrEqual(MAX_SHOWN);
      expect(new Set(found).size).toBe(found.length);
    }
  });

  it("offers nothing the matcher wouldn't find a job in", () => {
    // The countries, the states, the 400 biggest cities and every 40th of the rest.
    const all = allPlaces().filter(({ kind, mistaken }) => kind !== "region" && !mistaken);
    const cities = all.filter(({ kind }) => kind === "city");
    const sample = [
      ...all.filter(({ kind }) => kind !== "city"),
      ...cities.slice(0, 400),
      ...cities.slice(400).filter((_, i) => i % 40 === 0),
    ];
    expect(sample.length).toBeGreaterThan(1500);
    const missed = sample.filter(({ value, kind }) => {
      const prefs = buildMatchingPrefs({
        titles: ["x"],
        locations: [value],
        setups: ["hybrid", "on_site"],
      });
      const job = kind === "city" ? value : `Smalltown, ${value}`;
      return !locationMatch(job, prefs).preferred;
    });
    expect(values(missed)).toEqual([]);
  });
});

describe("job titles", () => {
  it("lists no common title twice", () => {
    const keys = COMMON_TITLES.map(({ value }) => searchKey(value));
    expect(keys.filter((key, i) => keys.indexOf(key) !== i)).toEqual([]);
    expect(keys.length).toBeGreaterThan(500);
  });

  it("offers only titles that find a job with that title", () => {
    const lost = COMMON_TITLES.filter(({ value }) => {
      const prefs = buildMatchingPrefs({
        titles: [value],
        locations: [],
        setups: ["remote", "hybrid", "on_site"],
      });
      return !engineeringMatch(value, prefs).engineering;
    });
    expect(values(lost)).toEqual([]);
  });

  it("offers only words to avoid that rule a job out", () => {
    const kept = TO_AVOID.filter(({ value }) => {
      const prefs = buildMatchingPrefs({
        titles: ["data engineer"],
        avoid: [value],
        locations: [],
        setups: ["remote", "hybrid", "on_site"],
      });
      return engineeringMatch(`Data Engineer, ${value}`, prefs).engineering;
    });
    expect(values(kept)).toEqual([]);
  });

  it.each([
    ["data eng", "Data Engineer"],
    ["swe", "Software Engineer"],
    ["ml eng", "Machine Learning Engineer"],
    ["sr back", "Senior Backend Engineer"],
    ["jr data sci", "Junior Data Scientist"],
    ["senior soft", "Senior Software Engineer"],
    ["staff", "Staff Software Engineer"],
  ])("finds %s as %s", (typed, title) => {
    expect(first(titleOptions(typed))).toBe(title);
  });

  it("says when the text is the start of a title it doesn't look like", () => {
    expect(titleOptions("sr back")[0]?.starts).toBe(true);
    expect(titleOptions("swe")[0]?.starts).toBe(true);
    // "eng" is a word inside "Software Engineer", and the start of "Engineering Manager".
    expect(first(titleOptions("eng"))).toBe("Engineering Manager");
  });

  it("puts the titles most people hold before the rare ones", () => {
    const found = values(titleOptions("back"));
    expect(found.indexOf("Backend Engineer")).toBe(0);
    expect(found.indexOf("Backend Engineer")).toBeLessThan(found.indexOf("Back Line Cook"));
    expect(values(titleOptions("")).slice(0, 2)).toEqual([
      "Software Engineer",
      "Software Developer",
    ]);
  });

  it("adds titles from today's listings that the lists lack, once", () => {
    const listed = ["Développeur Backend", "Backend Engineer", "Chief Vibes Officer"];
    const found = titleOptions("developpeur", listed);
    expect(found).toContainEqual({ value: "Développeur Backend", detail: "In today's listings" });
    const backend = values(titleOptions("backend eng", listed));
    expect(backend.filter((value) => value === "Backend Engineer")).toHaveLength(1);
    // A blank box lists our own, not whatever was posted today.
    expect(values(titleOptions("", listed))).not.toContain("Chief Vibes Officer");
  });

  it("lists nothing twice, and no more than fits", () => {
    const listed = Array.from({ length: 300 }, (_, i) => `Data Wrangler ${i}`);
    for (const typed of ["", "data", "senior data", "eng", "manager"]) {
      const keys = titleOptions(typed, listed).map(({ value }) => searchKey(value));
      expect(keys.length).toBeLessThanOrEqual(MAX_SHOWN);
      expect(new Set(keys).size).toBe(keys.length);
    }
    // Some of today's always show, however much the lists find.
    expect(
      titleOptions("data", listed).some(({ detail }) => detail === "In today's listings"),
    ).toBe(true);
  });

  it("suggests single words to avoid first, then titles", () => {
    expect(avoidOptions("")).toEqual(TO_AVOID);
    expect(avoidOptions("sen")[0]).toEqual({ value: "Senior", detail: "Seniority" });
    const sales = values(avoidOptions("sales"));
    expect(sales[0]).toBe("Sales");
    expect(sales.length).toBeGreaterThan(1);
    expect(new Set(sales.map(searchKey)).size).toBe(sales.length);
  });
});

describe("the long lists", () => {
  const names: ListName[] = [
    "titles",
    "skills",
    "fields",
    "schools",
    "companies",
    "certificates",
    "issuers",
    "degrees",
    "skill-groups",
  ];

  it.each(names)("%s: opens on its likeliest entries, and never shows too many", (name) => {
    expect(isListName(name)).toBe(true);
    const blank = searchList(name, "");
    expect(blank.length).toBeGreaterThan(5);
    for (const typed of ["", "a", "in", "ma"]) {
      const found = searchList(name, typed);
      expect(found.length).toBeLessThanOrEqual(MAX_SHOWN);
      for (const { value } of found) expect(value.trim()).not.toBe("");
    }
    expect(searchList(name, "…")).toEqual([]);
  });

  it("knows only its own lists", () => {
    for (const name of ["places", "", "__proto__", "constructor", "toString"]) {
      expect(isListName(name), name).toBe(false);
    }
  });

  it.each<[ListName, string, string]>([
    ["skills", "pyth", "Python"],
    ["skills", "c+", "C++"],
    ["skills", "k8", "Kubernetes"],
    ["skills", "js", "JavaScript"],
    ["skills", "react", "React"],
    ["degrees", "btech", "Bachelor of Technology"],
    ["degrees", "mba", "Master of Business Administration"],
    ["fields", "comp sci", "Computer Science"],
    ["schools", "iit bom", "Indian Institute of Technology Bombay"],
    ["companies", "infos", "Infosys"],
    ["companies", "tcs", "Tata Consultancy Services"],
    ["certificates", "aws sol", "AWS Certified Solutions Architect – Associate"],
    ["skill-groups", "lang", "Languages"],
  ])("%s: %s finds %s", (name, typed, value) => {
    expect(first(searchList(name, typed))).toBe(value);
  });

  it("says when the text is the start of another name of the entry", () => {
    expect(searchList("skills", "k8")[0]?.starts).toBe(true);
    expect(searchList("degrees", "btech")[0]?.starts).toBe(true);
    // Its own name starts so, which the box sees for itself.
    expect(searchList("skills", "pyth")[0]?.starts).toBeUndefined();
  });

  it("gives a certificate its issuer, which the form fills in", () => {
    expect(searchList("certificates", "aws sol")[0]?.detail).toBe("Amazon Web Services");
  });

  it("opens the company box on employers everyone knows, each one in the list", () => {
    const blank = values(searchList("companies", ""));
    expect(blank).toEqual(WELL_KNOWN_EMPLOYERS.slice(0, MAX_SHOWN));
    for (const name of WELL_KNOWN_EMPLOYERS) {
      expect(first(searchList("companies", name)), name).toBe(name);
    }
  });

  it("puts the schools of the user's country first", () => {
    const home = searchList("schools", "", "India");
    expect(home.slice(0, 10).every(({ detail }) => detail?.endsWith("India"))).toBe(true);
    expect(searchList("schools", "", "Germany")[0]?.detail).toMatch(/Germany$/);
    // Typed, a school's own name still counts for more than where it is.
    expect(first(searchList("schools", "stanford university", "India"))).toBe(
      "Stanford University",
    );
  });
});

describe("time zones", () => {
  it.each(["bangalore", "bengaluru", "mumbai", "calcutta", "kolkata", "ist", "india"])(
    "%s finds the zone of India",
    (typed) => {
      expect(first(findZones(typed, "India"))).toBe("Asia/Kolkata");
    },
  );

  it("shows the zone's usual name and how far it is from GMT", () => {
    expect(findZones("kolkata")[0]?.detail).toBe("India Standard Time, GMT+5:30");
  });

  it("opens on the zones of the user's country", () => {
    expect(first(findZones("", "India"))).toBe("Asia/Kolkata");
    expect(first(findZones("", "Japan"))).toBe("Asia/Tokyo");
    expect(values(findZones("utc"))).toContain("UTC");
  });

  it("lists only zones a date can be written in", () => {
    for (const typed of ["", "a", "america", "europe", "pacific"]) {
      for (const { value } of findZones(typed)) expect(validTimeZone(value)).toBe(value);
    }
  });
});

describe("the short lists made in the browser", () => {
  it("words every visa status the way the fit check reads it", () => {
    const read = (visa: string) =>
      JSON.stringify(workRights({ location: { visa_status: visa, country: "" } } as never));
    const unknown = read("My dog");
    const options = visaList("IN");
    expect(options.length).toBeGreaterThan(400);
    expect(values(options).filter((value) => read(value) === unknown)).toEqual([]);
  });

  it("starts the visa list with the statuses of the country the user lives in", () => {
    expect(values(visaList("IN")).slice(0, 2)).toEqual([
      "Indian citizen",
      "Permanent resident of India",
    ]);
    expect(first(visaList("NL"))).toBe("Dutch citizen");
    expect(first(visaList(null))).toBe("Need visa sponsorship");
    const all = values(visaList("US"));
    expect(new Set(all).size).toBe(all.length);
  });

  it.each([
    ["h1b", "H-1B visa"],
    ["h-1b", "H-1B visa"],
    ["green", "Green card"],
    ["need", "Need visa sponsorship"],
    ["sponsor", "Need visa sponsorship"],
    ["ilr", "Indefinite Leave to Remain"],
  ])("finds the visa status %s as %s", (typed, value) => {
    expect(first(findOptions(visaList("IN"), typed))).toBe(value);
  });

  it("lists only real currencies, the user's own first", () => {
    for (const { value } of currencyList()) expect(isCurrencyCode(value), value).toBe(true);
    expect(first(currenciesFor("INR"))).toBe("INR");
    expect(first(currenciesFor("JPY"))).toBe("JPY");
    expect(first(currenciesFor(null))).toBe("USD");
    expect(currenciesFor("INR")).toHaveLength(currencyList().length);
  });

  it.each([
    ["rupee", "INR"],
    ["inr", "INR"],
    ["india", "INR"],
    ["dollar", "USD"],
    ["euro", "EUR"],
    ["germany", "EUR"],
    ["pound", "GBP"],
  ])("finds the currency %s as %s", (typed, code) => {
    expect(first(findOptions(currenciesFor(null), typed))).toBe(code);
  });

  it("lists only countries and languages the form can add", () => {
    for (const { value } of workCountryList()) {
      expect(addCountry([], value), value).toMatchObject({ error: null });
      expect(addCountry([], value).codes.length, value).toBeGreaterThan(0);
    }
    expect(addCountry([], EEA_SHORTCUT).codes.length).toBeGreaterThan(25);
    for (const { value } of languageList()) {
      expect(addLanguage([], value), value).toEqual({ languages: [{ name: value }], error: null });
    }
  });

  it.each([
    ["holland", "Netherlands"],
    ["usa", "United States"],
    ["uk", "United Kingdom"],
    ["ind", "India"],
  ])("finds the country %s as %s", (typed, country) => {
    expect(first(findOptions(countryList(), typed))).toBe(country);
  });

  it("finds the EU shortcut among the countries to work in", () => {
    expect(first(findOptions(workCountryList(), "eu"))).toBe(EEA_SHORTCUT);
    expect(values(countryList())).not.toContain(EEA_SHORTCUT);
  });

  it("lists fifty years, this one first", () => {
    const years = values(yearList());
    expect(years).toHaveLength(50);
    expect(years[0]).toBe(String(new Date().getFullYear()));
  });
});

describe("text left in a box of chips when the form is saved", () => {
  it("is added, trimmed", () => {
    expect(withTyped(["Python"], "  Terraform ")).toEqual(["Python", "Terraform"]);
  });

  it("adds nothing for a blank box or a repeat", () => {
    const list = ["Python"];
    expect(withTyped(list, "")).toBe(list);
    expect(withTyped(list, "   ")).toBe(list);
    expect(withTyped(list, undefined)).toBe(list);
    expect(withTyped(list, "python")).toBe(list);
  });
});

describe("the skills a group's heading asks for", () => {
  const under = (heading: string, typed = "", items: string[] = []) =>
    values(searchSkills(typed, readSkillGroup(skillGroupOf(heading, items, isLanguage))));
  const isLanguage = (item: string) => languageList().some(({ value }) => value === item);

  it.each([
    ["Programming Languages", ["Python", "JavaScript"]],
    ["Languages", ["Python", "JavaScript"]],
    ["Frameworks & Libraries", ["React", "Node.js"]],
    ["Front-end Development", ["React", "JavaScript"]],
    ["Backend", ["Node.js", "Python"]],
    ["Databases", ["SQL", "PostgreSQL"]],
    ["Cloud & DevOps", ["AWS", "Microsoft Azure"]],
    ["CI/CD", ["AWS", "Microsoft Azure"]],
    ["Observability", ["AWS", "Microsoft Azure"]],
    ["Cloud & infra", ["AWS", "Microsoft Azure"]],
    ["AI/ML", ["Machine Learning", "Deep Learning"]],
    ["Data & Analytics", ["SQL", "Python"]],
    ["Developer Tools", ["Git", "GitHub"]],
    ["Design Tools", ["Figma", "Sketch"]],
    ["Software Testing", ["Unit Testing", "Test Automation"]],
    ["Soft Skills", ["Communication", "Leadership"]],
    ["Project Management", ["Project Management", "Agile"]],
    ["Accounting", ["Accounting", "Bookkeeping"]],
    ["Clinical Skills", ["Patient Care", "Nursing"]],
    ["Spoken Languages", ["English", "Spanish"]],
    ["Certifications", ["AWS Certified Cloud Practitioner"]],
  ])("%s opens on %j", (heading, expected) => {
    expect(under(heading).slice(0, expected.length)).toEqual(expected);
  });

  it("gives each part of a heading its share, in the heading's order", () => {
    const both = under("Databases and Cloud");
    expect(both[0]).toBe("SQL");
    expect(both).toContain("AWS");
    expect(both.indexOf("PostgreSQL")).toBeLessThan(both.indexOf("AWS"));
    expect(under("Cloud / Databases")[0]).toBe("AWS");
  });

  it("knows every heading the category box suggests but the ones that say nothing", () => {
    const unknown = values(SKILL_CATEGORIES).filter((heading) => skillGroupOf(heading) === "");
    expect(unknown).toEqual(["Core Skills", "Other"]);
  });

  it("opens on one of every kind in turn when nothing says what the group is for", () => {
    const kinds = new Set(COMMON_SKILLS.map(({ detail }) => detail)).size;
    for (const heading of ["", "Core Skills", "Other", "Kenntnisse"]) {
      expect(skillGroupOf(heading)).toBe("");
      const first = searchSkills("", []).slice(0, kinds);
      expect(new Set(first.map(({ detail }) => detail)).size, heading).toBe(kinds);
    }
    // A skill no list knows says nothing either.
    expect(searchSkills("", [], ["Zorbing"])).toEqual(searchSkills("", []));
  });

  it("goes by the skills already in the group when its heading doesn't say", () => {
    const kindsLike = (...items: string[]) =>
      searchSkills("", [], items)
        .slice(0, 5)
        .map(({ detail }) => detail);
    expect(new Set(kindsLike("Prometheus", "grafana", "K8s"))).toEqual(
      new Set(["Cloud and DevOps"]),
    );
    expect(new Set(kindsLike("Patient Care", "Nursing"))).toEqual(new Set(["Health and science"]));
    // The kind with the most comes first, whatever the order they were added in.
    const mixed = searchSkills("", [], ["Python", "PostgreSQL", "MySQL"]);
    expect(mixed[0]?.detail).toBe("Database");
    expect(mixed.map(({ detail }) => detail)).toContain("Programming language");
    expect(searchSkills("s", [], ["PostgreSQL"])[0]?.detail).toBe("Database");
    // What the heading says wins.
    expect(searchSkills("", ["people"], ["Python"])[0]?.value).toBe("Communication");
  });

  it("puts the group's own first as the user types, and still finds the others", () => {
    expect(under("Databases", "s").slice(0, 3)).toEqual(["SQL", "SQLite", "Supabase"]);
    expect(under("Databases", "s")).toContain("Swift");
    expect(under("Databases", "python")[0]).toBe("Python");
    expect(under("Clinical Skills", "epic")[0]).toBe("Epic Systems");
    // What is typed in full still wins over a skill of the group that only starts so.
    expect(under("Cloud", "c")[0]).toBe("C");
  });

  it('reads a bare "Languages" by what is in it', () => {
    expect(under("Languages", "", ["Hindi"])[0]).toBe("English");
    expect(under("Languages", "", ["Go"])[0]).toBe("Python");
    expect(under("Programming Languages", "", ["Hindi"])[0]).toBe("Python");
  });

  it("lists nothing twice and takes no kind it doesn't know", () => {
    for (const heading of ["", ...values(SKILL_CATEGORIES)]) {
      for (const typed of ["", "a", "fren"]) {
        const keys = under(heading, typed).map(searchKey);
        expect(new Set(keys).size, `${heading}/${typed}`).toBe(keys.length);
        expect(keys.length).toBeLessThanOrEqual(MAX_SHOWN);
      }
    }
    expect(readSkillGroup("databases,nope,__proto__,,cloud,databases")).toEqual([
      "databases",
      "cloud",
    ]);
    expect(searchSkills("…", ["databases"])).toEqual([]);
  });

  it("names only skills the list has", () => {
    const named = Object.values(SKILL_GROUPS).flatMap((rows) =>
      rows.flatMap((row) => row.split("; ")),
    );
    for (const name of named.filter((part) => !part.startsWith("@"))) {
      expect(searchList("skills", name)[0]?.value, name).toBe(name);
    }
    const kinds = new Set(named.filter((part) => part.startsWith("@")));
    for (const { detail } of COMMON_SKILLS) expect(kinds, detail).toContain(`@${detail}`);
  });
});
