/**
 * How well a job fits a person, worked out in code, so a run can score the best fits first and a
 * list can say which jobs are likely ones. It compares what is known about the job (the facts an
 * AI read from its description once, for everyone) with what is known about the person (the
 * skills, years, level and fields their CV and wanted titles give).
 *
 * It never gives a score: the score a user sees is the model's. A job nothing is known about lands
 * mid-list, and nobody's job is called unlikely for what isn't known. Pure.
 */
import { COMMON_SKILLS } from "./common-skills.js";
import type { CV } from "./cv-store.js";
import { foldText } from "./geo/fold.js";
import type { JobFacts } from "./job-facts.js";
import { aboutYears, farShort } from "./scoring.js";
import { AMBIGUOUS_SKILLS, KNOWN_SKILLS } from "./skill-lexicon.js";
import {
  type Field,
  fieldOfTitle,
  isNearField,
  type Level,
  levelOf,
  stepsAbove,
} from "./work-kinds.js";

/** What a job is compared with. */
export interface Candidate {
  /** The CV's skills, each under one name (`skillsIn`). */
  skills: ReadonlySet<string>;
  /**
   * The CV's own words for its skills, when the shared list knows few of them. With more, they add
   * mostly vague ones ("backend development"), which made the order worse when it was measured.
   */
  own: readonly string[];
  /** Years worked, internships left out, or null when the CV's periods couldn't be read. */
  years: number | null;
  /** Where they stand, from their years and their newest job's title, or null when neither says. */
  level: Level | null;
  /** The fields of the jobs they have held and of the titles they want. Empty when none is told. */
  fields: ReadonlySet<Field>;
}

// ─── Skills ───────────────────────────────────────────────────────────────────

/** Names people use for the same skill, beyond the "also" names of `COMMON_SKILLS`. */
const SAME_SKILL: Readonly<Record<string, string>> = {
  "large language model": "large language models",
  vue: "vue.js",
  powerbi: "power bi",
  "rest api": "rest apis",
};

/** Listed names that are also plain words, on top of `AMBIGUOUS_SKILLS`: they need their capital. */
const ALSO_PLAIN_WORDS: ReadonlySet<string> = new Set(
  (
    "apex assembly astro blender canva confluence creo cypress electron framer jest lean looker " +
    "maya notion prisma remix sketch slack unity"
  ).split(" "),
);

const WORDS_IN_A_NAME = 4;

/** Kinds that nearly every description names and few CVs spell out ("Teamwork", "Agile"). */
const NOT_TELLING: ReadonlySet<string> = new Set(["People and communication", "Ways of working"]);
const TELLING_SKILLS = COMMON_SKILLS.filter(({ detail }) => !NOT_TELLING.has(detail));

/** Every name a listed skill goes by, folded, with the one name it is counted under. */
const SKILL_NAMES: ReadonlyMap<string, string> = (() => {
  const names = new Map<string, string>();
  for (const { value, also = "" } of TELLING_SKILLS) {
    for (const name of [value, ...also.split("|")]) {
      const key = foldText(name);
      // A lone letter is usually an initial or a grade ("Series C"), not the language.
      if (key.length > 1 && !names.has(key)) names.set(key, foldText(value));
    }
  }
  for (const name of KNOWN_SKILLS) if (!names.has(name)) names.set(name, name);
  for (const [name, same] of Object.entries(SAME_SKILL)) names.set(name, names.get(same) ?? same);
  return names;
})();

/** Listed names written all in capitals ("RAG", "IAM"): the same letters in lower case are a word. */
const CAPITALS: ReadonlySet<string> = new Set(
  TELLING_SKILLS.flatMap(({ value, also = "" }) => [value, ...also.split("|")])
    .filter((name) => /^\p{Lu}{2,4}$/u.test(name) && !KNOWN_SKILLS.has(name.toLowerCase()))
    .map((name) => name.toLowerCase()),
);

