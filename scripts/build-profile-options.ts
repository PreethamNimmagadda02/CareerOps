#!/usr/bin/env tsx
/**
 * Makes the lists behind the profile page's dropdowns, `web/lib/options/*-data.json`, from public
 * data. The app ships them, so a search is instant and nothing a user types leaves CareerOps. Only
 * needed to refresh them:
 *
 *   npx tsx scripts/build-profile-options.ts <folder to download to>
 *
 * A file already in the folder isn't downloaded again. Needs `unzip`, and about 200 MB of room.
 *
 *   titles        O*NET (US Department of Labor, CC BY 4.0) and ESCO (European Commission, CC BY 4.0)
 *   skills        O*NET and ESCO
 *   fields        Classification of Instructional Programs 2020 (US Department of Education)
 *   schools       Research Organization Registry (CC0)
 *   companies     Wikidata (CC0)
 *   certificates  Microsoft Learn catalog
 *
 * Each file holds a line for every entry, the likeliest first: what is picked, a detail to show
 * after it, then other names it is found by, separated by "|". `scripts/build-place-options.ts`
 * makes the list of places.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { countryName } from "../src/lib/geo/countries.js";
import { foldText } from "../src/lib/geo/fold.js";

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), "../web/lib/options");
const folder = process.argv[2] ?? "";
if (!folder) {
  console.error("Usage: npx tsx scripts/build-profile-options.ts <folder to download to>");
  process.exit(1);
}
mkdirSync(folder, { recursive: true });

// ── Downloads ────────────────────────────────────────────────────────────────

const at = (file: string) => path.join(folder, file);

/** The file's path, downloaded first unless it is there. */
async function need(file: string, url: string, accept = "*/*"): Promise<string> {
  if (!existsSync(at(file))) {
    const res = await fetch(url, { headers: { Accept: accept, "User-Agent": "option-lists/1.0" } });
    if (!res.ok) throw new Error(`${file}: ${res.status} from ${new URL(url).host}`);
    writeFileSync(at(file), Buffer.from(await res.arrayBuffer()));
  }
  return readFileSync(at(file), file.endsWith(".zip") ? "latin1" : "utf8");
}

/** One member of a downloaded zip file, whose name ends with `name`. */
function unzipped(zip: string, name: string): string {
  const options = { encoding: "utf8", maxBuffer: 1 << 30 } as const;
  return execFileSync("unzip", ["-p", at(zip), `*${name}`], options);
}

/** The rows of a CSV file, by column name. */
function csv(text: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let row: string[] = [];
  let start = 0;
  let quoted = false;
  const cell = (end: number) => {
    const raw = text.slice(start, end).replace(/\r$/, "").replace(/^=/, "");
    row.push(raw.startsWith('"') ? raw.slice(1, -1).replaceAll('""', '"') : raw);
    start = end + 1;
  };
  for (let i = 0; i <= text.length; i++) {
    const char = text[i];
    if (char === '"') quoted = !quoted;
    if (quoted && char !== undefined) continue;
    if (char === "," || char === "\n" || char === undefined) cell(i);
    if (char === "\n" || char === undefined) {
      if (row.length > 1) rows.push(row);
      row = [];
    }
  }
  const [head = [], ...body] = rows;
  return body.map((cells) => Object.fromEntries(head.map((name, i) => [name, cells[i] ?? ""])));
}

/** Every entry of one kind in ESCO's API, 100 a page. */
async function esco(
  type: "occupation" | "skill",
): Promise<Array<{ title: string; kinds: string }>> {
  const found = [];
  for (let page = 0, total = 1; page * 100 < total; page++) {
    const query = new URLSearchParams({ type, language: "en", limit: "100", offset: String(page) });
    const url = `https://ec.europa.eu/esco/api/search?${query}&full=false`;
    const data = JSON.parse(await need(`esco-${type}-${page}.json`, url));
    total = data.total;
    for (const { title, hasSkillType = [] } of data._embedded.results) {
      found.push({ title: String(title), kinds: String(hasSkillType) });
    }
  }
  return found;
}

/** The rows of a Wikidata query, asked of QLever, which answers big ones. */
async function wikidata(file: string, where: string, select = "?c ?name ?links ?iso") {
  const prefixes = [
    "PREFIX wd: <http://www.wikidata.org/entity/>",
    "PREFIX wdt: <http://www.wikidata.org/prop/direct/>",
    "PREFIX wikibase: <http://wikiba.se/ontology#>",
    "PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>",
  ].join(" ");
  const query = `${prefixes} SELECT DISTINCT ${select} WHERE { ${where} }`;
  const url = `https://qlever.dev/api/wikidata?${new URLSearchParams({ query })}`;
  const text = await need(file, url, "text/tab-separated-values");
  return text
    .split("\n")
    .slice(1)
    .filter(Boolean)
    .map((line) => line.split("\t").map((cell) => cell.replace(/^"|"(@\w+)?$/g, "")));
}

