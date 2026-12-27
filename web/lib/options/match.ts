/**
 * What the dropdowns on the profile page list, and how typed text finds it. Pure: the boxes in the
 * browser and the API routes both use it.
 */
import { foldText } from "../../../src/lib/geo/fold";

/** One thing to pick. */
export interface Option {
  /** What picking it puts in the box. */
  value: string;
  /** What the list shows, when it isn't `value`: "Pune" for "Pune, India". */
  label?: string;
  /** Shown after it, quieter: "Maharashtra, India". */
  detail?: string;
  /** Other names it is found by, separated by "|" and never shown: "Bharat|Hindustan". */
  also?: string;
  /**
   * Set by a search whose text is the start of another name of this option ("k8" of Kubernetes,
   * "sr dev" of Senior Developer): Enter takes it, as it does one whose own name starts so.
   */
  starts?: boolean;
}

/** The most options one list shows. Typing one more letter narrows it. */
export const MAX_SHOWN = 60;

/** `text` for comparing: no case, accents or punctuation, but "+" and "#" kept, so C, C++ and C# differ. */
export function searchKey(text: string): string {
  return foldText(text)
    .replace(/[^\p{L}\p{M}\p{N}+#]+/gu, " ")
    .trim();
}

/** An option's names, as `searchKey` writes them. */
export interface Keys {
  name: string;
  also: string[];
  detail: string;
}
const keysOf = new WeakMap<Option, Keys>();

function keys(option: Option): Keys {
  let found = keysOf.get(option);
  if (!found) {
    const value = searchKey(option.value);
    const label = searchKey(option.label ?? "");
    const also = (option.also ?? "").split("|").map(searchKey);
    found = {
      name: label || value,
      also: [value, ...also].filter((name) => name !== "" && name !== label),
      detail: searchKey(option.detail ?? ""),
    };
    keysOf.set(option, found);
  }
  return found;
}

/** Whether some word of `text` starts with `start`, or `start` runs on from one. */
export const hasWord = (text: string, start: string) => ` ${text}`.includes(` ${start}`);

/** Whether `words` stand in `text` as whole words. */
const hasWhole = (text: string, words: string) => ` ${text} `.includes(` ${words} `);

/** How well an option fits what was typed: 0 is its name, 7 a part of a word; null when it doesn't. */
export function fitOf({ name, also, detail }: Keys, typed: string): number | null {
  if (name === typed) return 0;
  if (also.includes(typed)) return 1;
  if (hasWhole(name, typed)) return 2;
  if (name.startsWith(typed)) return 3;
  if (hasWord(name, typed)) return 4;
  if (also.some((other) => hasWord(other, typed))) return 5;
  if (hasWord(detail, typed)) return 6;
  if (typed.includes(" ")) {
    // Every word typed starts one of its words, in any order: "engineer data".
    const all = [name, ...also, detail].join(" ");
    if (typed.split(" ").every((word) => hasWord(all, word))) return 6;
  }
  return typed.length > 2 && name.includes(typed) ? 7 : null;
}

/**
 * The options `text` finds, best first and otherwise in the list's own order; every one for a
 * blank text. Case, accents and punctuation don't count.
 */
export function findOptions(options: readonly Option[], text: string): Option[] {
  const typed = searchKey(text);
  if (typed === "") return text.trim() === "" ? [...options] : [];
  return options
    .flatMap((option) => {
      const fit = fitOf(keys(option), typed);
      return fit === null ? [] : [{ option, fit }];
    })
    .sort((a, b) => a.fit - b.fit)
    .map(({ option }) => option);
}

/** Whether `text` is this option already, whatever its case and accents. */
export function isOption(option: Option, text: string): boolean {
  const typed = searchKey(text);
  return (
    typed !== "" && [option.value, option.label ?? ""].some((name) => searchKey(name) === typed)
  );
}