/** Where a script without spaces meets a Latin word: "使用Python开发" names Python. */
const SCRIPT_SEAM =
  /(?<=[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{scx=Thai}])(?=[\p{Script=Latin}\p{N}])|(?<=[\p{Script=Latin}\p{N}+#])(?=[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}\p{scx=Thai}])/gu;
const WORD =
  /\.net\b|[\p{L}\p{N}][\p{L}\p{M}\p{N}+#]*(?:[.\-/&'’][\p{L}\p{N}][\p{L}\p{M}\p{N}+#]*)*/giu;

/** The one name `key` is counted under, or null when it isn't a listed skill as `written`. */
function listedSkill(written: string, key: string): string | null {
  const name = SKILL_NAMES.get(key);
  if (name === undefined) return null;
  if (CAPITALS.has(key)) return written === written.toUpperCase() ? name : null;
  const plainWord = AMBIGUOUS_SKILLS.has(key) || ALSO_PLAIN_WORDS.has(key);
  return plainWord && written === written.toLowerCase() ? null : name;
}

/** The listed skills `text` names, each under one name however it is spelled. */
export function skillsIn(text: string): Set<string> {
  const words = [...text.replace(SCRIPT_SEAM, " ").matchAll(WORD)].map(([word]) => word);
  const keys = words.map(foldText);
  const found = new Set<string>();
  const look = (written: string, key: string): void => {
    const name = listedSkill(written, key);
    if (name !== null) found.add(name);
  };
  words.forEach((word, i) => {
    let key = keys[i] ?? "";
    look(word, key);
    // "Kubernetes/Helm" and "Docker-based" name what is on either side.
    if (/[/&-]/.test(word)) for (const part of word.split(/[/&-]/)) look(part, foldText(part));
    let phrase = word;
    for (let n = 1; n < WORDS_IN_A_NAME && i + n < words.length; n += 1) {
      phrase += ` ${words[i + n]}`;
      key += ` ${keys[i + n]}`;
      look(phrase, key);
    }
  });
  return found;
}

// ─── Years ────────────────────────────────────────────────────────────────────

/** More than this is a company's age or a slogan, not what a job asks for. */
const MOST_YEARS_ASKED = 15;

/** Words for experience near a number of years, folded. */
const EXPERIENCE =
  /experien|\bexp\b|background|erfahrung|esperienza|ervaring|doswiadcz|erfarenhet|erfaring|kokemus|zkusenost|deneyim|pengalaman|kinh nghiem|опыт|досвід|経験|经验|經驗|경력|경험|خبرة|अनुभव/u;

const YEARS =
  /(?<![\d.,$€£₹])(\d{1,2})(?:[.,]\d)?\)?\s*(\+|plus\b|or more\b)?\s*(?:(?:-|to\b|bis\b|a\b|à\b|~|〜)\s*(\d{1,2})\s*\+?\s*)?(?:\([^)]{1,12}\)\s*)?(?:years?|yrs?|yoe|jahren?|jahre|ans|anos|anni|jaar|lat|ar|vuotta|let|yil|tahun|nam|лет|года?|років|年|년|سنوات|साल|वर्ष)(?![\p{Script=Latin}\p{Script=Cyrillic}])/gu;

/** What follows a number of years that isn't a request: "5 years ago", "10 years in business". */
const NOT_ASKED_AFTER =
  /^\W*(?:ago|old|of age|in business|from now|later|anniversar|contract|term|vest)/;
/** What comes before one: "over the last 3 years", "within 2 years". */
const NOT_ASKED_BEFORE = /\b(?:last|past|next|previous|first|every|within|for|in)\s*(?:the\s+)?$/;

/**
 * The years of experience `description` asks for, or null when it doesn't say. A range asks for its
 * lower end; of several requests the longest counts, since each has to be met.
 */
export function yearsAsked(description: string): number | null {
  const text = foldText(description);
  let most: number | null = null;
  for (const match of text.matchAll(YEARS)) {
    const [written, low, plus, high] = match;
    const years = Number(low);
    if (years < 1 || years > MOST_YEARS_ASKED) continue;
    const end = match.index + written.length;
    // Within the sentence: "vests over 4 years. Experience our culture" asks for nothing.
    const after = text.slice(end, end + 90).split(/[.!?]\s/, 1)[0] ?? "";
    if (NOT_ASKED_AFTER.test(after)) continue;
    const before =
      text
        .slice(Math.max(0, match.index - 60), match.index)
        .split(/[.!?]\s/)
        .at(-1) ?? "";
    const saysSo = written.endsWith("yoe") || EXPERIENCE.test(before + after);
    // "5+ years building payment systems" asks for them without the word.
    const readsSo = (plus ?? high) !== undefined && !NOT_ASKED_BEFORE.test(before);
    if ((saysSo || readsSo) && (most === null || years > most)) most = years;
  }
  return most;
}

/** The languages whose month names periods are read in. */
const MONTH_LOCALES =
  "en de fr es pt it nl pl sv da nb fi cs sk ro hu tr id vi hr ru uk el ar hi he".split(" ");

/** Month names, long and short, folded, with the month's number (0–11). */
const MONTHS: ReadonlyMap<string, number> = (() => {
  const months = new Map<string, number>();
  for (const locale of MONTH_LOCALES) {
    for (const month of ["long", "short"] as const) {
      const format = new Intl.DateTimeFormat(locale, { month, timeZone: "UTC" });
      for (let i = 0; i < 12; i += 1) {
        const name = foldText(format.format(new Date(Date.UTC(2024, i, 15)))).replace(/\.$/, "");
        // The same letters can be two months in two languages: the earlier language keeps them.
        if (/^\p{L}+$/u.test(name) && !months.has(name)) months.set(name, i);
      }
    }
  }
  return months.set("sept", 8);
})();

const YEAR = String.raw`(?:19|20)\d{2}`;
const DATE = new RegExp(
  [
    String.raw`(?<!\d)(?<y1>${YEAR})\s*[年년]\s*(?<m1>\d{1,2})\s*[月월]`,
    String.raw`(?<!\d)(?<y2>${YEAR})[-/.](?<m2>\d{1,2})(?:[-/.]\d{1,2})?(?!\d)`,
    String.raw`(?<!\d)(?:\d{1,2}[-/.])?(?<m3>\d{1,2})[-/.](?<y3>${YEAR})(?!\d)`,
    String.raw`(?:(?<w4>[\p{L}\p{M}]+)\.?,?\s+(?:de\s+|of\s+)?)?(?<!\d)(?<y4>${YEAR})(?!\d)`,
  ].join("|"),
  "gu",
);

/** Words that make a lone date the start of a job that goes on: "since 2019". */
const SINCE = /(?:^|\s)(?:since|from|seit|ab|depuis|desde|dal|od|sinds|sedan|siden|с|з)\s*$/u;
/** The same after the date: a dash or "to" with nothing, or no other date, behind it. */
const GOES_ON =
  /^\s*(?:-|~|〜|→|to\b|until\b|till\b|bis\b|au\b|a\b|al\b|ate\b|hasta\b|tot\b|do\b|present|current|now\b|から|至今)/u;

interface Span {
  /** Months since year 0; `to` is the month after the last one worked. */
  from: number;
  to: number;
}

/** The months a CV's `period` covers ("Mar 2021 – Present"), or null when it can't be read. */
export function periodMonths(period: string, now: Date): Span | null {
  const today = now.getUTCFullYear() * 12 + now.getUTCMonth();
  // "(1 yr 3 mos)" after the dates is their length.
  const text = foldText(period.replace(/\([^)]*\)/g, " "));
  const dates = [...text.matchAll(DATE)].map((match) => {
    const g = match.groups ?? {};
    const named = MONTHS.get(g.w4 ?? "");
    const numbered = Number(g.m1 ?? g.m2 ?? g.m3 ?? 0) - 1;
    const month = named ?? (numbered >= 0 && numbered < 12 ? numbered : null);
    // A word before the year that isn't its month ("since 2019") stays in front of the date.
    const start = match.index + (named === undefined ? (g.w4?.length ?? 0) : 0);
    const year = Number(g.y1 ?? g.y2 ?? g.y3 ?? g.y4) * 12;
    return { year, month, start, end: match.index + match[0].length };
  });
  const [first] = dates;
  const last = dates.at(-1);
  if (!first || !last) return null;

  const until = (from: number, to: number): Span | null =>
    from > today ? null : { from, to: Math.max(from + 1, Math.min(to, today + 1)) };
  if (dates.length > 1) {
    // With years alone, "2019 – 2022" is three years: middle to middle.
    const from = first.year + (first.month ?? 6);
    return until(from, last.month === null ? last.year + 6 : last.year + last.month + 1);
  }
  const goesOn = SINCE.test(text.slice(0, first.start)) || GOES_ON.test(text.slice(first.end));
  if (goesOn) return until(first.year + (first.month ?? 6), today + 1);
  return first.month === null
    ? until(first.year, first.year + 12)
    : until(first.year + first.month, first.year + first.month + 1);
}

