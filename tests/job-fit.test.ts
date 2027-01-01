import { describe, expect, it } from "vitest";

import type { CV } from "../src/lib/cv-store.js";
import type { JobFacts } from "../src/lib/job-facts.js";
import {
  bestFitFirst,
  type Candidate,
  candidateFrom,
  chosen,
  CHOSEN_FLOOR,
  type Fit,
  type FitJob,
  fitOf,
  LIKELY_FROM,
  periodMonths,
  POSSIBLE_MID,
  skillsIn,
  yearsAsked,
  yearsWorked,
} from "../src/lib/job-fit.js";

const NOW = new Date("2026-12-27T00:00:00Z");

const job = (role: string, period: string) => ({
  company: "Acme",
  role,
  location: "",
  period,
  highlights: [],
});
function cv(items: string[], experience: CV["experience"] = []): CV {
  return { summary: "", skills: [{ category: "Skills", items }], experience };
}

describe("skillsIn", () => {
  it.each([
    [
      "one skill under one name",
      "We run on K8s, Postgres and NodeJS",
      ["kubernetes", "node.js", "postgresql"],
    ],
    [
      "names of several words",
      "Large Language Models on Google Cloud Platform",
      ["google cloud", "large language models"],
    ],
    ["both sides of a slash", "Docker/Terraform", ["docker", "terraform"]],
    ["names with marks", "C++, C# and .NET", [".net", "c#", "c++"]],
    ["a name inside a script without spaces", "熟练使用Python开发", ["python"]],
    [
      "other professions",
      "Payroll and bookkeeping in QuickBooks",
      ["bookkeeping", "payroll", "quickbooks"],
    ],
  ])("reads %s", (_, text, skills) => {
    expect([...skillsIn(text)].sort()).toEqual(skills);
  });

  it.each([
    "We go fast, react to change and excel together",
    "a lean team with some slack and a notion of quality",
    "Series C company, Plan B",
    "wipe it with a rag; iam",
    "Strong communication, teamwork and leadership in an Agile team",
  ])("doesn't read plain words as skills: %s", (text) => {
    expect([...skillsIn(text)]).toEqual([]);
  });

  it("reads a name that is also a word when it has its capital", () => {
    expect([...skillsIn("Go, React and Slack")].sort()).toEqual(["go", "react", "slack"]);
  });
});

describe("yearsAsked", () => {
  it.each([
    ["5+ years of experience with Go", 5],
    ["3-5 years of professional experience", 3],
    ["3 to 5 years’ experience", 3],
    ["at least two (2) years of relevant experience", 2],
    ["8+ years building production systems", 8],
    ["3+ YOE in machine learning", 3],
    ["6+ years of experience in engineering, with 2+ years of experience leading", 6],
    ["Mindestens 4 Jahre Berufserfahrung", 4],
    ["3 ans d'expérience minimum", 3],
    ["Más de 5 años de experiencia", 5],
    ["経験3年以上", 3],
    ["경력 5년 이상", 5],
    ["Опыт работы от 3 лет", 3],
  ])("reads %s", (text, years) => {
    expect(yearsAsked(text)).toBe(years);
  });

  it.each([
    "Join a team with 25 years of experience",
    "We were founded 5 years ago and value experience",
    "You must be at least 18 years old. Experience is a plus",
    "Options vest over 4 years. Experience our culture",
    "Our revenue has tripled over the last 3+ years",
    "A 10-year contract",
    "No experience needed",
    "",
  ])("finds no request in: %s", (text) => {
    expect(yearsAsked(text)).toBeNull();
  });
});

describe("periodMonths", () => {
  const months = (period: string) => {
    const span = periodMonths(period, NOW);
    return span && span.to - span.from;
  };

  it.each([
    ["Mar 2025 - May 2025 (3 mos)", 3],
    ["January 2024 – Present", 36],
    ["01/2024 – 12/2024", 12],
    ["2024-01 - 2024-06", 6],
    ["März 2025 – heute", 22],
    ["janv. 2026 à aujourd'hui", 12],
    ["2024年4月〜現在", 33],
    ["2019 – 2022", 36],
    ["2021", 12],
    ["since 2025", 18],
    ["Dec 2026", 1],
  ])("reads %s", (period, count) => {
    expect(months(period)).toBe(count);
  });

  it.each(["", "Present", "two summers", "Jan 2030 – Dec 2031"])("can't read %j", (period) => {
    expect(months(period)).toBeNull();
  });
});

