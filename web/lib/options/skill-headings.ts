/**
 * What the heading of a skill group says is in it, so that its dropdown lists those skills first:
 * "Databases & Cloud" is databases, then cloud. Pure and small, for the browser; the skills
 * themselves are `SKILL_GROUPS` in `common.ts`, on the server.
 */
import { searchKey } from "./match";

/**
 * The words a heading is known by, as `searchKey` writes them, the more particular first: a word
 * one row takes is gone for the rows after it, so "software testing" is testing. A `weak` word
 * only counts when its phrase says nothing else: "design tools" are for design.
 */
const HEADINGS = [
  {
    id: "spoken",
    words: "(?:spoken|human|foreign|world) languages?|languages spoken|linguistics?",
  },
  { id: "certificates", words: "certifications?|certificates?|licen[cs]es?" },
  {
    id: "ai",
    words:
      "ai|ml|nlp|llms?|genai|mlops|artificial intelligence|machine learning|deep learning|natural language processing|generative|data science|computer vision",
  },
  { id: "testing", words: "tests?|testing|qa|quality assurance" },
  { id: "basics", words: "data structures?|algorithms?|computer science|fundamentals|concepts" },
  {
    id: "security",
    words: "(?:information |network |application |cloud )?security|cyber ?security|infosec",
  },
  { id: "frontend", words: "front ?end|client side|web design" },
  { id: "backend", words: "back ?end|server side|apis?" },
  { id: "web", words: "full ?stack|web" },
  { id: "mobile", words: "mobile|android|ios" },
  { id: "networking", words: "networks?|networking" },
  { id: "databases", words: "data ?bases?|data ?stores?|storage|sql|no ?sql|[ro]?dbms" },
  {
    id: "cloud",
    words:
      "cloud|dev ?ops|sre|site reliability|infrastructure|infra|ci ?cd|containers?|containeri[sz]ation|deployment|hosting|observability|monitoring|logging",
  },
  { id: "systems", words: "operating systems?|os" },
  {
    id: "data",
    words:
      "big data|data(?: \\w+ing| analysis| analytics| visuali[sz]ation)?|analytics|business intelligence|bi|visuali[sz]ation|reporting|statistics|etl",
  },
  { id: "technical", words: "software (?:engineering|development)" },
  { id: "architecture", words: "architecture|system design" },
  { id: "sales", words: "sales|crm|business development|account management|customer \\w+" },
  {
    id: "marketing",
    words: "marketing|seo|sem|advertising|social media|branding|growth|e ?commerce",
  },
  { id: "product", words: "product(?: management)?" },
  { id: "project", words: "(?:project|program|programme)(?: management)?" },
  {
    id: "accounting",
    words: "accounting|accountancy|accounts|bookkeeping|tax|taxation|audit|auditing",
  },
  { id: "finance", words: "finance|financial|banking|investments?|erp" },
  { id: "hr", words: "hr|human resources?|recruiting|recruitment|talent" },
  { id: "business", words: "business|commercial|operations|consulting|strategy" },
  {
    id: "manufacturing",
    words: "manufacturing|production|industrial|machining|maintenance|quality control",
  },
  {
    id: "engineering",
    words:
      "engineering|cad|mechanical|electrical|electronics?|civil|construction|embedded|hardware|robotics|iot",
  },
  {
    id: "health",
    words: "health ?care|health|clinical|medical|nursing|patients?|pharmacy|pharmaceutical",
  },
  { id: "laboratory", words: "labs?|laboratory|sciences?|scientific|biology|chemistry" },
  { id: "research", words: "research" },
  {
    id: "teaching",
    words: "teaching|education|training|instruction|instructional|classroom|coaching",
  },
  {
    id: "writing",
    words: "writing|editing|editorial|content|journalism|publishing|translation|documentation",
  },
  { id: "leadership", words: "leadership" },
  { id: "communication", words: "communications?|presentation" },
  { id: "people", words: "soft|interpersonal|people|personal|transferable|behaviou?ral" },
  { id: "frameworks", words: "frameworks?|library|libraries" },
  { id: "languages", words: "languages?|programming|coding|scripting" },
  {
    id: "design",
    words: "design|ux|ui|creative|graphics?|visual|adobe|video|photography|multimedia|animation|3d",
  },
  {
    id: "methods",
    words:
      "methodology|methodologies|methods?|process|processes|agile|scrum|practices|ways of working",
  },
  { id: "leadership", words: "management", weak: true },
  {
    id: "tools",
    words: "tools?|tooling|platforms?|software|applications?|office|ides?|version control",
    weak: true,
  },
  { id: "technical", words: "technical|tech|technology|technologies|computer|it", weak: true },
] as const satisfies readonly { id: string; words: string; weak?: boolean }[];

export type SkillGroupId = (typeof HEADINGS)[number]["id"];

const RULES = HEADINGS.map((heading) => ({
  id: heading.id,
  isWeak: "weak" in heading,
  words: new RegExp(`\\b(?:${heading.words})\\b`, "g"),
}));
const IDS: ReadonlySet<string> = new Set(HEADINGS.map(({ id }) => id));
const isSkillGroup = (id: string): id is SkillGroupId => IDS.has(id);

/** The most kinds of skill one heading can ask for. */
const MAX_GROUPS = 4;

/** The kinds one phrase of a heading names, in its order. */
function kindsOf(phrase: string): SkillGroupId[] {
  let left = searchKey(phrase);
  const found: { id: SkillGroupId; at: number; isWeak: boolean }[] = [];
  for (const { id, words, isWeak } of RULES) {
    left = left.replace(words, (match: string, at: number) => {
      found.push({ id, at, isWeak });
      return "_".repeat(match.length);
    });
  }
  const strong = found.filter(({ isWeak }) => !isWeak);
  return (strong.length > 0 ? strong : found).sort((a, b) => a.at - b.at).map(({ id }) => id);
}

/**
 * The kinds of skill a group is for, by its `heading`, as `/api/options` takes them:
 * "databases,cloud". "" when the heading doesn't say. Under a bare "Languages" with a spoken one
 * in it already (`isSpoken` tells), the rest are spoken too.
 */
export function skillGroupOf(
  heading: string,
  items: readonly string[] = [],
  isSpoken: (item: string) => boolean = () => false,
): string {
  const phrases = heading.replace(/\bci\s*\/\s*cd\b/gi, "cicd").split(/[&/,;|()]|\band\b/i);
  const kinds = [...new Set(phrases.flatMap(kindsOf))].slice(0, MAX_GROUPS);
  const isBare = /^languages?$/.test(searchKey(heading));
  return isBare && items.some(isSpoken) ? "spoken" : kinds.join(",");
}

/** `skillGroupOf`'s answer read back; anything else in it is left out. */
export const readSkillGroup = (group: string): SkillGroupId[] =>
  [...new Set(group.split(","))].filter(isSkillGroup).slice(0, MAX_GROUPS);