/** Roles that aren't counted as years of experience, folded. Employers rarely count them either. */
const IN_TRAINING =
  /\bintern(?:ship)?s?\b|trainee|apprenti|working student|praktik|werkstudent|stagiair|^stage\b|becari|estagi|tirocin|stazysta|インターン|实习|實習|인턴|стажер/u;

/** The years `experience` covers without internships, jobs held at the same time counted once. */
export function yearsWorked(experience: CV["experience"], now: Date): number | null {
  const jobs = experience.filter(({ role }) => !IN_TRAINING.test(foldText(role ?? "")));
  if (jobs.length === 0) return 0;
  const spans = jobs
    .map(({ period }) => periodMonths(period ?? "", now))
    .filter((span) => span !== null)
    .sort((a, b) => a.from - b.from);
  if (spans.length === 0) return null;
  let months = 0;
  let reached = -Infinity;
  for (const { from, to } of spans) {
    months += Math.max(0, to - Math.max(from, reached));
    reached = Math.max(reached, to);
  }
  return months / 12;
}

// ─── The person ───────────────────────────────────────────────────────────────

/** With fewer listed skills than this, a CV's own words are looked for as well. */
const FEW_SKILLS = 5;

/** The titles of a CV's jobs, newest first: by their periods when each can be read, else as written. */
function titlesNewestFirst(experience: CV["experience"], now: Date): string[] {
  const jobs = experience.map((job) => ({
    title: (job.role ?? "").trim(),
    span: periodMonths(job.period ?? "", now),
  }));
  if (jobs.every(({ span }) => span !== null)) {
    jobs.sort(
      (a, b) => (b.span?.to ?? 0) - (a.span?.to ?? 0) || (b.span?.from ?? 0) - (a.span?.from ?? 0),
    );
  }
  return jobs.map(({ title }) => title).filter((title) => title !== "");
}

