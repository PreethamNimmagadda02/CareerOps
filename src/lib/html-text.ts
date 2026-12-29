/**
 * The text a reader would see in a piece of HTML, for a job description a board's API gives as
 * markup. Nothing here renders or keeps the HTML: tags are dropped, never passed on.
 */

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  hellip: "…",
  bull: "•",
  middot: "·",
  copy: "©",
  reg: "®",
  trade: "™",
  euro: "€",
  pound: "£",
};

const ENTITY = /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z][a-zA-Z0-9]{1,10}));/g;

/** The character a numbered reference stands for, or null when it stands for none. */
function fromCodePoint(code: number): string | null {
  const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
  return valid ? String.fromCodePoint(code) : null;
}

/**
 * Character references decoded in one pass, so "&amp;lt;" becomes "&lt;" and no further. A
 * reference this doesn't know, or to no character, stays as written.
 */
export function decodeEntities(text: string): string {
  return text.replace(ENTITY, (whole, decimal?: string, hex?: string, name?: string) => {
    if (name !== undefined) return NAMED_ENTITIES[name] ?? whole;
    const code = decimal !== undefined ? Number.parseInt(decimal, 10) : Number.parseInt(hex!, 16);
    return fromCodePoint(code) ?? whole;
  });
}

const HIDDEN = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const COMMENT = /<!--[\s\S]*?-->/g;
const LIST_ITEM = /<li\b[^>]*>/gi;
const LINE_END =
  /<br\s*\/?>|<\/(?:p|div|ul|ol|h[1-6]|tr|table|section|article|header|footer|blockquote)\s*>/gi;
const TAG = /<[^>]+>/g;

/**
 * HTML as plain text: scripts, styles and comments gone, a line per paragraph, heading or list
 * item (each item after a "- ", on a line of its own), every other tag dropped, character
 * references decoded, and runs of blank space collapsed.
 */
export function htmlToText(html: string): string {
  const lines = html
    .replace(HIDDEN, " ")
    .replace(COMMENT, " ")
    .replace(LIST_ITEM, "\n- ")
    .replace(LINE_END, "\n")
    .replace(TAG, " ");
  return decodeEntities(lines)
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
