import { describe, expect, it } from "vitest";

import {
  buildFactsPrompt,
  FACTS_MAX_TOKENS,
  MAX_SKILLS,
  parseFacts,
  readJobFacts,
} from "../src/lib/job-facts.js";
import { ELIGIBILITY } from "../src/lib/prompt.js";
import { FIELDS, LEVELS } from "../src/lib/work-kinds.js";

const JD = "We need 5+ years of Go. You will run our PostgreSQL fleet. Remote within India.";
const ANSWER = `## JOB FACTS
KIND: Backend engineering
FIELD: software
LEVEL: senior
REQUIRED_SKILLS: Go, PostgreSQL
PREFERRED_SKILLS: NONE

## ELIGIBILITY
SPONSORSHIP: UNKNOWN — none
WORK_AUTHORIZATION: NONE — none
MIN_YEARS: 5 — "5+ years of Go"
CLEARANCE: NO — none
REMOTE_SCOPE: India — "Remote within India"
LANGUAGES: NONE — none`;

describe("parseFacts", () => {
  it("reads the facts and the eligibility", () => {
    const { facts, eligibility } = parseFacts(ANSWER, JD, "m1");
    expect(facts).toEqual({
      kind: "Backend engineering",
      field: "software",
      level: "senior",
      required: ["Go", "PostgreSQL"],
      preferred: [],
      model: "m1",
    });
    expect(eligibility?.minYears.value).toBe(5);
    expect(eligibility?.minYears.quote).toBe("5+ years of Go");
  });

  it("gives nothing for a field or level outside the lists", () => {
    const badField = parseFacts(ANSWER.replace("FIELD: software", "FIELD: Engineering"), JD, "m1");
    expect(badField.facts).toBeNull();
    expect(badField.eligibility).toBeNull();
    expect(
      parseFacts(ANSWER.replace("LEVEL: senior", "LEVEL: Senior II"), JD, "m1").facts,
    ).toBeNull();
  });

  it("gives nothing for an answer without the section, or with the template copied back", () => {
    expect(parseFacts("I can't help with that.", JD, "m1")).toEqual({
      facts: null,
      eligibility: null,
    });
    const copied = ANSWER.replace("KIND: Backend engineering", "KIND: <two to four words>");
    expect(parseFacts(copied, JD, "m1").facts).toBeNull();
  });

  it("drops a years quote that isn't in the description", () => {
    const { eligibility } = parseFacts(
      ANSWER.replace("5+ years of Go", "10 years required"),
      JD,
      "m1",
    );
    expect(eligibility?.minYears.quote ?? null).toBeNull();
  });

  it("keeps at most MAX_SKILLS skills", () => {
    const many = Array.from({ length: 20 }, (_, i) => `Skill${i}`).join(", ");
    expect(
      parseFacts(ANSWER.replace("Go, PostgreSQL", many), JD, "m1").facts?.required,
    ).toHaveLength(MAX_SKILLS);
  });

  it("reads labels in bold, a field in capitals, and skills listed with their examples", () => {
    const loose = ANSWER.replace("KIND: Backend engineering", "**KIND:** Backend engineering.")
      .replace("FIELD: software", "**FIELD**: Data-AI")
      .replace("LEVEL: senior", "- LEVEL: Senior")
      .replace("Go, PostgreSQL", "Cloud (AWS, GCP), Go; go, PostgreSQL")
      .replace("PREFERRED_SKILLS: NONE", "PREFERRED SKILLS: Kafka, none");
    expect(parseFacts(loose, JD, "m1").facts).toEqual({
      kind: "Backend engineering",
      field: "data-ai",
      level: "senior",
      required: ["Cloud (AWS, GCP)", "Go", "PostgreSQL"],
      preferred: ["Kafka"],
      model: "m1",
    });
  });

  it("keeps the facts when the answer has no eligibility section", () => {
    const { facts, eligibility } = parseFacts(ANSWER.split("## ELIGIBILITY")[0] ?? "", JD, "m1");
    expect(facts?.level).toBe("senior");
    expect(eligibility).toBeNull();
  });

  it("keeps only plain words of the kind of work", () => {
    const odd = ANSWER.replace(
      "KIND: Backend engineering",
      'KIND: Backend "engineering" <script>alert(1)</script> and a very long tail of words',
    );
    expect(parseFacts(odd, JD, "m1").facts?.kind).toBe(
      "Backend engineering script alert 1 /script",
    );
  });
});

describe("buildFactsPrompt", () => {
  it("puts the description and the eligibility block in the prompt", () => {
    const prompt = buildFactsPrompt({ company: "Acme", title: "Backend Engineer", jdText: JD });
    expect(prompt).toContain(JD);
    expect(prompt).toContain(ELIGIBILITY);
    expect(prompt).toContain("FIELD: <one of: software |");
  });

  it("names every field and every level, and where the board lists the job", () => {
    const prompt = buildFactsPrompt({
      company: "Acme",
      title: "Backend Engineer",
      location: "Bengaluru\nIndia",
      jdText: JD,
    });
    expect(prompt).toContain(`FIELD: <one of: ${FIELDS.join(" | ")}>`);
    expect(prompt).toContain(`LEVEL: <one of: ${LEVELS.join(" | ")}>`);
    expect(prompt).toContain("## JOB: Acme — Backend Engineer");
    expect(prompt).toContain("Location as listed: Bengaluru India\n");
  });

  it("says a manager is someone who manages people", () => {
    const prompt = buildFactsPrompt({ company: "Acme", title: "Product Manager", jdText: JD });
    expect(prompt).toMatch(/manager: the job manages people/);
  });

  it("asks for a short answer", () => {
    expect(FACTS_MAX_TOKENS).toBe(700);
  });
});

describe("readJobFacts", () => {
  it("reads stored facts back, and refuses anything else", () => {
    const { facts } = parseFacts(ANSWER, JD, "m1");
    expect(readJobFacts(JSON.parse(JSON.stringify(facts)))).toEqual(facts);
    expect(readJobFacts({ field: "nope" })).toBeNull();
    expect(readJobFacts(null)).toBeNull();
    expect(readJobFacts("senior")).toBeNull();
    expect(readJobFacts({ ...facts, required: "Go" })).toBeNull();
    expect(readJobFacts({ ...facts, level: "boss" })).toBeNull();
  });
});
