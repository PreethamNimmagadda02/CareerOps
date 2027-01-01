/**
 * Job facts: what one short AI call reads from a job description, once, for everyone. The kind of
 * work, its field and level, and the skills it asks for go in `Posting.facts`; the eligibility
 * block, asked for in the score prompt's own words, goes in `Posting.eligibility`. They are facts
 * about the posting only and hold nothing about a person. The chooser (src/lib/job-fit.ts)
 * compares them with each person without another AI call.
 *
 * Pure: the prompt and the reading of its answer. The calls are made in src/lib/facts-run.ts.
 */
import { type EligibilityFacts, parseEligibility } from "./eligibility.js";
import { section } from "./evaluation.js";
import { ELIGIBILITY } from "./prompt.js";
import { type Field, FIELDS, isField, isLevel, type Level, LEVELS } from "./work-kinds.js";

export interface JobFacts {
  /** Two to four words, as the model wrote them: "Backend engineering". */
  kind: string;
  field: Field;
  level: Level;
  /** As written, trimmed, at most MAX_SKILLS; [] for none. */
  required: string[];
  preferred: string[];
  /** The model that read them. */
  model: string;
}

export const MAX_SKILLS = 12;
/** The answer is eleven short lines. This leaves room for long quotes and no room to ramble. */
export const FACTS_MAX_TOKENS = 700;

const MAX_KIND_WORDS = 6;
const MAX_SKILL_CHARS = 60;
const MAX_LOCATION_CHARS = 300;

function oneLine(text: string, max: number): string {
  return text.replace(/\s+/g, " ").trim().slice(0, max);
}

/**
 * The prompt for one posting's facts. `jdText` is the stored description, already cut to
 * MAX_JD_CHARS by whoever read it.
 */
export function buildFactsPrompt(job: {
  company: string;
  title: string;
  location?: string | null;
  jdText: string;
}): string {
  const location = oneLine(job.location ?? "", MAX_LOCATION_CHARS);
  const locationLine = location ? `Location as listed: ${location}\n` : "";
  return `You are reading one job posting to record a few facts about it. Go by the job description only.

## JOB: ${oneLine(job.company, 200)} — ${oneLine(job.title, 300)}
${locationLine}${job.jdText}

---

Answer with EXACTLY these two sections and nothing else.

## JOB FACTS
KIND: <two to four words>
FIELD: <one of: ${FIELDS.join(" | ")}>
LEVEL: <one of: ${LEVELS.join(" | ")}>
REQUIRED_SKILLS: <comma-separated, or NONE>
PREFERRED_SKILLS: <comma-separated, or NONE>
How to choose each value:
- KIND: the kind of work in two to four plain words, such as "Backend engineering",
  "Performance marketing" or "Financial control".
- FIELD: the one field the work belongs to.
  software: building, testing, securing and running software and IT systems.
  data-ai: data science, analytics, data engineering, machine learning.
  product: product management.
  design: product, UX, visual and brand design.
  marketing: marketing, content, communications, growth.
  sales: sales, business development, account management, presales.
  customer-support: customer support and customer success.
  finance: finance, accounting, audit, banking, investment.
  operations: operations, supply chain, project and programme management, administration.
  people-hr: HR, recruiting, learning.
  legal: legal and compliance.
  hardware: electronics, chips, mechanical and embedded hardware.
  science-research: laboratory science and research.
  healthcare: clinical and medical work.
  other: only when none of these fits.
- LEVEL: the level the job is pitched at, not the highest title it mentions.
  intern: an internship or traineeship.
  junior: entry level, up to about 2 years.
  mid: about 3 to 5 years.
  senior: about 6 to 9 years, or called senior.
  lead: staff, principal or lead; the most senior people who don't manage a team.
  manager: the job manages people. A product, project, programme, account or marketing
  manager who has no team is placed by the experience asked for, not here.
  director: director, head of, VP or above.
- REQUIRED_SKILLS: the skills, tools and qualifications the posting requires, the most
  important first, at most ${MAX_SKILLS}, each in one to three words as the posting names it.
- PREFERRED_SKILLS: the ones it only prefers ("nice to have", "a plus"), at most ${MAX_SKILLS}.

${ELIGIBILITY}`;
}

type FactKey = "kind" | "field" | "level" | "required" | "preferred";

const KEYS: Readonly<Record<string, FactKey>> = {
  KIND: "kind",
  FIELD: "field",
  LEVEL: "level",
  REQUIRED_SKILLS: "required",
  PREFERRED_SKILLS: "preferred",
};