describe("yearsWorked", () => {
  it("counts jobs held at the same time once", () => {
    const jobs = [job("Engineer", "Jan 2022 - Dec 2023"), job("Consultant", "Jan 2023 - Dec 2024")];
    expect(yearsWorked(jobs, NOW)).toBe(3);
  });

  it("leaves internships out, but not international roles", () => {
    expect(yearsWorked([job("Software Engineering Intern", "Jan 2022 - Dec 2023")], NOW)).toBe(0);
    expect(yearsWorked([job("Praktikant Marketing", "2023")], NOW)).toBe(0);
    expect(yearsWorked([job("International Sales Manager", "2023")], NOW)).toBe(1);
    expect(yearsWorked([job("Early-stage Startup Engineer", "2023")], NOW)).toBe(1);
  });

  it("says it doesn't know when no period can be read", () => {
    expect(yearsWorked([job("Engineer", "a while")], NOW)).toBeNull();
    expect(yearsWorked([], NOW)).toBe(0);
  });
});

const facts = (over: Partial<JobFacts> = {}): JobFacts => ({
  kind: "Backend engineering",
  field: "software",
  level: "mid",
  required: ["Go", "PostgreSQL"],
  preferred: [],
  model: "m",
  ...over,
});
const person = (over: Partial<Candidate> = {}): Candidate => ({
  skills: new Set(["go", "postgresql"]),
  own: [],
  years: 4,
  level: "mid",
  fields: new Set(["software"]),
  ...over,
});
/** A job with facts, asking for `minYears` when given. */
const asks = (over: Partial<JobFacts> = {}, minYears: number | null = null): FitJob => ({
  title: "Engineer",
  facts: facts(over),
  minYears,
});

