import type { Job } from "../../types.js";
import { fetchText } from "./http.js";
import {
  boardLocation,
  isSafeBoardKey,
  parsePublishDate,
  postingReader,
  slugMatch,
  str,
} from "./shared.js";
import type { JobSource } from "./types.js";

/** Keys of boards on Personio's .com host start with this: "com:acme". Boards on .de have the bare company. */
const COM_PREFIX = "com:";

/** One position of a Personio feed, as text. An id or name the feed doesn't give is "". */
export interface PersonioPosition {
  id: string;
  name: string;
  /** The position's own office, then each additional office. Empty ones are left out. */
  offices: string[];
  createdAt: string | null;
}

const CDATA_OPEN = "<![CDATA[";
const CDATA_CLOSE = "]]>";

/**
 * The text with each complete CDATA section replaced by `replace(section content)`. A section
 * that is never closed, and what follows it, stays as it is. Linear: no pattern is run over it.
 */
function replaceCdata(text: string, replace: (content: string) => string): string {
  let open = text.indexOf(CDATA_OPEN);
  if (open === -1) return text;
  const parts: string[] = [];
  let from = 0;
  while (open !== -1) {
    const contentStart = open + CDATA_OPEN.length;
    const close = text.indexOf(CDATA_CLOSE, contentStart);
    if (close === -1) break;
    parts.push(text.slice(from, open), replace(text.slice(contentStart, close)));
    from = close + CDATA_CLOSE.length;
    open = text.indexOf(CDATA_OPEN, from);
  }
  parts.push(text.slice(from));
  return parts.join("");
}

/**
 * The XML with every CDATA section blanked out, so as long as it is, and so with every index the
 * same as in the XML. Tags are looked for in this copy, so markup inside a section (HTML in a
 * job description, even a stray "</position>") is never read as part of the feed. Text is read
 * from the XML itself.
 */
function maskCdata(xml: string): string {
  return replaceCdata(xml, (content) =>
    " ".repeat(CDATA_OPEN.length + content.length + CDATA_CLOSE.length),
  );
}

/** One element found in a text. Indexes are into that text. */
interface XmlElement {
  /** After the opening tag. */
  start: number;
  /** At the closing tag; the end of the text when the element is never closed. */
  end: number;
  /** After the closing tag; the end of the text when the element is never closed. */
  stop: number;
  closed: boolean;
}

/** Where the next `<tag` at or after `from` starts, when the tag name ends there; -1 when none. */
function findOpenTag(text: string, tag: string, from: number): number {
  const needle = `<${tag}`;
  let at = text.indexOf(needle, from);
  while (at !== -1) {
    const next = text.charAt(at + needle.length);
    if (next === ">" || next === "/" || /\s/.test(next)) return at;
    at = text.indexOf(needle, at + 1);
  }
  return -1;
}

/** The next element named `tag` at or after `from`; null when there is none. A `<tag/>` is empty. */
function nextElement(text: string, tag: string, from: number): XmlElement | null {
  const open = findOpenTag(text, tag, from);
  if (open === -1) return null;
  const tagEnd = text.indexOf(">", open);
  if (tagEnd === -1)
    return { start: text.length, end: text.length, stop: text.length, closed: false };
  const start = tagEnd + 1;
  if (text.charAt(tagEnd - 1) === "/") return { start, end: start, stop: start, closed: true };
  const closing = `</${tag}>`;
  const end = text.indexOf(closing, start);
  if (end === -1) return { start, end: text.length, stop: text.length, closed: false };
  return { start, end, stop: end + closing.length, closed: true };
}

/** Every element named `tag` in the text, in order. Elements of one name don't nest. */
function allElements(text: string, tag: string): XmlElement[] {
  const found: XmlElement[] = [];
  for (let from = 0; ; ) {
    const element = nextElement(text, tag, from);
    if (element === null) break;
    found.push(element);
    from = element.stop;
  }
  return found;
}

