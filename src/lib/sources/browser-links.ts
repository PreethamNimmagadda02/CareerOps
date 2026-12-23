import type { Job } from "../../types.js";
import { escapeRegExp, foldText, nameKey, unicodeWordPattern } from "../geo/fold.js";
import {
  CTA_LABELS,
  JOB_GENDER_MARKERS,
  JOB_PATH_WORDS,
  JOB_TITLE_ENDINGS,
  JOB_TITLE_WORDS,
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
// Occupational nouns that mark real job titles specifically — unlike
// `words` above (which also matches generic marketing copy: "Platform",
// "AI-powered Solutions"), these rarely appear outside an actual title.
// The final acceptance gate below requires one of these (or a
// job-specific href) rather than the broader, leakier `words` set.
const strongWords =
  /(engineer|architect|developer|scientist|researcher|specialist|manager|coordinator|recruiter|designer|director|counsel|attorney|representative|associate|technician|administrator|consultant|intern\b|lead\b|head of )/i;
const bad =
  /(privacy|terms|cookie|linkedin|instagram|facebook|twitter|youtube|blog|about|contact|login|sign in)/i;
// Anchor labels that are never a job title: apply/nav/CTA chrome duplicated
// next to the real title link, e.g. a separate "Apply Now" button that
// shares the job's own URL.
const genericCta =
  /^(apply( now| today| here)?|join( today| now| our team| us)?|learn more|read more|view (more|all|all open positions|all roles|open positions|open roles)|see (more|all|all jobs)|clear all|explore|get started|sign up|subscribe|our values|talent community)$/i;
// Locale switchers rendered as "<language> (<Language>)" links.
const localeSwitcher = /^[\p{L}\s]{1,20}\s*\([\p{L}\s]{1,20}\)$/u;

/** What the word lists say about a folded label or path, built on first use. */
interface OtherLanguages {
  /** A job-title noun, as a whole word. */
  titleWord: RegExp;
  /** The end of a longer word that is a compound job title ("Softwareentwickler"). */
  titleEnding: RegExp;
  /** A gender marker in brackets or as the title's last token ("(m/w/d)", "H/F"). */
  genderMarker: RegExp;
  /** A job-page word in a folded URL path. */
  jobPath: RegExp;
  /** A legal or sign-in word. */
  notAJob: RegExp;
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
  const markers = alternation(JOB_GENDER_MARKERS);
  otherLanguages = {
    titleWord: unicodeWordPattern(JOB_TITLE_WORDS),
    // A letter must come right before the ending, so a whole word is left to titleWord: "Unsere
    // Mitarbeiter" is not a title, "Vertriebsmitarbeiter" is.
    titleEnding: new RegExp(
      `(?<=[\\p{L}\\p{M}\\p{N}])(?:${alternation(JOB_TITLE_ENDINGS)})(?![\\p{L}\\p{M}\\p{N}])`,
      "u",
    ),
    // After some text, in brackets or as the last token. "M/V Ever Given fleet" has it first: a ship.
    genderMarker: new RegExp(
      `[\\p{L}\\p{M}\\p{N}][\\s\\S]*?(?:[(\\[]\\s*(?:${markers})\\s*[)\\]]|(?<![\\p{L}\\p{M}\\p{N}/])(?:${markers})[\\s\\p{P}]*$)`,
      "u",
    ),
    jobPath: unicodeWordPattern(JOB_PATH_WORDS),
    notAJob: unicodeWordPattern(NOT_A_JOB_WORDS),
    buttons: new Set(CTA_LABELS),
  };
  return otherLanguages;
}

/** The folded text names a role: a job-title noun, a compound ending, or a gender marker. */
function roleWord(folded: string): boolean {
  const { titleWord, titleEnding, genderMarker } = languages();
  return titleWord.test(folded) || titleEnding.test(folded) || genderMarker.test(folded);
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

/**
 * Decide which of the links a careers page reported are job postings. The page
 * only gathers facts about each link; every judgement lives here, where it can
 * be tested without a browser.
 *
 * Links come in page order. One job is kept per href: a title read from the
 * link's own text beats one taken from the card around a generic "Apply" link,
 * and between two of the same kind the longer title wins, keeping the position
 * of the first link seen. At most `cap` jobs are returned, counted after that
 * de-duplication.
 */
export function pickJobLinks(
  anchors: readonly PageAnchor[],
  ctx: { company: string; pageUrl: string; cap: number },
): Job[] {
  const byHref = new Map<string, Job & { fromAnchorText: boolean }>();
  for (const anchor of anchors) {
    const { href, lines, parentText, samePage, listLevels } = anchor;
    // Path+query+hash only — a domain like "wise.jobs" or "career.acme.com"
    // would otherwise make every single link on the whole site look
    // job-shaped to the loose href check below.
    const hrefPath = href.replace(/^[a-z]+:\/\/[^/]+/i, "");
    const rawText = lines[0] || "";
    const anchorMetaLocation = lines
      .slice(1)
      .filter((l) => l !== "·" && !genericCta.test(l) && !/^apply\b/i.test(l) && !isButtonLabel(l))
      .join(", ")
      .slice(0, 120);

    // Same-page CTA anchors (nav links, "#section" jumps) are never job
    // postings unless their own text is a strong job-title signal.
    if (samePage && !words.test(rawText) && !roleWord(foldText(rawText))) continue;

    const rawStripped = rawText.replace(/^[↳→▸›»\-•*\s]+/, "").trim();
    const anchorIsGeneric = isGenericLabel(rawStripped);
    const title = anchorIsGeneric ? parentText.slice(0, 140) : rawText;
    if (!title || title.length > 180 || (title.length < 8 && !roleWord(foldText(title)))) continue;
    if (anchorIsGeneric) {
      const titleStripped = title.replace(/^[↳→▸›»\-•*\s]+/, "").trim();
      if (isGenericLabel(titleStripped)) continue;
    }
    const foldedTitle = foldText(title);
    const decodedPath = safeDecode(hrefPath);
    const { notAJob, jobPath } = languages();
    const namesRole = roleWord(foldedTitle);
    // A legal or sign-in word only rules a link out when the title names no role, in any language:
    // "Referent Datenschutz (m/w/d)" and "Software Engineer" are jobs whatever their path says. The
    // path is read with its hyphens as spaces ("mentions-legales").
    const legal =
      !namesRole &&
      !strongWords.test(title) &&
      (notAJob.test(foldedTitle) || notAJob.test(nameKey(decodedPath)));
    if (bad.test(title) || bad.test(href) || legal) continue;
    if (
      !strongWords.test(title) &&
      !/(job|career|greenhouse|ashby|lever|workable|workday|apply)/i.test(hrefPath) &&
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
      (parentText === title ? "" : parentText.replace(title, "").trim().slice(0, 120));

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

  return [...byHref.values()]
    .slice(0, ctx.cap)
    .map(({ fromAnchorText: _fromAnchorText, ...row }) => row);
}
