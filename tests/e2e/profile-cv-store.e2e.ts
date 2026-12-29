import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getCV, patchCV, putCV } from "../../src/lib/cv-store.js";
import { db } from "../../src/lib/db.js";
import { moveItems } from "../../src/lib/dynamodb-move.js";
import { getProfile, patchProfile, putProfile } from "../../src/lib/profile-store.js";
import { e2eUserId, makeCV, makeProfile } from "./setup/fixtures.js";

const A = e2eUserId("store-a");
const B = e2eUserId("store-b");
const USERS = [A, B];

beforeAll(async () => {
  for (const id of USERS) await db.user.create({ data: { id, email: `${id}@test.local` } });
});
afterAll(async () => {
  await db.user.deleteMany({ where: { id: { in: USERS } } });
  await db.$disconnect();
});

describe("CV store (live)", () => {
  it("returns null for a user with no CV yet", async () => {
    expect(await getCV(A)).toBeNull();
  });

  it("round-trips a full CV and stamps updatedAt with the real time", async () => {
    await putCV(A, makeCV());
    const { updatedAt, ...cv } = (await getCV(A))!;
    expect(cv).toEqual(makeCV());
    // Off by hours if the date were read in the connection's own time zone.
    expect(Math.abs(Date.now() - Date.parse(updatedAt!))).toBeLessThan(60_000);
  });

  it("patches a single section without touching the rest", async () => {
    await putCV(A, makeCV());
    await patchCV(A, { summary: "Patched summary." });
    expect(await getCV(A)).toMatchObject({ ...makeCV(), summary: "Patched summary." });
  });

  it("puts a whole CV in place of the old one, dropping sections it doesn't have", async () => {
    await putCV(A, makeCV({ languages: [{ language: "Hindi", proficiency: "Native" }] }));
    await putCV(A, makeCV());
    expect(await getCV(A)).not.toHaveProperty("languages");
  });

  it("keeps text from a messy PDF: NUL and half an emoji", async () => {
    await patchCV(A, { summary: "a\u0000b 🎯 日本 \ud83d" });
    expect((await getCV(A))!.summary).toBe("ab 🎯 日本 \ufffd");
  });

  it("refuses a record that is far too big, in plain words, and keeps the old one", async () => {
    await patchCV(A, { summary: "before" });
    await expect(patchCV(A, { summary: "x".repeat(1_100_000) })).rejects.toThrow(
      "This is too much to save",
    );
    expect((await getCV(A))!.summary).toBe("before");
  });
});

describe("profile store (live)", () => {
  it("creates the profile on a first partial save", async () => {
    expect(await getProfile(B)).toBeNull();
    await patchProfile(B, { target_roles: { primary: ["Nurse"] } });
    expect(await getProfile(B)).toMatchObject({ target_roles: { primary: ["Nurse"] } });
  });

  it("keeps both of two saves made at the same moment", async () => {
    await putProfile(A, makeProfile());
    const narrative = { headline: "New headline", exit_story: "" };
    const target_roles = { primary: ["Data Engineer"] };
    for (let i = 0; i < 10; i++) {
      await Promise.all([
        patchProfile(A, { narrative: { ...narrative, exit_story: String(i) } }),
        patchProfile(A, { target_roles: { primary: [`${target_roles.primary[0]} ${i}`] } }),
      ]);
      const saved = (await getProfile(A))!;
      expect(saved.narrative.exit_story).toBe(String(i));
      expect(saved.target_roles.primary).toEqual([`Data Engineer ${i}`]);
    }
    expect((await getProfile(A))!.candidate.full_name).toBe("Ada Lovelace");
  });

  it("isolates data between two users", async () => {
    const named = (full_name: string) =>
      makeProfile({ candidate: { ...makeProfile().candidate, full_name } });
    await Promise.all([putProfile(A, named("User A")), putProfile(B, named("User B"))]);
    expect((await getProfile(A))!.candidate.full_name).toBe("User A");
    expect((await getProfile(B))!.candidate.full_name).toBe("User B");
  });

  it("can't bring back a deleted account", async () => {
    await expect(putProfile(e2eUserId("gone"), makeProfile())).rejects.toThrow();
  });
});

describe("the copy from DynamoDB (live)", () => {
  const item = (id: string, updatedAt: string, headline: string) => ({
    PK: `PROFILE#${id}`,
    SK: "v1",
    ...makeProfile({ narrative: { headline, exit_story: "" } }),
    updatedAt,
  });
  const headline = async (id: string) => (await getProfile(id))?.narrative.headline;
  const copy = (...items: Record<string, unknown>[]) =>
    moveItems(items, "UserProfile", { dryRun: false });

  it("copies, does nothing twice, takes a later save and never an earlier one", async () => {
    await db.userProfile.deleteMany({ where: { userId: { in: USERS } } });
    const first = item(A, "2026-12-01T10:00:00.123Z", "first");
    expect(
      (await copy(first, item(e2eUserId("gone"), "2026-12-01T10:00:00Z", "x"))).copied,
    ).toEqual([A]);
    expect((await getProfile(A))!.updatedAt).toBe("2026-12-01T10:00:00.123Z");
    expect((await copy(first)).same).toEqual([A]);
    expect((await copy(item(A, "2026-12-02T10:00:00Z", "second"))).copied).toEqual([A]);
    expect((await copy(first)).newerHere).toEqual([A]);
    expect(await headline(A)).toBe("second");

    await patchProfile(A, { narrative: { headline: "in the new app", exit_story: "" } });
    expect((await copy(item(A, "2026-12-03T10:00:00Z", "third"))).newerHere).toEqual([A]);
    expect(await headline(A)).toBe("in the new app");
  });
});
