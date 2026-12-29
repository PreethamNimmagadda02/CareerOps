/**
 * What a résumé says about the jobs its owner wants, worked out in code from what the AI read:
 * the title they hold, which levels fit their years of work, whether they want remote work, and where. The AI gave
 * different answers for the same facts, and copied the examples it was shown.
 *
 * Pure: the browser imports this too.
 */
import { foldText } from "../../src/lib/geo/fold";
import { placeInfo } from "../../src/lib/geo/places";
import { oneSpelling, sameNouns, splitTitle, withoutLevel } from "../../src/lib/title-words";
import { WORK_SETUPS, type WorkSetup } from "../../src/lib/work-setups";

// ─── Titles ──────────────────────────────────────────────────────────────────

/**
 * The AI's target titles, with the title of the latest job when it is the same kind of work and
 * missing: "Backend Engineer" and "Backend Developer" alone hide most jobs from someone who works
 * as a "Software Engineer". A teacher looking for analyst jobs keeps the analyst titles only.
 */
export function withHeldTitle(titles: readonly string[], held: string | undefined): string[] {
  const title = withoutLevel(held ?? "");
  const { domain, noun } = splitTitle(title);
  const spelled = (text: string) => oneSpelling(foldText(text)).trim();
  if (!domain || !noun || titles.some((each) => spelled(each) === spelled(title))) return [...titles];
  const nouns = sameNouns(noun);
  const sameWork = titles.some((each) => nouns.includes(splitTitle(each).noun ?? ""));
  return sameWork ? [...titles, title] : [...titles];
}

// ─── Level ───────────────────────────────────────────────────────────────────

const TRAINING = ["intern", "internship", "trainee", "apprentice", "working student", "werkstudent"];
const JUNIOR = ["graduate", "new grad", "entry level", "entry-level", "junior", "jr"];
const SENIOR = ["senior", "sr"];
const LEAD = ["lead", "staff", "principal"];
const TOP = ["distinguished", "fellow"];
const MANAGEMENT = ["manager", "head of", "director", "vp", "vice president", "chief", "cto"];

const LEVEL_WORDS: ReadonlySet<string> = new Set(
  [TRAINING, JUNIOR, SENIOR, LEAD, TOP, MANAGEMENT].flat(),
);

/** Words in a title held or wanted that say its owner leads people. */
const LEADS_PEOPLE =
  /\b(?:manager|head|director|vp|vice president|chief|cto|ceo|coo|cfo|founder|president|supervisor)\b/i;

/**
 * The level words to leave out of a search for someone with `years` of work: those of levels well
 * below or above theirs. One level up stays in, as a reasonable stretch. Without readable dates
 * nothing is left out. `titles` are the ones they held and want: a manager's search keeps
 * management titles, an engineer's doesn't.
 */
export function levelsToAvoid(years: number | null, titles: readonly string[]): string[] {
  if (years === null) return [];
  const leads = titles.some((title) => LEADS_PEOPLE.test(title));
  const above =
    years < 3 ? [...SENIOR, ...LEAD, ...TOP] : years < 5 ? ["staff", "principal", ...TOP] : years < 8 ? TOP : [];
  const below = years < 1 ? [] : years < 3 ? TRAINING : [...TRAINING, ...JUNIOR];
  return [...below, ...above, ...(leads ? [] : MANAGEMENT)];
}

/** The words to avoid, from the AI's list with its level words replaced by `levelsToAvoid`. */
export function avoidWords(
  fromAi: readonly string[],
  years: number | null,
  titles: readonly string[],
): string[] {
  const kinds = fromAi.filter((word) => !LEVEL_WORDS.has(word.trim().toLowerCase()));
  return [...levelsToAvoid(years, titles), ...kinds];
}

// ─── Where ───────────────────────────────────────────────────────────────────

const REMOTE = String.raw`(?:remote(?: work| roles?| jobs?| positions?)?|remot[oa]|teletrabajo|teletravail|trabalho remoto|homeoffice|home office)`;
const REMOTE_ONLY = new RegExp(
  [
    String.raw`\b${REMOTE}[ -](?:only|exclusively)\b`,
    String.raw`\b(?:only|exclusively)\b[^.;,]{0,40}\b${REMOTE}\b`,
    String.raw`\b(?:solo|apenas|somente|so|nur|ausschliesslich|uniquement|alleen|soltanto|unicamente|100 ?%)\b[^.;,]{0,25}\b${REMOTE}\b`,
    String.raw`\b(?:fully|100 ?%) remote (?:roles? |jobs? )?only\b`,
  ].join("|"),
);
const NO_REMOTE = new RegExp(
  [
    String.raw`\b(?:no|keine?n?|sin|sem|pas de|non|geen|senza|nessun)[ -](?:(?:fully|full|purely|100 ?%|reinen?s?|vollstandigen?|komplett|totalmente|completamente|entierement|volledig) )?${REMOTE}\b`,
    String.raw`\b(?:not|nicht|niet)\b(?! (?:limited|opposed|averse|against|mind))[^.;,]{0,30}\b${REMOTE}\b`,
    String.raw`\b(?:on[ -]?site|hybrid|in[ -]office|office)(?: (?:or|and|/) (?:on[ -]?site|hybrid|in[ -]office))?(?: roles?| jobs?| work)? only\b`,
    String.raw`\bonly (?:on[ -]?site|hybrid|in[ -]office)\b`,
  ].join("|"),
);

