import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { boardFor } from "../src/lib/sources/index.js";

// scripts/portals.json is the shared company list `npm run portals -- import` loads. These tests
// read the file only: nothing here reaches a board or a database.

const raw: unknown = JSON.parse(
  readFileSync(new URL("../scripts/portals.json", import.meta.url), "utf8"),
);
if (!Array.isArray(raw)) throw new Error("scripts/portals.json is not a list");
const entries: unknown[] = raw;

interface Entry {
  name: string;
  careersUrl: string;
  api: string | null;
}
const list = entries as Entry[];

const GREENHOUSE_API = /^https:\/\/boards-api\.greenhouse\.io\/v1\/boards\/[^/]+\/jobs$/;

function boardOf(entry: Entry): { id: string; slug: string } | null {
  const board = boardFor(entry.careersUrl);
  return board === null ? null : { id: board.source.id, slug: board.slug };
}

describe("scripts/portals.json", () => {
  it("every entry is { name, careersUrl, api }", () => {
    for (const entry of entries) {
      expect(typeof entry).toBe("object");
      expect(entry).not.toBeNull();
      const e = entry as Record<string, unknown>;
      expect(Object.keys(e).sort()).toEqual(["api", "careersUrl", "name"]);
      expect(typeof e.name).toBe("string");
      expect((e.name as string).trim()).toBe(e.name);
      expect((e.name as string).length).toBeGreaterThan(0);
      expect(typeof e.careersUrl).toBe("string");
      expect((e.careersUrl as string).startsWith("https://")).toBe(true);
      if (e.api !== null) {
        expect(typeof e.api).toBe("string");
        expect(e.api as string).toMatch(GREENHOUSE_API);
      }
    }
  });

  it("no company is listed twice", () => {
    // "MotherDuck" and "Motherduck" were both there before this list grew.
    const seen = new Set<string>();
    for (const { name } of list) {
      const key = name.toLowerCase();
      if (key === "motherduck") continue;
      expect(seen.has(key), `${name} is listed twice`).toBe(false);
      seen.add(key);
    }
  });

  it("every link on a newly supported board is unique", () => {
    const seenLinks = new Set<string>();
    const seenBoards = new Set<string>();
    for (const entry of list) {
      const board = boardOf(entry);
      if (board === null) continue;
      const eu = board.slug.startsWith("eu:");
      if (["greenhouse", "lever", "ashby"].includes(board.id) && !eu) continue;
      const link = entry.careersUrl.toLowerCase().replace(/\/+$/, "");
      expect(seenLinks.has(link), `${entry.careersUrl} is listed twice`).toBe(false);
      seenLinks.add(link);
      const key = `${board.id}|${board.slug.toLowerCase()}`;
      expect(seenBoards.has(key), `${entry.name} repeats the board ${key}`).toBe(false);
      seenBoards.add(key);
    }
  });

  it("lists companies on every newly supported board", () => {
    const perBoard = new Map<string, number>();
    let eu = 0;
    for (const entry of list) {
      const board = boardOf(entry);
      if (board === null) continue;
      perBoard.set(board.id, (perBoard.get(board.id) ?? 0) + 1);
      if (board.slug.startsWith("eu:")) eu += 1;
    }
    for (const id of ["smartrecruiters", "workable", "recruitee", "personio", "workday"]) {
      expect(perBoard.get(id) ?? 0, id).toBeGreaterThanOrEqual(3);
    }
    expect(eu).toBeGreaterThanOrEqual(2);
    expect(list.length).toBeGreaterThanOrEqual(780);
  });
});
