import { describe, expect, it, vi } from "vitest";

import { isEvaluated, readAllApplications, trackReads } from "../web/lib/all-applications.ts";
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

describe("isEvaluated", () => {
  const row = (known: Partial<Application>) =>
    ({ score: null, recommendation: null, reportNumber: null, ...known }) as Application;

  it("knows an evaluated job by its score, its verdict, or its report alone", () => {
    expect(isEvaluated(row({}))).toBe(false);
    expect(isEvaluated(row({ score: 3.2 }))).toBe(true);
    expect(isEvaluated(row({ recommendation: "APPLY_NOW" }))).toBe(true);
    // The score couldn't be read from the evaluation; the report and the breakdown are there.
    expect(isEvaluated(row({ reportNumber: "012" }))).toBe(true);
  });
});

describe("trackReads", () => {
  const list = () => [job("a"), job("b")];

  it("keeps what the user changed since the read began", () => {
    const reads = trackReads();
    reads.start();
    reads.changed("a", { notes: "Call Sam" });
    reads.changed("a", { status: "Applied" });
    expect(reads.withChanges(list())).toEqual([
      { num: "a", notes: "Call Sam", status: "Applied" },
      { num: "b" },
    ]);
  });

  it("takes the list's word for changes made before the read began", () => {
    const reads = trackReads();
    reads.start();
    reads.changed("a", { status: "Applied" });
    reads.start();
    expect(reads.withChanges(list())).toEqual(list());
  });

  it("tells a read that a newer one has started", () => {
    const reads = trackReads();
    const first = reads.start();
    expect(first()).toBe(true);
    const second = reads.start();
    expect([first(), second()]).toEqual([false, true]);
  });
});