describe("fitOf", () => {
  it("calls a job without facts possible, mid-list", () => {
    expect(fitOf({ title: "X", facts: null, minYears: null }, person())).toEqual({
      order: POSSIBLE_MID,
      label: "possible",
      reason: null,
    });
  });

  it("calls a same-level job in the person's field with its skills likely", () => {
    const fit = fitOf({ title: "Backend Engineer", facts: facts(), minYears: 3 }, person());
    expect(fit).toEqual({ order: 1, label: "likely", reason: null });
  });

  it("calls a job two steps up unlikely and says why", () => {
    expect(
      fitOf(
        { title: "Staff Engineer", facts: facts({ level: "lead" }), minYears: null },
        person({ level: "junior" }),
      ),
    ).toMatchObject({ label: "unlikely", reason: "a lead role" });
    expect(fitOf(asks({ level: "manager" }), person({ level: "mid" }))).toMatchObject({
      label: "unlikely",
      reason: "a manager role",
    });
  });

  it("does not call a senior person's first team, or a staff role, unlikely: it is one step", () => {
    const senior = person({ level: "senior", years: 8 });
    expect(fitOf(asks({ level: "manager" }), senior).label).not.toBe("unlikely");
    expect(fitOf(asks({ level: "lead" }), senior).label).not.toBe("unlikely");
  });

  it("does not call a job below the person's level unlikely", () => {
    const director = person({ level: "director", years: 14 });
    expect(fitOf(asks({ level: "junior" }), director).label).toBe("possible");
  });

  it("calls a job that asks for far more years unlikely, in the list's words", () => {
    expect(
      fitOf({ title: "Engineer", facts: facts(), minYears: 8 }, person({ years: 3 })),
    ).toMatchObject({ label: "unlikely", reason: "asks for 8+ years, you have about 3" });
  });

  it.each([
    [6, 0.4, "asks for 6+ years, you have less than one"],
    [7, 2.3, "asks for 7+ years, you have about 2.5"],
    [12, 5.6, "asks for 12+ years, you have about 6"],
  ])("rounds the years as the score's reason does: %i asked, %f worked", (asked, years, reason) => {
    expect(fitOf(asks({}, asked), person({ years })).reason).toBe(reason);
  });

  it.each([
    ["three years short", 6, 3],
    ["more than half of what is asked", 8, 4.5],
    ["what is asked", 5, 5],
  ])("does not call a job unlikely when the person has %s", (_, asked, years) => {
    expect(fitOf(asks({}, asked), person({ years })).label).not.toBe("unlikely");
  });

  it("calls another field unlikely and names the kind of work", () => {
    expect(
      fitOf(
        {
          title: "Controller",
          facts: facts({ field: "finance", kind: "Financial control" }),
          minYears: null,
        },
        person(),
      ),
    ).toMatchObject({ label: "unlikely", reason: "a different kind of work: Financial control" });
  });

  it("does not call a neighbouring field a different kind of work", () => {
    const fit = fitOf(asks({ field: "data-ai", kind: "Data engineering" }), person());
    expect(fit.label).toBe("likely");
    // The person's own field still comes first.
    expect(fit.order).toBeLessThan(fitOf(asks(), person()).order);
  });

  it("does not call a job nobody could place a different kind of work", () => {
    expect(fitOf(asks({ field: "other", kind: "Kitchen work" }), person()).label).not.toBe(
      "unlikely",
    );
  });

  it("goes by every field the person has worked in or wants", () => {
    const both = person({ fields: new Set(["software", "finance"]) });
    expect(fitOf(asks({ field: "finance" }), both).label).not.toBe("unlikely");
  });

  it("gives the first reason that applies: the kind of work, then the level, then the years", () => {
    const junior = person({ level: "junior", years: 1 });
    expect(
      fitOf(asks({ field: "legal", kind: "Contract law", level: "lead" }, 10), junior).reason,
    ).toBe("a different kind of work: Contract law");
    expect(fitOf(asks({ level: "lead" }, 10), junior).reason).toBe("a lead role");
    expect(fitOf(asks({ level: "mid" }, 10), junior).reason).toBe(
      "asks for 10+ years, you have about 1",
    );
  });

  it("never says unlikely for lack of information", () => {
    const unknown = person({ years: null, level: null, fields: new Set(), skills: new Set() });
    expect(
      fitOf(
        {
          title: "Controller",
          facts: facts({ field: "finance", level: "director" }),
          minYears: 12,
        },
        unknown,
      ).label,
    ).toBe("possible");
  });

  it("goes by the years the posting was quoted on, not by numbers in its text", () => {
    // The description said "5 years" in passing; no minimum was quoted.
    expect(
      fitOf(
        { title: "Engineer", facts: facts(), minYears: null },
        person({ years: 0.4, level: "junior" }),
      ).label,
    ).not.toBe("unlikely");
  });

  it("does not call a job unlikely for sharing no skill words", () => {
    expect(
      fitOf(
        { title: "Engineer", facts: facts({ required: ["Kotlin", "Ktor"] }), minYears: null },
        person(),
      ).label,
    ).toBe("possible");
  });

  it("counts a skill under any of its names", () => {
    const candidate = person({ skills: skillsIn("PostgreSQL and Kubernetes") });
    expect(fitOf(asks({ required: ["Postgres", "K8s"] }), candidate).order).toBe(1);
    // "Python or Java" is met by either.
    expect(
      fitOf(asks({ required: ["Python or Java"] }), person({ skills: new Set(["java"]) })).order,
    ).toBe(1);
  });

  it("counts a skill the CV names in its own words", () => {
    const filleter = person({ skills: new Set(), own: ["fish filleting"], fields: new Set() });
    const job = asks({
      field: "other",
      kind: "Fish processing",
      required: ["Fish Filleting", "Payroll"],
    });
    expect(fitOf(job, filleter).order).toBeGreaterThan(fitOf(job, { ...filleter, own: [] }).order);
  });

  it("does not hold against anyone a skill the shared list doesn't know", () => {
    const soft = asks({ required: ["Stakeholder management", "Roadmapping"] });
    // As when the posting names no skills at all.
    expect(fitOf(soft, person())).toEqual(fitOf(asks({ required: [] }), person()));
    // One known skill, which the CV has, among unknown ones: all of what can be told is there.
    expect(fitOf(asks({ required: ["Go", "Roadmapping"] }), person()).order).toBe(1);
  });

  it("places a better fit higher", () => {
    const order = (over: Partial<JobFacts>, who: Partial<Candidate> = {}) =>
      fitOf(asks(over), person(who)).order;
    expect(order({})).toBeGreaterThan(order({ required: ["Go", "Kotlin"] }));
    expect(order({ required: ["Go", "Kotlin"] })).toBeGreaterThan(order({ required: ["Kotlin"] }));
    expect(order({})).toBeGreaterThan(order({ level: "senior" }));
    expect(order({ level: "senior" })).toBe(order({ level: "junior" }));
    expect(order({ level: "junior" }, { level: "senior" })).toBeLessThan(
      order({ level: "junior" }),
    );
    expect(order({ level: "intern" }, { level: "lead" })).toBeLessThan(
      order({ level: "junior" }, { level: "senior" }),
    );
  });

  it("keeps every unlikely job below every job that isn't", () => {
    const unlikely = [
      fitOf(asks({ field: "finance" }), person()),
      fitOf(asks({ level: "director" }), person()),
      fitOf(asks({}, 12), person({ years: 2 })),
    ];
    const others = [
      fitOf(asks(), person()),
      fitOf(
        asks({ required: ["Kotlin"], level: "intern", field: "data-ai" }),
        person({ level: "lead" }),
      ),
      fitOf({ title: "X", facts: null, minYears: null }, person()),
    ];
    for (const fit of unlikely) {
      expect(fit.label).toBe("unlikely");
      expect(fit.order).toBeGreaterThanOrEqual(0);
      expect(fit.order).toBeLessThan(0.3);
    }
    for (const fit of others) {
      expect(fit.label).not.toBe("unlikely");
      expect(fit.reason).toBeNull();
      expect(fit.order).toBeGreaterThanOrEqual(0.3);
      expect(fit.order).toBeLessThanOrEqual(1);
    }
  });

  it("says likely from LIKELY_FROM up", () => {
    const fits = [
      fitOf(asks(), person()),
      fitOf(asks({ required: ["Go", "Kotlin", "Ktor"] }), person()),
      fitOf(asks({ required: ["Kotlin"] }), person()),
      fitOf(asks({ level: "senior", required: ["Kotlin"] }), person()),
    ];
    expect(fits.map((fit) => fit.label)).toContain("likely");
    expect(fits.map((fit) => fit.label)).toContain("possible");
    for (const { order, label } of fits)
      expect(label).toBe(order >= LIKELY_FROM ? "likely" : "possible");
  });
});

