import { describe, expect, it } from "vitest";

import { NOTE_MAX, openNote } from "../web/lib/location-note.ts";
import { withoutCovered } from "../web/lib/matching-defaults.ts";

describe("what the questions above the note already cover", () => {
  it.each([
    ["Remote or on site; Open to relocating to Berlin, London", ""],
    ["Open to relocating to: Berlin", ""],
    ["Remote only", ""],
    ["No remote work; can travel", "can travel"],
    ["On site or hybrid only", ""],
    ["Open to relocating to Berlin, London; needs visa sponsorship", "needs visa sponsorship"],
  ])("is left out of %j", (text, left) => {
    expect(withoutCovered(text)).toBe(left);
  });

  it.each([
    // The condition says more than the places do.
    ["Open to relocating to Berlin with visa sponsorship; can travel"],
    // Only a whole clause goes.
    ["Remote only if the team is remote"],
    ["Prefers hybrid work"],
    ["Open to relocation"],
    [""],
  ])("leaves %j whole", (text) => {
    expect(withoutCovered(text)).toBe(text);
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

  it("may be as long as the server keeps", () => {
    expect(NOTE_MAX).toBe(1000);
  });
});