// ── Entries ──────────────────────────────────────────────────────────────────

interface Entry {
  value: string;
  detail?: string;
  also?: string[];
}
const key = (text: string) =>
  foldText(text)
    .replace(/[^\p{L}\p{N}+#]+/gu, " ")
    .trim();

function write(name: string, source: string, entries: readonly Entry[]): void {
  const seen = new Set<string>();
  const lines = entries.flatMap(({ value, detail = "", also = [] }) => {
    const own = key(value);
    const id = `${own}|${name === "schools" ? key(detail) : ""}`;
    if (own.length === 0 || seen.has(id) || value.length > 90) return [];
    seen.add(id);
    const others = also.filter((other, i) => {
      const its = key(other);
      return its !== "" && its !== own && also.findIndex((one) => key(one) === its) === i;
    });
    const cells = [value, detail, ...others].map((cell) => cell.replace(/[|\s]+/g, " ").trim());
    return [cells.join("|").replace(/\|+$/, "")];
  });
  const file = path.join(OUT, `${name}-data.json`);
  writeFileSync(file, `${JSON.stringify({ source, items: lines.join("\n") })}\n`);
  console.log(`${String(lines.length).padStart(6)} ${name}`);
}

/** "BD Director (Business Development Director)": both titles, each found by the other. */
function titleEntries(title: string): Entry[] {
  const [, short = title, long = ""] = /^(.*?) \((.*)\)$/.exec(title) ?? [];
  const inFull = { value: long, also: [short] };
  // "CEO (Chief Executive Officer)" is written in full.
  if (/^[A-Z&]{2,5}$/.test(short) && long.length > 6) return [inFull];
  const either = { value: short, also: [long] };
  return long.length > short.length ? [either, inFull] : [either];
}

const SMALL_WORDS = new Set(["and", "of", "in", "for", "the", "to", "or", "with", "on", "at", "a"]);
/** "data entry clerk" as a title: "Data Entry Clerk". Words with a capital keep theirs. */
const asTitle = (text: string) =>
  text.replace(/[^\s/(-]+/g, (word, place: number) =>
    /\p{Lu}/u.test(word) || (place > 0 && SMALL_WORDS.has(word))
      ? word
      : word.replace(/^./u, (first) => first.toUpperCase()),
  );

async function titles(): Promise<Entry[]> {
  // Titles people gave for their own job, then the ones other modern sources list. The rest of
  // O*NET's 45,000 are trades long gone ("Bell-Neck Hammerer").
  const reported = csv(unzipped("onet.zip", "sample_of_reported_titles.csv"));
  const modern = csv(unzipped("onet.zip", "job_titles.csv")).filter(({ "Source(s)": from = "" }) =>
    /\b(01|02|03|09|10)\b/.test(from),
  );
  const common = reported.filter((row) => row["Shown in My Next Move"] === "Y");
  return [
    ...[...common, ...reported].flatMap((row) => titleEntries(row["Reported Job Title"] ?? "")),
    ...modern.flatMap((row) => titleEntries(row["Job Title"] ?? "")),
    ...(await esco("occupation")).map(({ title }) => ({ value: asTitle(title) })),
  ];
}

/** Makers whose name O*NET puts before a product known without it. */
const MAKERS =
  /^(The MathWorks|ESRI|Autodesk|National Instruments|Dassault Systemes|Atlassian|Intuit|Trimble|Grafana Labs|Henry Schein|Corel|Apple|Google(?= (Android|Angular|Looker))|IBM(?= (Terraform|SPSS))|Oracle(?= (Java|PL|Primavera|PeopleSoft))|OpenAI|Bentley) /;

/** O*NET's names for kinds of software, where they say little to a reader. */
const KINDS: Readonly<Record<string, string>> = {
  "Object or component oriented development": "Programming",
  "Web platform development": "Web development",
  "Web page creation and editing": "Web",
  "Database user interface and query": "Database",
  "Database management system": "Database",
  "Data base management system": "Database",
  "Analytical or scientific": "Analysis",
  "Graphics or photo imaging": "Design",
  "Development environment": "Development",
  "Transaction security and virus protection": "Security",
  "Enterprise application integration": "Integration",
  "Business intelligence and data analysis": "Business intelligence",
  "Video creation and editing": "Video",
  "Electronic mail": "Email",
};

/** "Structured query language SQL" is SQL, and "Yardi software" Yardi. */
function softwareEntry(name: string, category: string): Entry {
  const plain = category.replace(/ software$/, "").replace(/ [A-Z]{2,5}$/, "");
  const detail = KINDS[plain] ?? plain;
  const known = /^[A-Z][a-z-]+( [a-z/-]+)+ software$/.test(name)
    ? name // "Collection management software" is a kind, and keeps the word.
    : name.replace(/ software$/, "");
  const [, long, short] = /^([A-Z][a-z-]+(?: [a-z/-]+)+) ([A-Z][A-Za-z/]{1,6})$/.exec(known) ?? [];
  if (long && short) return { value: short, detail: long, also: [known] };
  const value = known.replace(MAKERS, "");
  return { value, detail, also: value === known ? [] : [known] };
}

async function skills(): Promise<Entry[]> {
  const jobs = new Map<string, { count: number; hot: boolean; category: string }>();
  for (const row of csv(unzipped("onet.zip", "software_skills.csv"))) {
    const name = row["Workplace Example"] ?? "";
    const before = jobs.get(name);
    const hot = row["Hot Technology"] === "Y";
    const category = row["Element Name"] ?? "";
    jobs.set(name, { count: (before?.count ?? 0) + 1, hot: hot || !!before?.hot, category });
  }
  // One listed for a single occupation is a product few have heard of.
  const software = [...jobs]
    .filter(([, { count }]) => count > 1)
    .sort(([, a], [, b]) => Number(b.hot) - Number(a.hot) || b.count - a.count)
    .map(([name, { category }]) => softwareEntry(name, category));
  const knowledge = (await esco("skill"))
    .filter(({ kinds }) => kinds.endsWith("/knowledge"))
    // "Android (mobile operating systems)" is Android.
    .map(({ title }) => title.replace(/ \(.*\)$/, ""))
    .map((title) => ({ value: title.replace(/^./u, (first) => first.toUpperCase()) }));
  return [...software, ...knowledge];
}

async function fields(): Promise<Entry[]> {
  const url = "https://nces.ed.gov/ipeds/cipcode/Files/CIPCode2020.csv";
  return csv(await need("cip2020.csv", url))
    .filter(({ CIPCode = "", CIPTitle = "" }) => {
      // A course is a six-digit code. Hospital residencies and "Other" name no field.
      const isCourse = /^\d\d\.\d{4}$/.test(CIPCode);
      return isCourse && !/Residency|Fellowship|\bOther\b|Reserved|Exam Prep/.test(CIPTitle);
    })
    .map(({ CIPTitle = "" }) => {
      const name = CIPTitle.replace(/\.$/, "").replace(/, General$/, "");
      // "Computer Programming/Programmer": the field, found by the job too.
      const [first = "", ...rest] = name.split("/");
      return /[ (]/.test(first) && !first.includes("(")
        ? { value: first, also: rest }
        : { value: name };
    });
}

/** The names in one of ROR's columns ("en: Anna University; hi: …"), in Latin letters. */
const namesIn = (cell = "") =>
  cell
    .split(";")
    .map((name) => name.replace(/^\s*[\w-]+: /, "").trim())
    .filter((name) => /^[\p{Script=Latin}\p{N}\p{P}\s&]+$/u.test(name) && name.length < 60);

async function schools(): Promise<Entry[]> {
  const latest = "https://zenodo.org/api/records?communities=ror-data&sort=mostrecent&size=1";
  const record = JSON.parse(await need("ror.json", latest)).hits.hits[0];
  await need("ror.zip", record.files[0].links.self);
  return csv(unzipped("ror.zip", "-ror-data.csv"))
    .filter((row) => row.status === "active" && (row.types ?? "").includes("education"))
    .map((row) => {
      const labels = namesIn(row["names.types.label"]);
      const cited = (row["external_ids.type.fundref.all"] ?? "").split(";").length;
      // Better known: an article about it, more research funds, more languages naming it.
      const fame = (row["links.type.wikipedia"] ? 10 : 0) + cited + labels.length;
      // "Pilāni" is a transliteration's mark: the town is Pilani.
      const town = (row["locations.geonames_details.name"] ?? "").replace(/[āēīōū]/gi, (letter) =>
        letter.normalize("NFD").charAt(0),
      );
      const country = countryName(row["locations.geonames_details.country_code"] ?? "");
      const acronyms = namesIn(row["names.types.acronym"]).flatMap((name) => name.split(/\s*,\s*/));
      const also = [...acronyms, ...namesIn(row["names.types.alias"]), ...labels].slice(0, 5);
      const [value = ""] = [...namesIn(row["names.types.ror_display"]), ...labels];
      return { value, detail: [town, country].filter(Boolean).join(", "), also, fame };
    })
    .sort((a, b) => b.fame - a.fame);
}

/** Company forms people leave out: "Figma Inc". */
const FORMS =
  /[, ]+(Inc|Incorporated|Ltd|Limited|LLC|Pvt|Private Limited|PLC|Corp|GmbH|S\.?A|AG|N\.?V|B\.?V)\.?$/i;

async function companies(): Promise<Entry[]> {
  // Many brands have one label for all languages, "mul", in place of an English one.
  const about = `?c wikibase:sitelinks ?links .
    OPTIONAL { ?c rdfs:label ?en . FILTER(LANG(?en)="en") }
    OPTIONAL { ?c rdfs:label ?mul . FILTER(LANG(?mul)="mul") }
    BIND(COALESCE(?en, ?mul) AS ?name) FILTER(BOUND(?name))
    OPTIONAL { ?c wdt:P17 ?k . ?k wdt:P297 ?iso }
    OPTIONAL { ?c wdt:P576 ?gone } FILTER(!BOUND(?gone))`;
  const business = "?c wdt:P31/wdt:P279* wd:Q4830453 .";
  const hasLinkedIn = "?c wdt:P4264 ?page . ?c wdt:P31/wdt:P279* wd:Q43229 .";
  // Schools (listed above), sports clubs and teams, places, and people.
  const kinds = ["Q2385804", "Q847017", "Q4438121", "Q12973014", "Q56061", "Q486972", "Q5"];
  const other = kinds.map((kind) => `{ ?c wdt:P31/wdt:P279* wd:${kind} }`).join(" UNION ");
  const [known, listed, not] = await Promise.all([
    wikidata("companies-known.tsv", `${business} ${about} FILTER(?links > 7)`),
    wikidata("companies-linkedin.tsv", `${hasLinkedIn} ${about}`),
    wikidata("companies-not.tsv", `${other} ${hasLinkedIn}`, "?c"),
  ]);
  const notThese = new Set([
    ...not.map(([id]) => id),
    ...(await wikidata("companies-not-known.tsv", `${other} ${business}`, "?c")).map(([id]) => id),
  ]);
  const found = new Map<
    string,
    { value: string; links: number; country: string; also: string[] }
  >();
  for (const [id = "", name = "", links = "", iso = ""] of [...listed, ...known]) {
    if (notThese.has(id) || found.has(id) || !/^[\p{Lu}\p{N}]|^[a-z]+\p{Lu}/u.test(name)) continue;
    const value = name.replace(FORMS, "");
    const country = iso ? countryName(iso) : "";
    const count = Number(/\d+/.exec(links)?.[0] ?? 0);
    found.set(id, { value, links: count, country, also: value === name ? [] : [name] });
  }
  return [...found.values()]
    .filter(({ links }) => links > 0)
    .sort((a, b) => b.links - a.links)
    .map(({ value, country, also }) => ({ value, detail: country, also }));
}

async function certificates(): Promise<Entry[]> {
  const url = "https://learn.microsoft.com/api/catalog/?type=certifications&locale=en-us";
  const catalog = JSON.parse(await need("microsoft.json", url)).certifications as Array<{
    title: string;
    exams?: string[];
  }>;
  return catalog
    .filter(({ title }) => !/\(beta\)|Legacy|^MTA|^MCS|^MCP/.test(title))
    .map(({ title, exams = [] }) => ({
      value: title,
      detail: title.startsWith("GitHub") ? "GitHub" : "Microsoft",
      also: exams.map((exam) => exam.replace(/^.*\./, "").toUpperCase()),
    }))
    .sort((a, b) => a.value.localeCompare(b.value, "en"));
}

await need("onet.zip", "https://www.onetcenter.org/dl_files/database/db_31_1_csv.zip");
write(
  "titles",
  "O*NET 31.1 Database (USDOL/ETA) and ESCO (European Commission), CC BY 4.0, modified",
  await titles(),
);
write(
  "skills",
  "O*NET 31.1 Database (USDOL/ETA) and ESCO (European Commission), CC BY 4.0, modified",
  await skills(),
);
write(
  "fields",
  "Classification of Instructional Programs 2020, US Department of Education",
  await fields(),
);
write("schools", "Research Organization Registry, https://ror.org, CC0", await schools());
write("companies", "Wikidata, https://www.wikidata.org, CC0", await companies());
write("certificates", "Microsoft Learn catalog, https://learn.microsoft.com", await certificates());