describe("bestFitFirst", () => {
  it("orders likely before possible before unlikely", () => {
    const jobs: Record<string, FitJob> = {
      unlikely: asks({ field: "finance" }),
      likely: asks(),
      possible: asks({ required: ["Kotlin", "Ktor"] }),
    };
    expect(bestFitFirst(Object.keys(jobs), person(), (id) => jobs[id] as FitJob)).toEqual([
      "likely",
      "possible",
      "unlikely",
    ]);
  });

  it("keeps the order of jobs that fit the same, and every job", () => {
    const unread: FitJob = { title: "Engineer", facts: null, minYears: null };
    const jobs: Record<string, FitJob> = { c: unread, b: asks(), d: unread, a: asks() };
    expect(bestFitFirst(Object.keys(jobs), person(), (id) => jobs[id] as FitJob)).toEqual([
      "b",
      "a",
      "c",
      "d",
    ]);
    expect(bestFitFirst([], person(), () => unread)).toEqual([]);
  });
});

describe("chosen", () => {
  interface Listed {
    id: string;
    fit: Fit | null;
    manual: boolean;
    unreadable: boolean;
  }
  const listed = (id: string, fit: Fit | null, over: Partial<Listed> = {}): Listed => ({
    id,
    fit,
    manual: false,
    unreadable: false,
    ...over,
  });
  const likely = (n: number): Listed[] =>
    Array.from({ length: n }, (_, i) =>
      listed(`likely-${i}`, { order: 0.9, label: "likely", reason: null }),
    );
  /** `n` possible jobs, the best last, so nothing is chosen for coming first. */
  const possible = (n: number): Listed[] =>
    Array.from({ length: n }, (_, i) =>
      listed(`possible-${i}`, { order: 0.4 + i / 1000, label: "possible", reason: null }),
    );
  const ids = (jobs: Iterable<Listed>): string[] => [...jobs].map((job) => job.id).sort();

  it("chooses every likely job, and fills up to twenty", () => {
    const many = likely(25);
    expect(ids(chosen([...possible(10), ...many]))).toEqual(ids(many));

    const few = likely(3);
    const rest = possible(30);
    const picked = chosen([...rest, ...few]);
    expect(picked.size).toBe(CHOSEN_FLOOR);
    expect(ids(picked)).toEqual(ids([...few, ...rest.slice(-17)]));
  });

  it("chooses all of a short list", () => {
    const jobs = [
      ...likely(2),
      ...possible(4),
      listed("far", { order: 0.1, label: "unlikely", reason: "a lead role" }),
      listed("other", { order: 0.05, label: "unlikely", reason: "a director role" }),
    ];
    expect(chosen(jobs).size).toBe(8);
  });

  it("takes the first of the jobs that fit the same", () => {
    const same = Array.from({ length: 25 }, (_, i) =>
      listed(`same-${i}`, { order: 0.5, label: "possible", reason: null }),
    );
    expect(ids(chosen(same))).toEqual(ids(same.slice(0, CHOSEN_FLOOR)));
  });

  it("always chooses hand-added jobs, on top of the floor", () => {
    const mine = [
      listed("mine-1", null, { manual: true }),
      listed("mine-2", null, { manual: true }),
    ];
    const rest = possible(20);
    expect(ids(chosen([...mine, ...rest]))).toEqual(ids([...mine, ...rest]));
    // Even one whose page couldn't be read yet: the person asked for it.
    const unread = listed("mine-3", null, { manual: true, unreadable: true });
    expect(chosen([unread]).has(unread)).toBe(true);
  });

  it("never chooses a job whose page couldn't be read, and takes the next instead", () => {
    const jobs = possible(21);
    const best = jobs.at(-1) as Listed;
    best.unreadable = true;
    const picked = chosen(jobs);
    expect(picked.has(best)).toBe(false);
    expect(ids(picked)).toEqual(ids(jobs.slice(0, 20)));
  });

  it("does not choose a job nobody has worked out a fit for, unless it was added by hand", () => {
    const waiting = listed("waiting", null);
    expect(chosen([waiting, ...possible(3)]).has(waiting)).toBe(false);
  });
});

