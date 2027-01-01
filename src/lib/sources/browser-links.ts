import type { Job } from "../../types.js";
import { escapeRegExp, foldText, nameKey, unicodeWordPattern } from "../geo/fold.js";
import {
  CTA_LABELS,
  JOB_GENDER_MARKERS,
  JOB_PATH_WORDS,
  JOB_TITLE_ENDINGS,
  JOB_TITLE_WORDS,
  NOT_A_JOB_PATH_WORDS,
  NOT_A_JOB_WORDS,
} from "../world-words.js";
import { safeDecode } from "./shared.js";

/**
 * What the page reports for one link that passed the structural filter (a
 * repeated card class, or a job-specific href).
 */
export interface PageAnchor {
  /** Absolute URL. */
  href: string;
  /** The link's innerText lines, whitespace-collapsed, empties dropped. */
  lines: string[];
  /**
   * The nearest li/article/tr/div text, collapsed, or `lines[0]` when there is
   * none or it is over 600 characters (a wrapper around the whole listing, not
   * this one job's card).
   */
  parentText: string;
  /** The href without `#…` equals the page URL without `#…`. */
  samePage: boolean;
  /**
   * For the link and up to 4 ancestors, nearest first, stopping before an
   * element whose text is over 2,000 characters: that element's li texts,
   * collapsed, non-empty, at most 40 characters.
   */
  listLevels: string[][];
}

const words =
  /(engineer|architect|developer|machine learning|software|backend|platform|solutions|forward deployed|deployed|ai|ml|llm|agent|automation)/i;
// Whole words that name a job. Stricter than the two lists around it, which also match inside a word
// ("DeveloperAccess"), and it knows the jobs that aren't engineering. The second line was added
// from the titles job boards list: each word named over a hundred jobs the first line missed, and
// no menu link a careers page gave. "Partner", "principal", "agent", "staff" and "graduate" name
// jobs too, but menu links as often ("Partner Directory"), so they are left out.
const jobName = new RegExp(
  "\\b(?:engineer|architect|developer|scientist|researcher|specialist|manager|coordinator|recruiter|designer|director|counsel|attorney|representative|associate|technician|administrator|consultant|intern|lead|executive|analyst|officer|trader|accountant|assistant|advis[eo]r|head of" +
    "|leader|supervisor|operator|driver|expert|internship|strategist|president|planner|marketeer|handler|trainer|trainee|inspector|producer|therapist|buyer|nurse|machinist|controller|mechanic|chef|coach|programmer|ambassador|advocate|editor|writer|auditor|apprentice|member of technical staff|chief of staff)\\b",
  "i",
);
// The number or id one job has in its address.
const jobNumber = /\d{4,}|[0-9a-f]{8}-[0-9a-f]{4}-/i;
// Occupational nouns that mark real job titles specifically — unlike
// `words` above (which also matches generic marketing copy: "Platform",
// "AI-powered Solutions"), these rarely appear outside an actual title.
// The final acceptance gate below requires one of these (or a
// job-specific href) rather than the broader, leakier `words` set.
const strongWords =
  /(engineer|architect|developer|scientist|researcher|specialist|manager|coordinator|recruiter|designer|director|counsel|attorney|representative|associate|technician|administrator|consultant|intern\b|lead\b|head of )/i;
const bad =
  /(privacy|terms|cookie|linkedin|instagram|facebook|twitter|youtube|blog|about|contact|login|sign in)/i;
// A job-looking URL path (or query): the English words every careers site's job links carry.
const englishJobPath = /(job|career|greenhouse|ashby|lever|workable|workday|apply)/i;
// Anchor labels that are never a job title: apply/nav/CTA chrome duplicated
// next to the real title link, e.g. a separate "Apply Now" button that
// shares the job's own URL.
const genericCta =
  /^(apply( now| today| here)?|join( today| now| our team| us)?|learn more|read more|view (more|all|all open positions|all roles|open positions|open roles|position|role)|see (more|all|all jobs)|clear all|explore|get started|sign up|subscribe|our values|talent community)$/i;
// Locale switchers rendered as "<language> (<Language>)" links.
const localeSwitcher = /^[\p{L}\s]{1,20}\s*\([\p{L}\s]{1,20}\)$/u;

// A card's first line that is the employer's department, not the job ("Software Engineering" above
// "Application Developer").
const department =
  /^(?:(?:software |hardware |enterprise )?(?:engineering|development|operations)|(?:product |project )?management|data science|research|design|product|architecture|cloud|security|consulting|sales|marketing|finance|legal|support|technology|(?:infrastructure|information) (?:&|and) technology)$/i;
