import { beforeEach, expect, it, vi } from "vitest";

// The session comes from Auth.js and the User row from Postgres: both are stand-ins here.
// The web app's "@/" alias isn't resolved by vitest, so "@/auth" is mocked by name.
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("../src/lib/db.js", () => ({ db: { user: { findUnique: vi.fn() } } }));

import { auth } from "@/auth";
import { db } from "../src/lib/db.js";
import { requireUserId, userStillExists } from "../web/lib/session.ts";

beforeEach(() => {
  vi.resetAllMocks();
});

it("is null without a session, and doesn't query", async () => {
  vi.mocked(auth).mockResolvedValue(null as never);
  expect(await requireUserId()).toBeNull();
  expect(db.user.findUnique).not.toHaveBeenCalled();
});

it("is the id of a user who still exists", async () => {
  vi.mocked(auth).mockResolvedValue({ user: { id: "u1" } } as never);
  vi.mocked(db.user.findUnique).mockResolvedValue({ id: "u1" } as never);
  expect(await requireUserId()).toBe("u1");
  expect(db.user.findUnique).toHaveBeenCalledWith({ where: { id: "u1" }, select: { id: true } });
});

it("is null for a session whose account was deleted", async () => {
  vi.mocked(auth).mockResolvedValue({ user: { id: "u1" } } as never);
  vi.mocked(db.user.findUnique).mockResolvedValue(null);
  expect(await requireUserId()).toBeNull();
});

it("says whether a user row still exists, by one primary-key lookup", async () => {
  vi.mocked(db.user.findUnique).mockResolvedValueOnce({ id: "u1" } as never);
  expect(await userStillExists("u1")).toBe(true);
  expect(db.user.findUnique).toHaveBeenCalledWith({ where: { id: "u1" }, select: { id: true } });

  vi.mocked(db.user.findUnique).mockResolvedValueOnce(null);
  expect(await userStillExists("u1")).toBe(false);
});

it("doesn't call a session valid when its user row is gone, through the same lookup", async () => {
  vi.mocked(auth).mockResolvedValue({ user: { id: "u1" } } as never);
  vi.mocked(db.user.findUnique).mockResolvedValue(null);
  expect(await requireUserId()).toBeNull();
  expect(db.user.findUnique).toHaveBeenCalledTimes(1);
});