/**
 * What a job is compared with, from a CV: every skill it names anywhere, the years worked, and the
 * level and fields its jobs' titles give. `targetTitles` are the titles the person wants: their
 * fields count as the person's too.
 */
export function candidateFrom(cv: CV, now: Date, targetTitles: readonly string[] = []): Candidate {
  const items = (cv.skills ?? []).flatMap((group) => group.items ?? []);
  const text = [
    cv.summary,
    ...items,
    ...(cv.experience ?? []).flatMap((job) => [job.role, ...(job.highlights ?? [])]),
    ...(cv.projects ?? []).flatMap((p) => [p.name, p.description, ...(p.highlights ?? [])]),
    ...(cv.certifications ?? []).map((certificate) => certificate.name),
  ].join("\n");
  const skills = skillsIn(text);
  const own = skills.size < FEW_SKILLS ? items.flatMap((item) => item.split(/[,;()|]/)) : [];
  const jobs = cv.experience ?? [];
  // A CV that lists no jobs says nothing about how long the person has worked: its summary may
  // say twelve years. Only a list of nothing but internships means a beginner.
  const years = jobs.length === 0 ? null : yearsWorked(jobs, now);
  const titles = titlesNewestFirst(jobs, now);
  const fields = new Set<Field>();
  for (const title of [...titles, ...targetTitles]) {
    const field = fieldOfTitle(title);
    if (field !== null) fields.add(field);
  }
  return {
    skills,
    own: [...new Set(own.map(foldText))].filter((item) => item.length > 1 && !skills.has(item)),
    years,
    level: levelOf(years, titles),
    fields,
  };
}

// ─── Fit ──────────────────────────────────────────────────────────────────────

export type FitLabel = "likely" | "possible" | "unlikely";

export interface Fit {
  /** The job's place among the person's jobs, 0 to 1: the higher, the earlier it is scored. */
  order: number;
  label: FitLabel;
  /** Why the job is unlikely, in a few words for the list; null for the other labels. */
  reason: string | null;
}

/** What is known about a job. */
export interface FitJob {
  title: string;
  /** What the AI read from its description, or null when it hasn't been read. */
  facts: JobFacts | null;
  /** The years of experience its posting was quoted asking for, or null. */
  minYears: number | null;
}

/** From this order up a job is "likely": the chooser expects a score of 4.0 or more. */
export const LIKELY_FROM = 0.7;
/** Where a job nothing is known about stands. */
export const POSSIBLE_MID = 0.5;
/** Every "unlikely" job is below this, and no other is. */
const UNLIKELY_BELOW = 0.3;

/** How much each comparison counts. A starting point, tuned against the chooser check. */
const WEIGHT = { level: 0.35, skills: 0.45, field: 0.2 };
/** What a comparison counts as when one side of it isn't known. */
const NOT_KNOWN = 0.6;

/** How close the job's level is to the person's, 0 to 1. */
function levelPart(job: Level, person: Level | null): number {
  if (person === null) return NOT_KNOWN;
  const steps = stepsAbove(job, person);
  if (steps === 0) return 1;
  if (Math.abs(steps) === 1) return 0.7;
  return steps === -2 ? 0.4 : 0;
}

/**
 * The share of the `required` skills the person has. A skill the shared list doesn't know is left
 * out unless the CV's own words have it: nothing can tell whether the person has it.
 */
