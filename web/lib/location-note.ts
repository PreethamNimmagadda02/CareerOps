/** "Anything else?" about where the user works: one box for what three older ones held. */
import { visaText } from "../../src/lib/work-rights";
import { withoutCovered } from "./matching-defaults";
import type { StoredWork } from "./work-save";

/** The most the box takes, in characters: what the server keeps of `location_flexibility`. */
export const NOTE_MAX = 1000;

/**
 * What the box opens with: the note, the visa status and the on-site text, each once, without what
 * the questions above it now ask.
 */
export function openNote(stored: StoredWork): string {
  const { compensation, location, matching } = stored;
  const parts = [
    withoutCovered(compensation?.location_flexibility ?? "", matching?.preferred_locations ?? []),
    visaText(stored),
    (location?.onsite_availability ?? "").trim(),
  ];
  return parts.reduce(
    (note, part) => (note.includes(part) ? note : [note, part].filter(Boolean).join(" · ")),
    "",
  );
}
