import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getCV, patchCV, putCV, type CV } from "../src/lib/cv-store.js";
import {
  getProfile,
  getStoredProfile,
  patchProfile,
  putProfile,
  type Profile,
} from "../src/lib/profile-store.js";
import { cleanProfilePatch } from "../src/lib/profile-validation.js";
import { jsonText } from "../src/lib/user-json.js";
import { compensationToSave } from "../web/lib/salary.ts";

// Only the database is faked. tests/e2e/profile-cv-store.e2e.ts runs the same stores on Postgres.
const { findProfile, findCv, executeRaw } = vi.hoisted(() => ({
  findProfile: vi.fn(),
  findCv: vi.fn(),
  executeRaw: vi.fn(),
}));
vi.mock("../src/lib/db.js", () => ({
  db: {
    userProfile: { findUnique: findProfile },
    userCv: { findUnique: findCv },
    $executeRaw: executeRaw,
  },
}));

const SAVED = new Date("2026-12-27T09:30:00.123Z");

const sampleCV: CV = {
  summary: "Engineer",
  skills: [{ category: "Lang", items: ["TS"] }],
  experience: [],
};

const sampleProfile: Profile = {
  candidate: {
    full_name: "Ada",
    email: "a@b.c",
    phone: "1",
    location: "X",
    linkedin: "in",
    portfolio_url: "p",
  },
  target_roles: { primary: ["BE"] },
  narrative: { headline: "h", exit_story: "" },
  compensation: { target_range: "", currency: "", location_flexibility: "" },
  location: { country: "", city: "", timezone: "", visa_status: "" },
};

/** The statement the store ran: its text on one line, and the user, record and date it sent. */
function lastWrite() {
  const [strings, ...values] = executeRaw.mock.calls.at(-1) as [TemplateStringsArray, ...unknown[]];
  const { sql, values: sent } = Prisma.sql(strings, ...(values as Prisma.Sql[]));
  const [userId, text, savedAt] = sent as string[];
  return {
    sql: sql.replace(/\s+/g, " ").trim(),
    sent,
    userId,
    data: JSON.parse(text!) as Record<string, unknown>,
    savedAt,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  executeRaw.mockResolvedValue(1);
});