/** The text with each of the ranges replaced by spaces, so nothing in them is found. */
function blank(text: string, elements: readonly XmlElement[]): string {
  if (elements.length === 0) return text;
  const parts: string[] = [];
  let from = 0;
  for (const element of elements) {
    parts.push(text.slice(from, element.start), " ".repeat(element.stop - element.start));
    from = element.stop;
  }
  parts.push(text.slice(from));
  return parts.join("");
}

const ENTITY = /&(?:#(\d{1,10})|#[xX]([0-9a-fA-F]{1,8})|(amp|lt|gt|quot|apos));/g;
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

/** One pass over the text, so "&amp;lt;" becomes "&lt;" and no further. A reference to no character stays as written. */
function decodeEntities(text: string): string {
  return text.replace(ENTITY, (whole, decimal?: string, hex?: string, name?: string) => {
    if (name !== undefined) return NAMED_ENTITIES[name] ?? whole;
    const code = decimal !== undefined ? Number(decimal) : parseInt(hex ?? "", 16);
    const isCharacter = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
    return isCharacter ? String.fromCodePoint(code) : whole;
  });
}

/** An element's text: CDATA unwrapped, character references decoded once, white space collapsed. */
function textOf(xml: string, element: XmlElement): string {
  return str(decodeEntities(replaceCdata(xml.slice(element.start, element.end), (c) => c)));
}

/** The text of the first element named `tag`; "" when there is none or it is never closed. */
function firstText(xml: string, mask: string, tag: string): string {
  const element = nextElement(mask, tag, 0);
  return element !== null && element.closed ? textOf(xml, element) : "";
}

/** What a position that can't be read is: it has no id, so no link, and the adapter skips it. */
function unreadablePosition(): PersonioPosition {
  return { id: "", name: "", offices: [], createdAt: null };
}

/** One position, read from its inner text (`xml`) and the same text with CDATA blanked (`mask`). */
function readPosition(xml: string, mask: string): PersonioPosition {
  // The descriptions are HTML that may hold any tag, so they are cut out first. One that is
  // never closed can't be cut out: nothing after it can be told from its HTML.
  const descriptions = allElements(mask, "jobDescriptions");
  if (descriptions.some((element) => !element.closed)) return unreadablePosition();
  let own = blank(mask, descriptions);
  // Then the extra offices: they are read from where they are, and don't count as the office.
  const additional = allElements(own, "additionalOffices");
  if (additional.some((element) => !element.closed)) return unreadablePosition();
  const offices: string[] = [];
  const main = firstText(xml, blank(own, additional), "office");
  if (main !== "") offices.push(main);
  for (const block of additional) {
    for (const office of allElements(own.slice(block.start, block.end), "office")) {
      const text = textOf(xml.slice(block.start, block.end), office);
      if (text !== "") offices.push(text);
    }
  }
  own = blank(own, additional);
  const createdAt = firstText(xml, own, "createdAt");
  return {
    id: firstText(xml, own, "id"),
    name: firstText(xml, own, "name"),
    offices,
    createdAt: createdAt === "" ? null : createdAt,
  };
}

/**
 * The positions of a Personio XML feed, read by hand (no XML library).
 * - Throws `Error("unexpected Personio response")` unless the text has a <workzag-jobs> root.
 * - Reads each <position>: the first <id>, <name>, <office> and <createdAt>, and every office of
 *   <additionalOffices>. <jobDescriptions> (HTML that may hold any tag) is cut out first, and
 *   markup inside CDATA is never read as markup.
 * - Text: CDATA unwrapped, then `&amp; &lt; &gt; &quot; &apos; &#N; &#xH;` decoded in one pass,
 *   white space collapsed.
 * - Every position is returned, with "" for an id or name it doesn't give: the adapter skips
 *   one with no id (it has no link) and keeps one with no name.
 * - Whatever can't be read as a whole is returned as one empty position (no id), so the adapter
 *   skips it and the read is partial, or an error when it is all there is:
 *   - a position that is never closed (a feed cut off), which is also the last one read;
 *   - a position with a <jobDescriptions> or <additionalOffices> that is never closed;
 *   - a root that is never closed, after the positions it has. Only `<workzag-jobs/>` and a
 *     closed root are a full read, so a body cut off between two positions is not one.
 * - Positions after the closing root are not read, and a <position> after it makes the read partial
 *   too: a closing root that came early (stray, outside CDATA) hides the positions that follow it.
 * - Linear in the size of the text: tags are found with indexOf, never with a pattern run over
 *   the whole document.
 */
export function parsePersonioXml(xml: string): PersonioPosition[] {
  const mask = maskCdata(xml);
  const root = nextElement(mask, "workzag-jobs", 0);
  if (root === null) throw new Error("unexpected Personio response");
  const feed = mask.slice(root.start, root.end);
  const feedXml = xml.slice(root.start, root.end);
  const positions: PersonioPosition[] = [];
  // A <position> after the closing root means that root closed early: the rest is unread.
  let cutOff = !root.closed || findOpenTag(mask, "position", root.stop) !== -1;
  for (let from = 0; ; ) {
    const element = nextElement(feed, "position", from);
    if (element === null) break;
    if (!element.closed) {
      cutOff = true;
      break;
    }
    positions.push(
      readPosition(
        feedXml.slice(element.start, element.end),
        feed.slice(element.start, element.end),
      ),
    );
    from = element.stop;
  }
  if (cutOff) positions.push(unreadablePosition());
  return positions;
}

/** The board's careers site, which is also where its feed and job links are: https://<company>.jobs.personio.<de|com>. */
function siteOf(key: string): string {
  return key.startsWith(COM_PREFIX)
    ? `https://${key.slice(COM_PREFIX.length)}.jobs.personio.com`
    : `https://${key}.jobs.personio.de`;
}

export const personio: JobSource = {
  id: "personio",
  slugFrom(url) {
    // A host is not case-sensitive, so its company is read in lower case.
    const de = slugMatch(
      url,
      /(?:^|\/\/)([^/.?#"\s]+)\.jobs\.personio\.de(?:[/?#:]|$)/i,
    )?.toLowerCase();
    if (de !== undefined) return isSafeBoardKey(de) ? de : null;
    const com = slugMatch(
      url,
      /(?:^|\/\/)([^/.?#"\s]+)\.jobs\.personio\.com(?:[/?#:]|$)/i,
    )?.toLowerCase();
    return com !== undefined && isSafeBoardKey(com) ? `${COM_PREFIX}${com}` : null;
  },
  apiUrl: (key) => `${siteOf(key)}/xml`,
  /**
   * One call, no paging, and no language parameter (it might drop a posting with no translation
   * in that language). A position that can't be read is skipped (see postingReader) and the read
   * is then not complete. A body with no <workzag-jobs> root is an error, never an empty board.
   */
  async fetchJobs(key, company) {
    const source = personio.apiUrl(key);
    const positions = parsePersonioXml(await fetchText(source));
    const read = postingReader();
    for (const position of positions) read.add(() => toJob(position, key, company.name, source));
    return read.done();
  },
};

/** One position as a Job. One with no name is kept (the title is ""); one with no id has no link, and postingReader skips it. */
function toJob(position: PersonioPosition, key: string, company: string, source: string): Job {
  return {
    company,
    title: position.name,
    url: position.id === "" ? "" : `${siteOf(key)}/job/${encodeURIComponent(position.id)}`,
    // Personio gives no country and no remote flag, only the offices' names.
    location: boardLocation(
      position.offices.map((text) => ({ text })),
      false,
    ),
    source,
    postedAt: parsePublishDate(position.createdAt),
  };
}