describe("candidateFrom", () => {
  it("works out a candidate's level and fields from the CV and the wanted titles", () => {
    const pm = cv(["Roadmaps"], [job("Senior Product Manager", "Jan 2021 - Present")]);
    const candidate = candidateFrom(pm, NOW, ["Product Manager"]);
    expect(candidate.level).toBe("senior");
    expect([...candidate.fields]).toEqual(["product"]);
  });

  it("adds the field of a wanted title the CV has no job in", () => {
    const engineer = cv(["Python"], [job("Software Engineer", "Jan 2021 - Present")]);
    expect([...candidateFrom(engineer, NOW).fields]).toEqual(["software"]);
    expect([...candidateFrom(engineer, NOW, ["Data Scientist", "Chef"]).fields].sort()).toEqual([
      "data-ai",
      "software",
    ]);
  });

  it("takes the level from the newest job, wherever the CV lists it", () => {
    const oldestFirst = cv(
      ["Python"],
      [
        job("Software Engineer", "Jan 2015 - Dec 2018"),
        job("Staff Engineer", "Jan 2019 - Present"),
      ],
    );
    expect(candidateFrom(oldestFirst, NOW).level).toBe("lead");
    // A period that can't be read leaves the CV's own order: newest first, as CVs are written.
    const unread = cv(
      ["Python"],
      [job("Staff Engineer", "now"), job("Software Engineer", "Jan 2015 - Dec 2018")],
    );
    expect(candidateFrom(unread, NOW).level).toBe("lead");
  });

  it("goes by the years when no title names a level", () => {
    const engineer = cv(["Python"], [job("Engineer", "Jan 2025 - Present")]);
    expect(candidateFrom(engineer, NOW).level).toBe("junior");
    expect(candidateFrom(cv(["Python"], [job("Engineer", "a while")]), NOW).level).toBeNull();
  });

  it("reads a CV saved before some of its parts existed", () => {
    const old = { summary: "Python developer" } as CV;
    const candidate = candidateFrom(old, NOW);
    expect([...candidate.skills]).toEqual(["python"]);
    expect(candidate.years).toBeNull();
    expect(candidate.level).toBeNull();
    expect(candidate.fields.size).toBe(0);
  });

  it("knows neither years nor level from a CV that lists no jobs", () => {
    // The summary may say "12 years": nothing here says they are a beginner.
    const summaryOnly = { ...cv(["Go", "PostgreSQL"]), summary: "Backend engineer, 12 years." };
    const candidate = candidateFrom(summaryOnly, NOW, ["Backend Engineer"]);
    expect(candidate.years).toBeNull();
    expect(candidate.level).toBeNull();
    const senior = facts({ level: "lead", required: ["Go", "PostgreSQL"] });
    const fit = fitOf({ title: "Staff Backend Engineer", facts: senior, minYears: 10 }, candidate);
    expect(fit.label).not.toBe("unlikely");
  });

  it("takes someone who has only interned for a beginner", () => {
    const interned = cv(["Go"], [job("Software Engineering Intern", "Jun 2026 - Aug 2026")]);
    const candidate = candidateFrom(interned, NOW);
    expect(candidate.years).toBe(0);
    expect(candidate.level).toBe("junior");
  });

  it("keeps the CV's own words for its skills when the shared list knows few of them", () => {
    const fish = cv(["Fish filleting", "HACCP plans", "魚の加工"]);
    expect(candidateFrom(fish, NOW).own).toEqual(["fish filleting", "haccp plans", "魚の加工"]);
  });
});