// When it was posted, and the button that opens it: neither says where the job is.
const postedWhen = /^posted\b.*\b(?:ago|today|yesterday)$/i;
const viewButton = /\s*\bview(?: job| role| details)?\s*[→›»]?$/i;

/** What the word lists say about a folded label or path, built on first use. */
interface OtherLanguages {
  /** A job-title noun, as a whole word. */
  titleWord: RegExp;
  /** The end of a longer word that is a compound job title ("Softwareentwickler"). */
  titleEnding: RegExp;
  /** A gender marker word such as "m/w/d" or "h/f", on its own (not part of a longer word). */
  plainMarker: RegExp;
  /** A gender marker that brings its own brackets: "(gn)", "(all genders)". */
  bracketedMarker: RegExp;
  /** A job-page word in a folded URL path. */
  jobPath: RegExp;
  /** A legal or sign-in word, for a title. */
  notAJob: RegExp;
  /**
   * The same words plus the ones that only count in a path (agb, cgu, cgv, connexion): acronyms
   * that are something else in a title, and "connexion", which is an English word too.
   */
  notAJobPath: RegExp;
  /** Whole labels that are buttons. */
  buttons: ReadonlySet<string>;
}

let otherLanguages: OtherLanguages | undefined;

/** The words as one escaped alternation, longest first so a longer word wins over its own prefix. */
function alternation(words: readonly string[]): string {
  return [...words]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join("|");
}

function languages(): OtherLanguages {
  if (otherLanguages) return otherLanguages;
  const bracketed = JOB_GENDER_MARKERS.filter((marker) => marker.startsWith("("));
  const plain = JOB_GENDER_MARKERS.filter((marker) => !marker.startsWith("("));
  otherLanguages = {
    titleWord: unicodeWordPattern(JOB_TITLE_WORDS),
    // A letter (or a letter and one hyphen) must come right before the ending, so a whole word is
    // left to titleWord: "Unsere Mitarbeiter" is not a title, "Vertriebsmitarbeiter" and
    // "Lager-Mitarbeiter" are.
    titleEnding: new RegExp(
      `(?<=[\\p{L}\\p{M}\\p{N}]-?)(?:${alternation(JOB_TITLE_ENDINGS)})(?![\\p{L}\\p{M}\\p{N}])`,
      "u",
    ),
    // The marker alone; where it stands in the title is judged by hasGenderMarker.
    plainMarker: new RegExp(
      `(?<![\\p{L}\\p{M}\\p{N}/])(?:${alternation(plain)})(?![\\p{L}\\p{M}\\p{N}/])`,
      "gu",
    ),
    bracketedMarker: new RegExp(bracketed.length ? alternation(bracketed) : "(?!)", "gu"),
    jobPath: unicodeWordPattern(JOB_PATH_WORDS),
    notAJob: unicodeWordPattern(NOT_A_JOB_WORDS),
    notAJobPath: unicodeWordPattern([...NOT_A_JOB_WORDS, ...NOT_A_JOB_PATH_WORDS]),
    buttons: new Set(CTA_LABELS),
  };
  return otherLanguages;
}

const FIRST_LETTER = /[\p{L}\p{M}\p{N}]/u;
// What may follow a marker that ends a title: only space and punctuation to the end, or a separator
// (a dash, "|" or a comma) before more text. foldText has turned every dash into "-".
const ENDS_TITLE = /^(?:[\s\p{P}]*$|\s*[-|,])/u;

/**
 * The folded text carries a gender marker, which names a role only after some text, and only in
 * brackets, as the last word, or before a separator: "Fahrer (m/w/d)", "Développeur H/F",
 * "Chargé d'affaires H/F - Nantes". "M/V Ever Given fleet" and "Flotte M/V Ever Given" don't count.
 * Each marker is found once, and its place is read from its index: no pass over the text repeats.
 */
function hasGenderMarker(folded: string): boolean {
  const first = folded.search(FIRST_LETTER);
  if (first < 0) return false;
  const { plainMarker, bracketedMarker } = languages();
  for (const found of folded.matchAll(bracketedMarker)) {
    if (found.index > first) return true;
  }
  for (const found of folded.matchAll(plainMarker)) {
    if (found.index <= first) continue;
    const end = found.index + found[0].length;
    if (isBracketed(folded, found.index, end) || ENDS_TITLE.test(folded.slice(end))) return true;
  }
  return false;
}

