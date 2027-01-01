/**
 * The two words a job and a person are compared on before any score: the level, on one ladder, and
 * the field of work, from one fixed list. The AI names both for a posting (src/lib/job-facts.ts);
 * for a person they are worked out here, from the titles of the jobs on their CV and their years.
 *
 * Pure and synchronous. The word tables are a starting point, tuned against the chooser check
 * (openwiki/testing/chooser-check.md): run it again after changing them.
 */
import { titleText } from "./title-words.js";

/** The ladder, lowest first. "manager" is a manager of people, not of a product or an account. */
export const LEVELS = ["intern", "junior", "mid", "senior", "lead", "manager", "director"] as const;
export type Level = (typeof LEVELS)[number];

export const FIELDS = [
  "software",
  "data-ai",
  "product",
  "design",
  "marketing",
  "sales",
  "customer-support",
  "finance",
  "operations",
  "people-hr",
  "legal",
  "hardware",
  "science-research",
  "healthcare",
  "other",
] as const;
export type Field = (typeof FIELDS)[number];

export function isLevel(value: unknown): value is Level {
  return typeof value === "string" && (LEVELS as readonly string[]).includes(value);
}

export function isField(value: unknown): value is Field {
  return typeof value === "string" && (FIELDS as readonly string[]).includes(value);
}

/**
 * Where each level stands. Leading and managing share a rung: they are two tracks from "senior",
 * so a senior person's first team is one step up, as a staff role is.
 */
const RUNG: Readonly<Record<Level, number>> = {
  intern: 0,
  junior: 1,
  mid: 2,
  senior: 3,
  lead: 4,
  manager: 4,
  director: 5,
};

/** How many steps `job` is above `person` on the ladder; negative when below. */
export function stepsAbove(job: Level, person: Level): number {
  return RUNG[job] - RUNG[person];
}

/** The fields people move between without changing the kind of work they do, each pair once. */
const NEAR_FIELDS: readonly (readonly [Field, Field])[] = [
  ["software", "data-ai"],
  ["software", "hardware"],
  ["software", "product"],
  ["data-ai", "product"],
  ["data-ai", "science-research"],
  ["design", "product"],
  ["design", "marketing"],
  ["marketing", "product"],
  ["marketing", "sales"],
  ["sales", "customer-support"],
  ["customer-support", "operations"],
  ["finance", "operations"],
  ["people-hr", "operations"],
  ["operations", "product"],
  ["hardware", "science-research"],
  ["healthcare", "science-research"],
];

/** Whether `a` and `b` are two fields close enough that a job in one suits a person from the other. */
export function isNearField(a: Field, b: Field): boolean {
  return NEAR_FIELDS.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
}

// ─── Level ───────────────────────────────────────────────────────────────────

const DIRECTOR_WORDS =
  /\b(?:director|vp|svp|evp|vice president|president|head|chief|cto|ceo|cfo|coo|cmo|cpo|cio|ciso)\b/;
const INTERN_WORDS =
  /\b(?:interns?|internship|trainee|apprentice|apprenticeship|working student|werkstudent|co-op)\b/;
/**
 * "Manager" after one of these names what is looked after, not a team: a Product Manager or a Key
 * Account Manager is placed by their years, like anyone whose title names no level.
 */
const MANAGES_NO_TEAM =
  /\b(?:product|project|program|programme|accounts?|marketing|community|brand|content|campaign|category|growth|partner|partnerships?|relationship|case|media|success|sales|business development|territory|area|portfolio|events?|seo|pr|communications|engagement|client|vendor|release|risk|compliance) manager\b/;
const MANAGER_WORDS = /\b(?:manager|mgr)\b/;
/**
 * Grades, not teams or seats on the board: what Indian firms and banks call people some years in.
 * An Assistant Manager may be three years out of college, and an Assistant Vice President is no
 * director. Such a title names no level, so their years say where they stand.
 */
const GRADE_WORDS =
  /\b(?:assistant|asst\.?|deputy|dy\.?|associate) (?:[\p{L}&]+ ){0,2}(?:manager|mgr)\b|\b(?:assistant|asst\.?|associate) (?:vice president|vp)\b|\bavp\b/u;