function skillsPart(required: readonly string[], candidate: Candidate): number {
  let known = 0;
  let had = 0;
  for (const skill of required) {
    const names = skillsIn(skill);
    const written = foldText(skill).trim();
    const has =
      candidate.own.includes(written) ||
      candidate.skills.has(written) ||
      [...names].some((name) => candidate.skills.has(name));
    if (has) had += 1;
    if (has || names.size > 0) known += 1;
  }
  return known === 0 ? NOT_KNOWN : had / known;
}

/** Whether `field` is a different kind of work from everything the person has done or wants. */
function isAnotherField(field: Field, fields: ReadonlySet<Field>): boolean {
  if (fields.size === 0 || field === "other" || fields.has(field)) return false;
  return ![...fields].some((own) => isNearField(own, field));
}

/**
 * Why the score's own sums would hold this job at 2.9 for this person (`limitOn` in scoring.ts), in
 * a few words, or null. Only from what is known about the person. The first that applies.
 */
function whyUnlikely(
  facts: JobFacts,
  minYears: number | null,
  candidate: Candidate,
): string | null {
  if (isAnotherField(facts.field, candidate.fields)) {
    return `a different kind of work: ${facts.kind}`;
  }
  if (candidate.level !== null && stepsAbove(facts.level, candidate.level) >= 2) {
    return `a ${facts.level} role`;
  }
  const { years } = candidate;
  if (minYears !== null && years !== null && farShort(minYears, years)) {
    const has = years < 0.75 ? "less than one" : `about ${aboutYears(years)}`;
    return `asks for ${minYears}+ years, you have ${has}`;
  }
  return null;
}

/** To four places: the sums of the weights are not exact in binary, and 0.7 has to be 0.7. */
const rounded = (order: number): number => Math.round(order * 1e4) / 1e4;

/** How well `job` fits `candidate`: its place in the order, its label, and why when unlikely. */
export function fitOf(job: FitJob, candidate: Candidate): Fit {
  const { facts, minYears } = job;
  if (facts === null) return { order: POSSIBLE_MID, label: "possible", reason: null };
  const blend =
    WEIGHT.level * levelPart(facts.level, candidate.level) +
    WEIGHT.skills * skillsPart(facts.required, candidate) +
    WEIGHT.field * (candidate.fields.has(facts.field) ? 1 : NOT_KNOWN);

  const reason = whyUnlikely(facts, minYears, candidate);
  if (reason !== null) {
    // The best of the unlikely jobs still come first among them.
    return { order: rounded(blend * (UNLIKELY_BELOW - 0.01)), label: "unlikely", reason };
  }
  const order = rounded(Math.min(1, Math.max(UNLIKELY_BELOW, blend)));
  return { order, label: order >= LIKELY_FROM ? "likely" : "possible", reason: null };
}

/**
 * `jobs` with the best fits first; jobs that fit the same keep the order they came in. `describe`
 * gives what is known about a job.
 */
export function bestFitFirst<T>(
  jobs: readonly T[],
  candidate: Candidate,
  describe: (job: T) => FitJob,
): T[] {
  return jobs
    .map((job) => ({ job, order: fitOf(describe(job), candidate).order }))
    .sort((a, b) => b.order - a.order)
    .map(({ job }) => job);
}

// ─── The chosen set ───────────────────────────────────────────────────────────

/** A person's chosen set has at least this many jobs, when their list has them. */
export const CHOSEN_FLOOR = 20;

export interface Choosable {
  /** The job's fit, or null when none has been worked out. */
  fit: Fit | null;
  /** The person added it by hand. */
  manual: boolean;
  /** Its page couldn't be read, and no description was pasted. */
  unreadable: boolean;
}

/**
 * The jobs an AI scores without being asked: every "likely" one, filled up to `CHOSEN_FLOOR` with
 * the next in the order. A job whose page couldn't be read is passed over, so the next takes its
 * place. Hand-added jobs are always chosen, and don't count towards the floor.
 */
export function chosen<T extends Choosable>(jobs: readonly T[]): Set<T> {
  const picked = new Set<T>(jobs.filter((job) => job.manual));
  const ranked = jobs
    .flatMap((job) =>
      job.manual || job.unreadable || job.fit === null ? [] : [{ job, fit: job.fit }],
    )
    .sort((a, b) => b.fit.order - a.fit.order);
  ranked.forEach(({ job, fit }, place) => {
    if (fit.label === "likely" || place < CHOSEN_FLOOR) picked.add(job);
  });
  return picked;
}
