import { describe, expect, it } from "vitest";

import { NOTE_MAX, openNote } from "../web/lib/location-note.ts";
import { withoutCovered } from "../web/lib/matching-defaults.ts";

describe("what the questions above the note already cover", () => {
  it.each([
    ["Remote or on site; Open to relocating to Berlin, London", ""],
    ["Open to relocating to: Berlin", ""],
    ["Open to relocating to Austin, TX", ""],
    ["Remote only", ""],
    ["No remote work; can travel", "can travel"],
    ["On site or hybrid only", ""],
    ["Open to relocating to Berlin, London; needs visa sponsorship", "needs visa sponsorship"],
  ])("is left out of %j", (text, left) => {
    expect(withoutCovered(text, ["berlin", "london, united kingdom", "austin", "texas"])).toBe(
      left,
    );
  });

  it.each([
    // The condition says more than the places do.
    ["Open to relocating to Berlin with visa sponsorship; can travel"],
    // Only a whole clause goes.
    ["Remote only if the team is remote"],
    ["Prefers hybrid work"],
    ["Open to relocation"],
    ["Open to relocating to Canada (have PR); can travel"],
    ["Open to relocating to Germany - need a Blue Card"],
    ["Open to relocating to Berlin, but only after June 2027"],
    ["Open to relocating to Berlin or London for the right role"],
    ["Willing to relocate within 3 months"],
    // Not a place they picked, so no chip says it.
    ["Open to relocating to Toronto"],
    ["Open to relocating to Berlin and Toronto"],
    [""],
  ])("leaves %j whole", (text) => {
    // Even when a résumé's words were taken for places.
    const junk = ["canada (have pr)", "london for the right role", "within 3 months"];
    expect(withoutCovered(text, ["berlin", "canada", "germany", "london", ...junk])).toBe(text);
  });
});

describe("openNote", () => {
  const stored = (flexibility: string, visa = "", onsite = "") => ({
    compensation: { location_flexibility: flexibility },
    location: { visa_status: visa, onsite_availability: onsite },
  });

  it("joins what three older boxes held", () => {
    expect(openNote(stored("Can travel", "H-1B until 2028", "Two days a week"))).toBe(
      "Can travel · H-1B until 2028 · Two days a week",
    );
    expect(openNote(stored("Remote only", "H-1B until 2028"))).toBe("H-1B until 2028");
    expect(openNote({})).toBe("");
  });

  it("is the same text when it is opened again after a save", () => {
    const note = openNote(stored("Can travel", "H-1B until 2028"));
    // The visa status stays stored when no row has an answer.
    expect(openNote(stored(note, "H-1B until 2028"))).toBe(note);
    expect(openNote(stored(note))).toBe(note);
  });

  it("reads the older visa field until the answers are saved", () => {
    const old = { matching: { visa_status: "Green card" }, location: {} };
    expect(openNote(old)).toBe("Green card");
    expect(openNote({ ...old, location: { sponsor_countries: [] } })).toBe("");
  });

  it("keeps a wish to move that no picked place shows", () => {
    const words = "Open to relocating to Berlin; can travel";
    const picked = (...preferred_locations: string[]) => ({
      ...stored(words),
      matching: { preferred_locations },
    });
    expect(openNote(picked("berlin"))).toBe("can travel");
    expect(openNote(picked("pune"))).toBe(words);
  });

  it("may be as long as the server keeps", () => {
    expect(NOTE_MAX).toBe(1000);
  });
});