/** "Staff" is a level only before a maker's job: a Staff Nurse and a Staff Accountant are not leads. */
const LEAD_WORDS =
  /\b(?:principal|distinguished)\b|\bstaff (?:[\p{L}+#./-]+ ){0,2}(?:engineer|developer|scientist|designer|researcher|architect|sre)\b|\blead\b(?! (?:generation|gen|qualification|management|development|nurturing)\b)/u;
const SENIOR_WORDS = /\b(?:senior|snr)\b/;
const JUNIOR_WORDS =
  /\b(?:junior|associate|entry[- ]level|graduate|freshers?|new grad|early career)\b/;
const MID_WORDS = /\b(?:mid|mid-level|midlevel|intermediate)\b/;
/** "Software Engineer II": the number a company puts after the job. */
const NUMBERED: ReadonlyArray<readonly [RegExp, Level]> = [
  [/\b(?:iv|v|4|5)$/, "lead"],
  [/\b(?:iii|3)$/, "senior"],
  [/\b(?:ii|2)$/, "mid"],
  [/\b(?:i|1)$/, "junior"],
];

/** The level a job title names, or null: "Senior Backend Engineer" → "senior". */
export function levelOfTitle(title: string): Level | null {
  const text = titleText(title);
  if (!text) return null;
  if (GRADE_WORDS.test(text)) return null;
  if (DIRECTOR_WORDS.test(text)) return "director";
  if (INTERN_WORDS.test(text)) return "intern";
  if (MANAGER_WORDS.test(text) && !MANAGES_NO_TEAM.test(text)) return "manager";
  if (LEAD_WORDS.test(text)) return "lead";
  if (SENIOR_WORDS.test(text)) return "senior";
  if (JUNIOR_WORDS.test(text)) return "junior";
  if (MID_WORDS.test(text)) return "mid";
  // The number belongs to the job, which comes before any team or place: "Engineer II, Payments".
  const [job = ""] = text.split(/[,;:|()[\]]|\s-+\s/);
  for (const [pattern, level] of NUMBERED) if (pattern.test(job.trim())) return level;
  return null;
}

function levelOfYears(years: number): Level {
  if (years < 3) return "junior";
  if (years < 6) return "mid";
  if (years < 10) return "senior";
  return "lead";
}

/**
 * A person's level from their years of work and the titles of their jobs, newest first. The newest
 * title wins when it names a level. A junior word is the exception: "Associate" is what some firms
 * call people with seven years, so it never puts anyone below their years. Someone who has only
 * interned is looking for junior work. Null when nothing is known.
 */
export function levelOf(years: number | null, titles: readonly string[]): Level | null {
  const byYears = years === null ? null : levelOfYears(years);
  const newest = titles[0];
  const named = newest === undefined ? null : levelOfTitle(newest);
  if (named === null) return byYears;
  if (named === "intern" || named === "junior") return byYears ?? "junior";
  return named;
}

// ─── Field ───────────────────────────────────────────────────────────────────

const RECRUITING = /\b(?:recruit(?:er|ers|ing|ment)|sourcer|talent)\b/;
const PRODUCT =
  /\bproduct (?:manager|owner|management|lead|director|strategist|operations|analyst|head)\b|\b(?:head|vp|director|chief) of product\b|\b(?:vp|director|head), product\b|\b(?:apm|cpo)\b/;
const SALES_ENGINEER = /\b(?:sales|presales|pre-sales|solutions?) engineer(?:ing|s)?\b/;
const SUPPORT =
  /\b(?:customer (?:support|success|service|experience|care|operations)|support (?:engineer|specialist|agent|analyst|representative|associate|executive|lead|manager)|technical support|tech support|helpdesk|help desk|service desk|call cent(?:er|re)|client (?:services?|success|support))\b/;
/** Someone who builds: their field is told by what they build, not by the business it is for. */
const BUILDER =
  /\b(?:engineers?|engineering|developers?|programmers?|sde|sdet|swe|sre|devops|devsecops)\b/;
const DATA_AI =
  /\b(?:data (?:scientist|science|engineer|engineering|analyst|analytics|architect|platform|modell?er)|ml|mlops|llm|genai|nlp|deep learning|computer vision|business intelligence|bi (?:developer|analyst|engineer)|statistician|applied scientist|analytics engineer)\b/;
const DATA_AI_LOOSE = /\b(?:ai|analytics|quantitative (?:analyst|researcher))\b/;
const HARDWARE =
  /\b(?:hardware|asic|fpga|vlsi|rtl|silicon|chip|system-on-chip|pcb|analog|mixed-signal|design verification|physical design|design engineer|circuit|electrical|electronics?|mechanical|mechatronics|rf|firmware|semiconductor|dft)\b/;
/** Engineers of things this list of fields has no word for: their field can't be told from here. */
const OTHER_ENGINEERING =
  /\b(?:civil|chemical|structural|process|petroleum|mining|environmental|geotechnical|construction|manufacturing|industrial|production|plant|maintenance|aerospace|automotive|marine|biomedical|materials?|quality|safety|hvac|piping|instrumentation|site|field|project|service|building|water|energy|power|nuclear|agricultural|textile|packaging|validation)\b/;

/** For titles that name no builder. The first that matches wins, so the order is part of the table. */
const FIELD_WORDS: ReadonlyArray<readonly [Exclude<Field, "other">, RegExp]> = [
  [
    "people-hr",
    /\b(?:hr|hrbp|human resources?|people (?:partner|operations|ops|team|experience|analytics|business partner|success|manager|lead)|learning (?:and|&) development|l&d|compensation|payroll|employer brand(?:ing)?|head of people|chief people officer)\b/,
  ],
  [
    "legal",
    /\b(?:legal|counsel|attorney|lawyer|paralegal|solicitor|compliance|company secretary|regulatory affairs)\b/,
  ],
  [
    "healthcare",
    /\b(?:nurse|nursing|physician|doctor|surgeon|pharmacist|pharmacy|therapist|physiotherapist|dentist|radiologist|paramedic|caregiver|clinician|medical officer|clinical (?:research|trial|specialist|associate|lead|nurse|pharmacist))\b/,
  ],
  ["data-ai", DATA_AI],
  [
    "finance",
    /\b(?:financ(?:e|ial)|accountant|accounting|accounts (?:payable|receivable)|controller|treasury|audit(?:or|ing)?|tax|taxation|fp&a|bookkeep(?:er|ing)|investment|credit|underwrit(?:er|ing)|actuar(?:y|ial)|cfo|equity research|banking|banker)\b/,
  ],
  [
    "marketing",
    /\b(?:marketing|marketer|seo|sem|brand|copywriter|copywriting|social media|communications|public relations|demand generation|lead generation|content (?:writer|strategist|manager|marketing|creator|lead|specialist|editor)|growth (?:manager|marketer|marketing|lead|hacker)|campaign|community manager)\b/,
  ],
  ["customer-support", SUPPORT],
  [
    "sales",
    /\b(?:sales|account executive|account manager|key account|business development|bdr|sdr|presales|pre-sales|partnerships?|revenue)\b/,
  ],
  [
    "design",
    /\b(?:designer|ux|ui|design|art director|creative director|illustrator|graphic|visual|animator)\b/,
  ],
  ["data-ai", DATA_AI_LOOSE],
  [
    "science-research",
    /\b(?:scientist|researcher|research (?:associate|assistant|fellow|scientist)|postdoc(?:toral)?|laboratory|lab (?:technician|manager|assistant)|biolog(?:ist|y)|chemist|chemistry|physicist|r&d)\b/,
  ],
  [
    "operations",
    /\b(?:operations?|supply chain|logistics|procurement|warehouse|fulfil?lment|inventory|program(?:me)? manager|project (?:manager|coordinator|lead)|scrum master|delivery manager|strategy|chief of staff|office manager|administrator|executive assistant|business analyst)\b/,
  ],
  [
    "software",
    /\b(?:software|qa|tester|sysadmin|dba|cybersecurity|it (?:support|administrator|specialist|manager)|(?:solutions?|software|cloud|enterprise|technical|security|systems?|platform|application|infrastructure|network) architect|scrum|technical program manager)\b/,
  ],
  ["hardware", HARDWARE],
];

/**
 * The field a job title belongs to, or null when it can't be told. Never "other": that is the
 * AI's word for a posting that fits none of the fields, and nothing a title alone can show.
 */
export function fieldOfTitle(title: string): Exclude<Field, "other"> | null {
  const text = titleText(title);
  if (!text) return null;
  // The job comes before what it is about: a Software Engineering Recruiter recruits.
  if (RECRUITING.test(text)) return "people-hr";
  if (PRODUCT.test(text)) return "product";
  if (SALES_ENGINEER.test(text)) return "sales";
  if (SUPPORT.test(text)) return "customer-support";
  if (BUILDER.test(text)) {
    if (DATA_AI.test(text)) return "data-ai";
    if (HARDWARE.test(text)) return "hardware";
    if (OTHER_ENGINEERING.test(text)) return null;
    return "software";
  }
  for (const [field, words] of FIELD_WORDS) if (words.test(text)) return field;
  return null;
}
