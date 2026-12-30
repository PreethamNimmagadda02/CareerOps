/** Why the boxes for work setups and places can't be saved. */

/** Shown when every work setup is unticked: no job could fit. */
export const SETUPS_ERROR = "Pick at least one.";

/**
 * Why `text` can't be added as a place; null when it can, or is blank. Any name will do, since no
 * table lists every town: only text without a letter, like a postcode, is refused.
 */
export function placeError(text: string): string | null {
  return text.trim() === "" || /\p{L}/u.test(text) ? null : "Enter a city or country.";
}
