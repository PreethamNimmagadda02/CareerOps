/**
 * The pure helpers behind the listed job titles (`listed-titles.ts`): cleaning a raw posting title,
 * and deciding whether it's worth suggesting. Titles are kept in whatever language and script the
 * board wrote them in.
 */

/** Shortest and longest title worth suggesting, in characters. */
const MIN_TITLE_LENGTH = 3;
const MAX_TITLE_LENGTH = 70;

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"');
}

/**
 * Clean a raw job-title string from either source into a plain, presentable
 * title: strips "Company Name: " prefixes (WWR), gender-marker suffixes
 * common on European job boards ("(m/w/d)", "(H/F)"), "(copy)" artifacts,
 * trailing pipe-delimited taglines, and trailing "- City, ST" location
 * fragments. Works on titles written with any letters.
 */
export function cleanTitle(raw: string): string {
  let t = decodeEntities(raw);

  // WWR titles are "Company Name: Job Title" — drop the company prefix.
  const colonIdx = t.indexOf(": ");
  if (colonIdx > 0 && colonIdx < 60) t = t.slice(colonIdx + 2);

  t = t.replace(/\s*\(copy\)\s*/gi, " ");
  t = t.replace(/\(\s*[mwfdhx]\s*\/\s*[mwfdhx]\s*(\/\s*[mwfdhx]\s*)?\)/gi, "");
  t = t.replace(/\(\s*all genders?\s*\)/gi, "");
  t = t.replace(/[\u2010-\u2015\u23e4]/g, "-"); // normalize dash/bar variants
  t = t.replace(/\s*-\s*\p{Lu}[\p{L}. ]+,\s*[A-Z]{2}$/u, ""); // trailing "- City, ST"
  t = t.split("|")[0];
  t = t.replace(/\s{2,}/g, " ").trim();
  t = t.replace(/[-/]+$/, "").trim();

  return t;
}

/**
 * Whether a cleaned title is worth suggesting: long enough to mean something
 * and short enough to be a title rather than a sentence. Any script counts.
 */
export function isUsableTitle(title: string): boolean {
  return title.length >= MIN_TITLE_LENGTH && title.length <= MAX_TITLE_LENGTH;
}