/** A fact line, with the list marks and bold a model puts around the label (as `parseEligibility` allows). */
const FACT_LINE =
  /^[\s>*_-]*(KIND|FIELD|LEVEL|REQUIRED[_ ]SKILLS|PREFERRED[_ ]SKILLS)[\s*_]*:[\s*_]*(.*)$/i;

/** A value as written, without the bold or code marks around it. */
function plain(value: string): string {
  return value.replace(/\*\*|__|`/g, "").trim();
}

/** The kind of work in plain words: nothing but letters, digits and the marks a job name uses. */
function readKind(value: string): string | null {
  const words = value
    .replace(/[^\p{L}\p{M}\p{N} &/+'.-]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word))
    .slice(0, MAX_KIND_WORDS);
  const kind = words.join(" ").replace(/\.$/, "");
  return kind || null;
}

/** A field or level as the lists spell it: "Data-AI" and "data ai" are `data-ai`. */
function listWord(value: string): string {
  return value
    .toLowerCase()
    .replace(/[.\s_/]+$/g, "")
    .replace(/[\s_/]+/g, "-");
}

/** What a model adds after the word it was asked for: "senior (6+ years)", "lead / staff". */
const ADDED = /\s*(?:[([{,;:—–]|\s-\s|\s\/\s|\sor\s).*$/u;

/**
 * The word of a list that `value` names, or null. The value as a whole comes first: "Data / AI"
 * is `data-ai`. Then what stands before the model's own addition: "senior (6+ years)",
 * "lead / staff", "mid-level". A word that isn't on the list stays off it: "Senior II".
 */
function onList<T extends string>(value: string, isOne: (word: unknown) => word is T): T | null {
  const whole = listWord(value);
  if (isOne(whole)) return whole;
  const first = listWord(value.replace(ADDED, "")).replace(/-level$/, "");
  return isOne(first) ? first : null;
}

/** Skills as written, without repeats. A comma inside brackets belongs to the skill: "Cloud (AWS, GCP)". */
function readSkills(value: string): string[] {
  const seen = new Set<string>();
  const skills: string[] = [];
  for (const part of value.split(/[,;](?![^()]*\))/)) {
    const skill = part
      .replace(/^[\s"'“”-]+|[\s"'“”.]+$/g, "")
      .replace(/\s+/g, " ")
      .slice(0, MAX_SKILL_CHARS)
      .trim();
    const key = skill.toLowerCase();
    if (!skill || key === "none" || key === "n/a" || seen.has(key)) continue;
    seen.add(key);
    skills.push(skill);
    if (skills.length === MAX_SKILLS) break;
  }
  return skills;
}

/**
 * Read an answer to `buildFactsPrompt`. Both are null when the answer has no readable job facts:
 * no kind of work, or a field or level that isn't on the lists. The eligibility is read and its
 * quotes checked against `jdText` by the code that reads them from a score.
 */
export function parseFacts(
  answer: string,
  jdText: string,
  model: string,
): { facts: JobFacts | null; eligibility: EligibilityFacts | null } {
  const nothing = { facts: null, eligibility: null };
  // A heading written some other way ("**JOB FACTS**"), or left out: the lines are looked for in
  // the whole answer. None of the eligibility lines has one of their labels.
  const body = section(answer, "JOB[_ ]FACTS") ?? answer;

  // The first real line for each key wins; a template line copied back doesn't count.
  const lines: Partial<Record<FactKey, string>> = {};
  for (const line of body.split(/\r?\n/)) {
    const match = FACT_LINE.exec(line);
    if (!match) continue;
    const key = KEYS[(match[1] as string).toUpperCase().replace(" ", "_")];
    const value = plain(match[2] as string);
    if (!key || lines[key] !== undefined || !value || value.startsWith("<")) continue;
    lines[key] = value;
  }

  const kind = readKind(lines.kind ?? "");
  const field = onList(lines.field ?? "", isField);
  const level = onList(lines.level ?? "", isLevel);
  if (kind === null || field === null || level === null) return nothing;

  return {
    facts: {
      kind,
      field,
      level,
      required: readSkills(lines.required ?? ""),
      preferred: readSkills(lines.preferred ?? ""),
      model,
    },
    eligibility: parseEligibility(answer, jdText),
  };
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

/** Stored facts (JSON) back as `JobFacts`, or null. Never throws. */
export function readJobFacts(value: unknown): JobFacts | null {
  if (typeof value !== "object" || value === null) return null;
  const { kind, field, level, required, preferred, model } = value as Record<string, unknown>;
  if (typeof kind !== "string" || !kind || !isField(field) || !isLevel(level)) return null;
  if (!isStringList(required) || !isStringList(preferred)) return null;
  return { kind, field, level, required, preferred, model: typeof model === "string" ? model : "" };
}