describe.each([
  {
    name: "cv-store",
    table: "UserCv",
    find: findCv,
    get: getCV as (id: string) => Promise<unknown>,
    put: (id: string) => putCV(id, sampleCV),
    patch: patchCV as (id: string, fields: object) => Promise<void>,
    sample: sampleCV as object,
  },
  {
    name: "profile-store",
    table: "UserProfile",
    find: findProfile,
    get: getProfile as (id: string) => Promise<unknown>,
    put: (id: string) => putProfile(id, sampleProfile),
    patch: patchProfile as (id: string, fields: object) => Promise<void>,
    sample: sampleProfile as object,
  },
])("$name", ({ table, find, get, put, patch, sample }) => {
  it("reads null when the user has none yet", async () => {
    find.mockResolvedValueOnce(null);
    expect(await get("user-1")).toBeNull();
    expect(find).toHaveBeenCalledWith({ where: { userId: "user-1" } });
  });

  it("reads the user's record, with when it was saved as text", async () => {
    find.mockResolvedValueOnce({ userId: "user-1", data: sample, updatedAt: SAVED });
    expect(await get("user-1")).toEqual({ ...sample, updatedAt: "2026-12-27T09:30:00.123Z" });
  });

  it("passes a database error on", async () => {
    find.mockRejectedValueOnce(new Error("network boom"));
    await expect(get("user-1")).rejects.toThrow("network boom");
  });

  it("puts the whole record in place of any there, and stamps it", async () => {
    await put("user-7");
    const write = lastWrite();
    expect(write.sql).toBe(
      `INSERT INTO "${table}" ("userId", "data", "updatedAt") ` +
        `VALUES (?, ?::jsonb, ?::timestamp(3)) ` +
        `ON CONFLICT ("userId") DO UPDATE SET "data" = EXCLUDED."data", ` +
        `"updatedAt" = EXCLUDED."updatedAt"`,
    );
    expect(write.userId).toBe("user-7");
    expect(write.data).toEqual(sample);
    expect(Date.now() - Date.parse(write.savedAt!)).toBeLessThan(5_000);
    expect(write.savedAt).toMatch(/Z$/);
  });

  it("patches in one statement: the fields given are set, the others stay", async () => {
    await patch("user-1", { summary: "New" });
    const write = lastWrite();
    expect(write.sql).toContain(`SET "data" = "${table}"."data" || EXCLUDED."data"`);
    expect(write.data).toEqual({ summary: "New" });
    expect(executeRaw).toHaveBeenCalledTimes(1);
    expect(find).not.toHaveBeenCalled();
  });

  it("writes nothing for a patch with no fields", async () => {
    await patch("user-1", {});
    await patch("user-1", { summary: undefined, updatedAt: "2020-01-01T00:00:00Z" });
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it("keeps the date out of the record, so it can't hold an old one", async () => {
    await patch("user-1", { summary: "New", updatedAt: "2020-01-01T00:00:00Z" });
    expect(lastWrite().data).toEqual({ summary: "New" });
  });

  // jsonb || a list would turn the whole record into a list.
  it("sends an object even when it is handed a list", async () => {
    await patch("user-1", ["x"]);
    expect(lastWrite().data).toEqual({ "0": "x" });
  });

  it("says so in plain words when the record is too big, and passes other errors on", async () => {
    executeRaw.mockRejectedValueOnce(
      new Error(`new row for relation "${table}" violates check constraint "${table}_data_size"`),
    );
    await expect(patch("user-1", { summary: "x" })).rejects.toThrow(
      "This is too much to save. Shorten it and try again.",
    );
    executeRaw.mockRejectedValueOnce(new Error("foreign key"));
    await expect(patch("user-1", { summary: "x" })).rejects.toThrow("foreign key");
  });
});

describe("profile-store settings", () => {
  it("getProfile leaves out the settings the app no longer asks for; getStoredProfile doesn't", async () => {
    const old = {
      ...sampleProfile,
      candidate: { ...sampleProfile.candidate, github: "g", twitter: "t" },
      narrative: { ...sampleProfile.narrative, superpowers: ["s"], proof_points: [] },
    };
    findProfile.mockResolvedValue({ userId: "user-1", data: old, updatedAt: SAVED });

    const updatedAt = SAVED.toISOString();
    expect(await getProfile("user-1")).toEqual({ ...sampleProfile, updatedAt });
    expect(await getStoredProfile("user-1")).toEqual({ ...old, updatedAt });
  });

  it("getProfile reads the home country from the Location; getStoredProfile doesn't", async () => {
    const candidate = { ...sampleProfile.candidate, location: "Pune, India" };
    findProfile.mockResolvedValue({
      userId: "user-1",
      data: { ...sampleProfile, candidate },
      updatedAt: SAVED,
    });
    expect((await getProfile("user-1"))?.location.country).toBe("India");
    expect((await getStoredProfile("user-1"))?.location.country).toBe("");
  });

  it("patchProfile replaces the whole compensation, so a cleared salary is really gone", async () => {
    const stored = {
      ...sampleProfile.compensation,
      target_range: "$100–$200",
      min_amount: 100,
      max_amount: 200,
      currency_code: "USD",
      period: "year" as const,
    };
    const cleared = compensationToSave(
      { value: { from: "", to: "", currency: "USD", period: "year" }, changed: true },
      stored,
    );
    if (!cleared.ok) throw new Error(cleared.error);

    await patchProfile("user-1", cleanProfilePatch({ compensation: cleared.compensation }));
    // `||` sets a top-level field as a whole, so what isn't in it here is gone.
    expect(lastWrite().data).toEqual({
      compensation: { ...sampleProfile.compensation, currency: "USD" },
    });
  });
});

describe("jsonText", () => {
  it("drops NUL and mends half an emoji, which Postgres would refuse", () => {
    expect(JSON.parse(jsonText({ a: ["x\u0000y"], b: { c: "cut \ud83d" } }))).toEqual({
      a: ["xy"],
      b: { c: "cut \ufffd" },
    });
  });

  it("leaves every other text alone", () => {
    const value = { a: 'Zoë 🎯 日本語 \\u0000 "q"\n\t', n: 1.5, t: true, z: null, l: [] };
    expect(JSON.parse(jsonText(value))).toEqual(value);
  });
});
