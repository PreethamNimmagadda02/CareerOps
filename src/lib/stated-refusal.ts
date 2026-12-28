/**
 * Whether a job description says outright that it won't take someone who needs a visa sponsor.
 *
 * When a job is scored, the model quotes what the posting says about visas and the app checks the
 * quote (eligibility.ts). A scan has no model to ask, so this reads the description itself, and
 * strictly: only a plain statement counts. A question on the application form ("Will you require
 * sponsorship?"), a "may not", and "we can't sponsor every role" all leave the job in.
 * English wording only; any other language is left for scoring. Pure.
 */
import type { EligibilityFacts } from "./eligibility.js";
import { placeInfo } from "./geo/places.js";
import { fold } from "./text-language.js";

const TOPIC = /sponsor|citizen|clearance|\bu\.?s\.? persons?\b/;

/** Sentences and lines, and never a cut inside "U.S. citizen". */
const SENTENCE_END = /\n+|(?<=[a-z)\]”"][.!?])\s+(?=["“(]?\p{Lu})/u;
const LONGEST_SENTENCE = 700;

const NOT_A_STATEMENT = [
  // Asked of the applicant, not said by the employer.
  /\?/,
  /^\W*(?:will|would|do|does|are|is|have|can|could) (?:you|your)\b/,
  /^\W*(?:if|please (?:mark|indicate|select|confirm|specify))\b/,
  /\bmark ['"“‘]?(?:yes|no)\b/,
  // Said of some jobs or people only.
  /\b(?:may|might|some|certain|every|all|select|generally|typically|unless|case[- ]by[- ]case|outside|if (?:needed|required|applicable))\b/,
  // A colleague, not a visa.
  /\b(?:executive|project|program(?:me)?|c-level|c-suite|business) sponsor/,
  // Said of the employer's government work only.
  /^\W*for (?:usg|(?:u\.?s\.? )?(?:government|federal))\b/,
  // Only wished for.
  /\b(?:prefer\w*|plus|nice[- ]to[- ]have|bonus|desired|desirable|beneficial|not (?:necessary|required)|ideally)\b/,
  /\b(?:regardless of|without regard|discriminat\w+|equal (?:employment )?opportunit\w+|protected status)\b/,
  /\bexport licen[sc]/,
];

const VISA = String.raw`(?:(?:any|new|future|employment|employer|work|immigration|visa|h-?1b|company)[ -]?(?:based )?){0,4}`;
const NOT_ABLE = String.raw`(?:not|unable to|cannot|can['’]?t|won['’]?t|don['’]?t|doesn['’]?t|isn['’]?t|aren['’]?t|no longer)`;
const US = String.raw`(?:u\.?s\.?a?|united states|american)`;
/** The end of `US`: a word's, or the dot of "U.S.", which "Top Secret" may follow without a space. */
const US_END = String.raw`(?:\b|(?<=\.))`;

const REFUSALS = [
  // "We are unable to sponsor", "does not provide visa support or sponsorship".
  new RegExp(String.raw`\b${NOT_ABLE}\b[^.;:]{0,70}\bsponsor(?:s|ship|ing)?\b(?! for an export)`),
  // "No visa sponsorship", "Sponsorship is not offered".
  new RegExp(String.raw`(?:^|[^\w-])no ${VISA}sponsorship\b`),
  new RegExp(String.raw`\bsponsorship\b[^.;:]{0,30}\b(?:is|are|be)? ?(?:not|n['’]t|unavailable)\b`),
  // "Must be authorized to work without the need for sponsorship".
  new RegExp(
    String.raw`\b(?:must|need|require[sd]?|only|legal(?:ly)?|authori[sz]\w+|right to work)\b[^.;]{0,120}\bwithout\b[^.;]{0,40}\bsponsorship\b`,
  ),
  // "US citizenship required", "must be a U.S. citizen", "U.S. persons only".
  new RegExp(String.raw`\b${US} citizenship\b[^.;]{0,60}\b(?:required|mandatory|must)\b`),
  new RegExp(
    String.raw`\b(?:must|required to|only)\b[^.;]{0,40}\b(?:be|hire|employ|consider)\b[^.;]{0,30}\b${US} (?:citizens?|persons?)\b`,
  ),
  new RegExp(String.raw`\b${US} (?:citizens?|persons?)\b[^.;]{0,20}\bonly\b`),
  // Only a citizen can be given a US security clearance.
  new RegExp(
    String.raw`\b(?:must|require[sd]?|eligib\w+|ability|able|active|current)\b[^.;]{0,90}\b${US}${US_END}[^.;]{0,40}\bclearance\b`,
  ),
];

/** A refusal that only the right to work in the US answers: citizenship, or a US clearance. */
const NEEDS_US = new RegExp(
  String.raw`\b${US}${US_END}[^;]{0,60}\b(?:citizen\w*|persons?|clearance)\b`,
);

/** A heading over what is only wished for ("Nice to have", "Preferred qualifications"). */
const WISHES =
  /^\W*(?:preferred|desired|bonus|ideally|nice[- ]to[- ]haves?|what we value)\b|\b(?:sets? you apart|stand out)\b/;
/** A heading that ends such a list. */
const END_OF_WISHES =
  /^\W*(?:minimum|basic|required?|requirements?|qualifications|must[- ]haves?|who you are|about|what (?:we|you)|your|responsibilities|benefits|perks|compensation|salary|why)\b/;
const LONGEST_HEADING = 60;
/** What makes a sentence a condition even among the wishes. */
const A_CONDITION =
  /\b(?:must|requir\w+|mandatory|only|no|not|cannot|unable|unavailable)\b|n['’]t\b/;

/** "Must be a U.S. person or otherwise eligible for an export licence" leaves a way in. */
const LEAVES_A_WAY = /\bor (?:otherwise|be (?:able|eligible)|are eligible|eligible|able)\b/;

const SPONSORS =
  /\bwe (?:do |can |will |also |are (?:able|happy|open) to |['’]re happy to )*sponsor (?:visas?|work|h-?1b|employment|international|immigration)|\b(?:visa )?sponsorship (?:is )?(?:available|offered|provided|possible)\b|\bhappy to sponsor\b|\bdo sponsor\b|\bsponsors? immigration\b/;

/** The words with which the description turns away anyone who needs a visa sponsor, or null. */
export function statedRefusal(description: string): string | null {
  let refusal: string | null = null;
  let wishes = false;
  for (const sentence of description.split(SENTENCE_END)) {
    const text = fold(sentence).trim();
    if (text.length <= LONGEST_HEADING) {
      if (WISHES.test(text)) wishes = true;
      else if (END_OF_WISHES.test(text)) wishes = false;
    }
    if (text.length > LONGEST_SENTENCE || !TOPIC.test(text)) continue;
    // One that also says it sponsors is settled when the job is scored.
    if (SPONSORS.test(text) && !text.includes("?")) return null;
    if (refusal !== null || NOT_A_STATEMENT.some((pattern) => pattern.test(text))) continue;
    if (wishes && !A_CONDITION.test(text)) continue;
    if (REFUSALS.some((pattern) => pattern.test(text)) && !LEAVES_A_WAY.test(text)) {
      refusal = sentence.trim();
    }
  }
  return refusal;
}

/** A security clearance, in a title. "Customs Clearance Agent" clears goods. */
const CLEARANCE_TITLE =
  /\bts\/sci\b|\btop[- ]secret\b|\b(?:active|secret|security)[- ]clearance\b|\bclearance (?:eligible|required)\b/i;

/**
 * What `statedRefusal` found, as the facts scoring would store, so one rule judges both. A title
 * that asks for a security clearance says it too: a state clears its own citizens.
 *
 * "Remote", for US citizens only, names no country but in those words: it needs the right to work
 * in the US. `location` is where the job is; one that names a country already says it.
 */
export function refusalFacts(
  description: string,
  title = "",
  location = "",
): EligibilityFacts | null {
  const quote = CLEARANCE_TITLE.test(title) ? title.trim() : statedRefusal(description);
  if (quote === null) return null;
  const forUs = NEEDS_US.test(fold(quote)) && placeInfo(location).namedCountries.length === 0;
  return {
    sponsorship: { value: "no", quote },
    workAuthorization: forUs ? { value: ["United States"], quote } : { value: [], quote: null },
    minYears: { value: null, quote: null },
    clearance: { value: false, quote: null },
    remoteScope: { value: "not_remote", quote: null },
    languages: { value: [], quote: null },
  };
}
