import { describe, expect, it } from "vitest";

import type { CV } from "../src/lib/cv-store.js";
import {
  bestFitFirst,
  candidateFrom,
  periodMonths,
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

describe("bestFitFirst", () => {
  const order = (candidate: CV, descriptions: Record<string, string | null>) =>
    bestFitFirst(
      Object.keys(descriptions),
      candidateFrom(candidate, NOW),
      (id) => descriptions[id] ?? null,
    );
  const engineer = cv(["Python", "PostgreSQL", "Docker"], [job("Engineer", "Jan 2024 - Present")]);

  it("puts the jobs whose skills the CV has first", () => {
    expect(
      order(engineer, {
        java: "Java, Spring Boot, Oracle Database and Angular",
        python: "Python, Postgres and Docker",
        both: "Python, Java, Kafka and Angular",
      }),
    ).toEqual(["python", "both", "java"]);
  });

  it("puts jobs asking for no more years than the CV has ahead of those asking for more", () => {
    expect(
      order(engineer, {
        senior: "Python. 8+ years of experience",
        some: "Python. 5+ years of experience",
        right: "Python. 3+ years of experience",
        junior: "Python. 1+ years of experience",
      }),
    ).toEqual(["right", "junior", "some", "senior"]);
  });

  it("puts a job without a description between a good fit and a poor one", () => {
    expect(
      order(engineer, {
        poor: "Java, Angular, Kafka, Scala. 9+ years of experience",
        unread: null,
        good: "Python and Docker. 2+ years of experience",
      }),
    ).toEqual(["good", "unread", "poor"]);
  });

  it("works for a profession outside tech, from the CV's own words when the list has few", () => {
    const fish = cv(["Fish filleting", "HACCP plans", "魚の加工"]);
    expect(
      order(fish, {
        office: "Payroll and bookkeeping in an office",
        plant: "Fish filleting and HACCP plans at our plant",
        japan: "魚の加工スタッフを募集します",
      }).at(-1),
    ).toBe("office");
  });

  it("keeps the order of jobs that fit the same, and every job", () => {
    const same = "Python. 2+ years of experience";
    expect(order(engineer, { b: same, a: same, c: null, d: null })).toEqual(["b", "a", "c", "d"]);
    expect(bestFitFirst([], candidateFrom(cv([]), NOW), () => null)).toEqual([]);
  });

  it("reads a CV saved before some of its parts existed", () => {
    const old = { summary: "Python developer" } as CV;
    expect([...candidateFrom(old, NOW).skills]).toEqual(["python"]);
    expect(candidateFrom(old, NOW).years).toBe(0);
  });
});
