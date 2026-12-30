import { describe, expect, it, vi } from "vitest";

import { readAllApplications } from "../web/lib/all-applications.ts";
import type { Application } from "../web/lib/types.ts";

const job = (num: string) => ({ num }) as Application;

/** Pages by the cursor that asks for them; "" is the first. */
const pages: Record<string, { applications: Application[]; nextCursor: string | null }> = {
  "": { applications: [job("a"), job("b")], nextCursor: "b" },
  b: { applications: [job("c")], nextCursor: "c" },
  c: { applications: [job("d")], nextCursor: null },
};
const read = async (cursor: string | null) => pages[cursor ?? ""]!;
const nums = (jobs: Application[]) => jobs.map((j) => j.num);

describe("readAllApplications", () => {
  it("reads every page, in order, showing what there is after each", async () => {
    const seen: string[][] = [];
    const all = await readAllApplications(read, (soFar) => {
      seen.push(nums(soFar));
      return true;
    });
    expect(nums(all)).toEqual(["a", "b", "c", "d"]);
    expect(seen).toEqual([
      ["a", "b"],
      ["a", "b", "c"],
      ["a", "b", "c", "d"],
    ]);
  });

  it("stops asking once a newer read has taken over", async () => {
    const asked = vi.fn(read);
    await readAllApplications(asked, () => false);
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it("passes a failed page on, after showing the ones before it", async () => {
    const seen: string[][] = [];
    const failing = async (cursor: string | null) => {
      if (cursor === "b") throw new Error("offline");
      return read(cursor);
    };
    await expect(
      readAllApplications(failing, (soFar) => {
        seen.push(nums(soFar));
        return true;
      }),
    ).rejects.toThrow("offline");
    expect(seen).toEqual([["a", "b"]]);
  });
});
