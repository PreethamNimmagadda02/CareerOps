import { parseArgs, type ParseArgsConfig } from "node:util";

/** An option that takes a value, and a switch that doesn't, for `parseArgs`. */
export const TEXT = { type: "string" } as const;
export const SWITCH = { type: "boolean" } as const;

/** One dash of any kind (`\p{Pd}`: the hyphen, en and em dashes, …) or the minus sign. */
const ONE_DASH = /^(?!--)[\p{Pd}\u2212]/u;

/**
 * Node's `parseArgs` for a CLI that must not run on a mistyped flag: it throws at any it doesn't
 * know. "–dry-run", with a dash pasted from a document, is refused too: Node would take it for a
 * file, and the run would be for real. A file whose name starts with a dash is given as "./-name".
 */
export function strictArgs<T extends NonNullable<ParseArgsConfig["options"]>>(
  args: string[],
  options: T,
) {
  const odd = args.find((arg) => arg === "--" || ONE_DASH.test(arg));
  if (odd !== undefined) throw new Error(`"${odd}" isn't an option.`);
  return parseArgs({ args, options, allowPositionals: true });
}

/** An option's number, or `fallback` when it wasn't given or isn't one. */
export function numberOr(value: unknown, fallback: number): number {
  const n = typeof value === "string" ? Number(value) : NaN;
  return Number.isNaN(n) ? fallback : n;
}
