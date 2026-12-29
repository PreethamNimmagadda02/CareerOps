/**
 * How a user wants to work, each chosen on its own: remote, hybrid, on site. And what a job's place
 * text says about it. Pure: the browser imports this too.
 */

export type WorkSetup = "remote" | "hybrid" | "on_site";

/** Every setup, in the order they are stored and shown. */
export const WORK_SETUPS: readonly WorkSetup[] = ["remote", "hybrid", "on_site"];

/** What a profile may hold: the list, or the two answers asked before it. */
export interface StoredSetups {
  work_setups?: unknown;
  remote_ok?: unknown;
  remote_only?: unknown;
}

/** The setups a stored or sent list names, each once and in order; anything else gives none. */
export function knownSetups(listed: unknown): WorkSetup[] {
  return Array.isArray(listed) ? WORK_SETUPS.filter((setup) => listed.includes(setup)) : [];
}

/**
 * The setups a user wants, from their stored job preferences. With no list, the two older answers
 * decide: `remote_ok` turned off left hybrid and on-site jobs, and `remote_only` left remote ones.
 * With none of them, or a list that names no setup, every setup is welcome.
 */
export function setupsOf(matching: StoredSetups | null | undefined): WorkSetup[] {
  const chosen = knownSetups(matching?.work_setups);
  if (chosen.length > 0) return chosen;
  if (matching?.remote_ok === false) return ["hybrid", "on_site"];
  return matching?.remote_only ? ["remote"] : [...WORK_SETUPS];
}

const HYBRID = /\bhybrid\b/i;
const ON_SITE = /\b(?:on[- ]?site|in[- ](?:office|person)|office[- ]based)\b/i;

/** The setup a place text states that takes the worker there; null when it states none. */
export function statedThere(text: string): "hybrid" | "on_site" | null {
  if (HYBRID.test(text)) return "hybrid";
  return ON_SITE.test(text) ? "on_site" : null;
}