const NOT_ONLY = /\b(?:not|nicht|no|nao|pas|non|niet) (?:only|just|nur|solo|so|uniquement|alleen)\b/g;

/** The setups the text asks for: remote work only, none of it, or every one when it says neither. */
export function statedSetups(text: string | undefined): WorkSetup[] {
  const folded = foldText(text ?? "").replace(NOT_ONLY, "");
  if (NO_REMOTE.test(folded)) return ["hybrid", "on_site"];
  return REMOTE_ONLY.test(folded) ? ["remote"] : [...WORK_SETUPS];
}

/** Said of an employer or a team, not of what the writer wants. */
const ABOUT_OTHERS = /\b(?:teams?|compan(?:y|ies)|startups?|start-ups?|organi[sz]ations?|clients?|customers?|unternehmen|empresas?|equipos?|equipes?)\b/i;

/**
 * The AI's words on remote work, corrected by the résumé's own summary where that settles it: asked
 * about "keine reine Remote-Arbeit", it answered "Remote or on site" one time in two.
 */
export function withStatedSetup(flexibility: string, summary: string): string {
  const settled = (setups: WorkSetup[]) => setups.length < WORK_SETUPS.length;
  if (settled(statedSetups(flexibility))) return flexibility;
  const stated = summary
    .split(/[.;\n]/)
    .filter((sentence) => !ABOUT_OTHERS.test(sentence))
    .map(statedSetups)
    .find(settled);
  if (stated === undefined) return flexibility;
  const rest = flexibility.replace(/\bremote(?:,| or) (?:hybrid or )?on[- ]site\b[;,.]?\s*/i, "").trim();
  return [stated.includes("remote") ? "Remote only" : "On site or hybrid only", rest].filter(Boolean).join("; ");
}

/** A name and nothing else: "Abu Dhabi", "Rio de Janeiro", "東京", but not "the Berlin office". */
const NAME = /^(?!\p{Ll})(?:(?:\p{Lu}|\p{Lo})[\p{L}\p{M}.'’-]*|de|do|da|del|la|of|the|am|an|der|and)(?:\s+(?:(?:\p{Lu}|\p{Lo})[\p{L}\p{M}.'’-]*|de|do|da|del|la|of|the|am|an|der|and))*$/u;

const LEAD_IN =
  /^\s*(?:(?:looking|open|searching)\s+(?:for|to)\s+)?(?:(?:roles?|jobs?|work|positions?|opportunities)\s+)?(?:only\s+)?(?:based\s+)?(?:(?:in|to)\s+)?/i;

/**
 * The places a text lists and says nothing else about: "Dubai or Abu Dhabi, United Arab Emirates".
 * One part that isn't a place the tables know, and the text is about something else.
 */
export function placesOnly(text: string | undefined): string[] {
  for (const clause of (text ?? "").split(/[;\n]|\.\s/)) {
    const parts = clause
      .replace(LEAD_IN, "")
      .split(/\s*(?:,|\/|&|\bor\b|\band\b)\s*/i)
      .map((part) => part.trim())
      .filter(Boolean);
    const known = parts.filter((part) => {
      const { cities, namedCountries, remote } = placeInfo(part);
      return !remote && NAME.test(part) && part.length > 2 && cities.length + namedCountries.length > 0;
    });
    if (parts.length > 0 && known.length === parts.length) return parts;
  }
  return [];
}

/**
 * An address as a résumé writes it, with brackets as commas and full-width or look-alike letters as
 * plain ones: "東京都, ⽇本（Tokyo, Japan）" is four places, not "japan)".
 */
export function plainAddress(location: string | undefined): string | undefined {
  return location
    ?.normalize("NFKC")
    .replace(/[()[\]]/g, ",")
    .replace(/\s*,[\s,]*/g, ", ")
    .replace(/^,\s*|,\s*$/g, "")
    .trim();
}