/** The text between `start` and `end` has an opening bracket just before it and a closing one after. */
function isBracketed(text: string, start: number, end: number): boolean {
  let before = start - 1;
  while (before >= 0 && /\s/.test(text.charAt(before))) before--;
  let after = end;
  while (after < text.length && /\s/.test(text.charAt(after))) after++;
  return "([".includes(text.charAt(before)) && ")]".includes(text.charAt(after));
}

/** The folded text names a role: a job-title noun, a compound ending, or a gender marker. */
function roleWord(folded: string): boolean {
  const { titleWord, titleEnding } = languages();
  return titleWord.test(folded) || titleEnding.test(folded) || hasGenderMarker(folded);
}

/** The label (any case, any accents) is an apply or read-more button in some language. */
function isButtonLabel(label: string): boolean {
  return languages().buttons.has(foldText(label));
}

/** A label that says nothing about the job: too short, a button, or a language switcher. */
function isGenericLabel(stripped: string): boolean {
  return (
    // A role word is never too short: titles in Han, Kana and Hangul are short in characters.
    (stripped.length < 8 && !roleWord(foldText(stripped))) ||
    genericCta.test(stripped) ||
    localeSwitcher.test(stripped) ||
    isButtonLabel(stripped)
  );
}

/** True when the line names a job ("Application Developer"), so not a department itself. */
function isJobName(line: string | undefined): boolean {
  return (
    line !== undefined && (strongWords.test(line) || jobName.test(line)) && !department.test(line)
  );
}

/** The address without its domain, which can hold a job word of its own ("career.acme.com"). */
function pathOf(url: string): string {
  return url.replace(/^[a-z]+:\/\/[^/]+/i, "");
}

/** The link opens a web page, not an email, a phone call or a script. */
function isWebLink(url: string): boolean {
  return /^https?:/i.test(url);
}

/**
 * The link is plainly one job, by its title or by the number in its address. A page with none is
 * most likely a menu whose job list hasn't loaded ("Search jobs", "Turn on Job Alerts").
 */
export function looksLikeJob({ title, url }: Pick<Job, "title" | "url">): boolean {
  if (!isWebLink(url)) return false;
  const path = pathOf(url);
  return (
    jobName.test(title) ||
    roleWord(foldText(title)) ||
    (englishJobPath.test(path) && jobNumber.test(path))
  );
}

/**
 * Decide which of the links a careers page reported are job postings. The page
 * only gathers facts about each link; every judgement lives here, where it can
 * be tested without a browser.
 *
 * Links come in page order. One job is kept per href: a title read from the
 * link's own text beats one taken from the card around a generic "Apply" link,
 * and between two of the same kind the longer title wins, keeping the position
 * of the first link seen.
 *
 * Each link is judged alone here, so a careers site's own menu passes too ("Life at Acme" under
 * /careers/). `jobsOnPage` reads the page as a whole and is what a scan saves.
 */
