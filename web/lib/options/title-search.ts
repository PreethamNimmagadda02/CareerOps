/** What the job title boxes suggest. For the server only, as the lists are (`lists.ts`). */
import { searchList } from "./lists";
import { findOptions, MAX_SHOWN, searchKey, type Option } from "./match";
import { TO_AVOID } from "./titles";

/** Levels a title can start with, and how they are written out. */
const LEVELS: Readonly<Record<string, string>> = {
  senior: "Senior",
  sr: "Senior",
  junior: "Junior",
  jr: "Junior",
  lead: "Lead",
  staff: "Staff",
  principal: "Principal",
  associate: "Associate",
  assistant: "Assistant",
  graduate: "Graduate",
  trainee: "Trainee",
};

/** Today's listings as options, kept while the listings are the same: making them is the slow part. */
let listings: { of: string; options: Option[] } = { of: "", options: [] };
function listedOptions(listed: readonly string[]): readonly Option[] {
  const of = `${listed.length}|${listed[0] ?? ""}|${listed.at(-1) ?? ""}`;
  if (listings.of !== of) {
    listings = { of, options: listed.map((value) => ({ value, detail: "In today's listings" })) };
  }
  return listings.options;
}

/**
 * The titles `text` finds, best first. A level in front is kept, so "sr data eng" finds "Senior
 * Data Engineer", and "staff" alone the commonest titles as a Staff one. Titles of `listed`, today's job listings, come after the ones it lacks.
 */
export function titleOptions(text: string, listed: readonly string[] = []): Option[] {
  const typed = searchKey(text);
  const found = searchList("titles", text);
  // One of each, however it was found.
  const seen = new Set(found.map(({ value }) => searchKey(value)));
  const isNew = ({ value }: Option) => {
    const key = searchKey(value);
    return !seen.has(key) && Boolean(seen.add(key));
  };

  const [first = "", ...rest] = typed.split(" ");
  const level = Object.hasOwn(LEVELS, first) ? LEVELS[first] : undefined;
  const after = rest.join(" ");
  const levelled = level
    ? searchList("titles", after)
        .filter(({ value }) => !Object.hasOwn(LEVELS, searchKey(value).split(" ")[0] ?? ""))
        .map((option) => ({
          ...option,
          value: `${level} ${option.value}`,
          // "sr back" is the start of "Senior Backend Engineer".
          starts: option.starts === true || searchKey(option.value).startsWith(after),
        }))
        .filter(isNew)
    : [];
  const fromListings =
    text.trim() === ""
      ? []
      : findOptions(listedOptions(listed), text).slice(0, MAX_SHOWN).filter(isNew);

  // "lead dev" is the start of "Lead Developer" before it is a part of "Leadership Development".
  const begun = (option: Option) =>
    option.starts === true || searchKey(option.value).startsWith(typed);
  // A level alone, "staff", is most likely the start of the commonest titles with it.
  const ranked = [
    ...(after === "" ? levelled : []),
    ...found.filter(begun),
    ...(after === "" ? [] : levelled.filter(begun)),
    ...found.filter((option) => !begun(option)),
    ...levelled.filter((option) => !begun(option)),
  ];
  // Some listed ones always show, however much the lists find.
  const lists = ranked.slice(0, MAX_SHOWN - Math.min(10, fromListings.length));
  return [...lists, ...fromListings].slice(0, MAX_SHOWN);
}

/** What to suggest for "Avoid these roles": single words first, since each rules out many titles. */
export function avoidOptions(text: string, listed: readonly string[] = []): Option[] {
  const words = findOptions(TO_AVOID, text);
  if (text.trim() === "") return words;
  const have = new Set(words.map(({ value }) => searchKey(value)));
  const titles = titleOptions(text, listed).filter(({ value }) => !have.has(searchKey(value)));
  return [...words, ...titles].slice(0, MAX_SHOWN);
}