export function pickJobLinks(
  anchors: readonly PageAnchor[],
  ctx: { company: string; pageUrl: string },
): Job[] {
  const byHref = new Map<string, Job & { fromAnchorText: boolean }>();
  for (const anchor of anchors) {
    const { href, parentText, samePage, listLevels } = anchor;
    if (!isWebLink(href)) continue;
    const underDepartment = department.test(anchor.lines[0] ?? "") && isJobName(anchor.lines[1]);
    const lines = underDepartment ? anchor.lines.slice(1) : anchor.lines;
    // Path+query+hash only — a domain like "wise.jobs" or "career.acme.com"
    // would otherwise make every single link on the whole site look
    // job-shaped to the loose href check below.
    const hrefPath = pathOf(href);
    const rawText = lines[0] || "";
    const anchorMetaLocation = lines
      .slice(1)
      .filter(
        (l) =>
          l !== "·" &&
          !genericCta.test(l) &&
          !/^apply\b/i.test(l) &&
          !isButtonLabel(l) &&
          !postedWhen.test(l),
      )
      .join(", ")
      .slice(0, 120);

    const rawStripped = rawText.replace(/^[↳→▸›»\-•*\s]+/, "").trim();

    // Same-page CTA anchors (nav links, "#section" jumps) are never job
    // postings unless their own text is a strong job-title signal. A label over the 180-character
    // title cap below can never be generic, so its title is the line itself and is dropped either
    // way: it never needs the role-word pattern (slow on long text). The length is the stripped
    // label's, since a line of mostly bullets can be long and still hold a short generic label.
    if (
      samePage &&
      !words.test(rawText) &&
      (rawStripped.length > 180 || !roleWord(foldText(rawText)))
    )
      continue;

    const anchorIsGeneric = isGenericLabel(rawStripped);
    const title = anchorIsGeneric ? parentText.slice(0, 140) : rawText;
    if (!title || title.length > 180 || (title.length < 8 && !roleWord(foldText(title)))) continue;
    if (anchorIsGeneric) {
      const titleStripped = title.replace(/^[↳→▸›»\-•*\s]+/, "").trim();
      if (isGenericLabel(titleStripped)) continue;
    }
    const foldedTitle = foldText(title);
    const decodedPath = safeDecode(hrefPath);
    const { notAJob, notAJobPath, jobPath } = languages();
    const namesRole = roleWord(foldedTitle);
    const jobShapedPath = englishJobPath.test(hrefPath);
    // A legal or sign-in word only rules a link out when the title names no role, in any language:
    // "Referent Datenschutz (m/w/d)" and "Software Engineer" are jobs whatever their path says. A
    // path that already holds an English job word is left alone, since it was a job link before; any
    // other path is read with its hyphens as spaces ("mentions-legales").
    const legal =
      !namesRole &&
      !strongWords.test(title) &&
      (notAJob.test(foldedTitle) || (!jobShapedPath && notAJobPath.test(nameKey(decodedPath))));
    if (bad.test(title) || bad.test(href) || legal) continue;
    if (
      !strongWords.test(title) &&
      !jobShapedPath &&
      !namesRole &&
      !jobPath.test(foldText(decodedPath))
    )
      continue;

    // Look near the anchor for a tag/pill list (locations, departments) —
    // generic "text minus title" slicing can't reliably isolate these.
    let listLocation = "";
    for (const level of listLevels) {
      const items = level.filter((t) => t !== title);
      if (items.length) {
        listLocation = [...new Set(items)].slice(0, 6).join(", ").slice(0, 120);
        break;
      }
    }
    const jobLocation =
      listLocation ||
      anchorMetaLocation ||
      (parentText === title
        ? ""
        : parentText.replace(title, "").replace(viewButton, "").trim().slice(0, 120));

    const fromAnchorText = !anchorIsGeneric;
    const candidate = {
      company: ctx.company,
      title,
      url: href,
      location: jobLocation,
      source: ctx.pageUrl,
      fromAnchorText,
    };
    const existing = byHref.get(href);
    const candidateIsBetter =
      !existing ||
      (candidate.fromAnchorText && !existing.fromAnchorText) ||
      (candidate.fromAnchorText === existing.fromAnchorText &&
        candidate.title.length > existing.title.length);
    if (candidateIsBetter) byHref.set(href, candidate);
  }

  return [...byHref.values()].map(({ fromAnchorText: _fromAnchorText, ...row }) => row);
}

/** This many plain jobs in one place make the other links in that place jobs too. */
const PLAIN_JOBS_FOR_A_PLACE = 2;

/**
 * Where a link's page sits: its site and folder, and the names of its query. The jobs a page lists
 * share one ("/careers/<job>", "?jobs=true&position=<job>"). Null for a page at the top of a site,
 * which is a section of the site, never one job.
 */
function placeOf(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const folders = parsed.pathname.split("/").filter(Boolean);
  const queryNames = [...new Set(parsed.searchParams.keys())].sort();
  if (folders.length < 2 && queryNames.length === 0) return null;
  return `${parsed.host}/${folders.slice(0, -1).join("/")}?${queryNames.join("&")}`;
}

/**
 * The jobs a scan saves from one careers page: at most `cap` of the links `pickJobLinks` kept,
 * counted after its de-duplication and after the links that aren't jobs are left out, so a menu
 * link takes no job's place.
 *
 * A link stays when it is plainly a job by itself (`looksLikeJob`), or when it sits in the same
 * place as `PLAIN_JOBS_FOR_A_PLACE` links that are: a job list names some jobs in ways no word list
 * knows ("Customer Advocate"), and the jobs beside it say what it is.
 */
export function jobsOnPage(
  anchors: readonly PageAnchor[],
  ctx: { company: string; pageUrl: string; cap: number },
): Job[] {
  const links = pickJobLinks(anchors, ctx);
  const plain = new Set(links.filter(looksLikeJob));
  const plainJobsIn = new Map<string, number>();
  for (const link of plain) {
    const place = placeOf(link.url);
    if (place !== null) plainJobsIn.set(place, (plainJobsIn.get(place) ?? 0) + 1);
  }
  const besideJobs = (link: Job): boolean => {
    const place = placeOf(link.url);
    return place !== null && (plainJobsIn.get(place) ?? 0) >= PLAIN_JOBS_FOR_A_PLACE;
  };
  return links.filter((link) => plain.has(link) || besideJobs(link)).slice(0, ctx.cap);
}
