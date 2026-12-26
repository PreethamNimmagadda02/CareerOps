import { describe, expect, it, vi, beforeEach } from "vitest";

import { getCV, putCV, patchCV, deleteCV, type CV } from "../src/lib/cv-store.js";
import {
  getProfile,
  getStoredProfile,
  putProfile,
  patchProfile,
  deleteProfile,
  type Profile,
} from "../src/lib/profile-store.js";
import { cleanProfilePatch } from "../src/lib/profile-validation.js";
import { compensationToSave } from "../web/lib/salary.ts";

// Single mocked DynamoDB document client shared by both stores.
const { sendMock } = vi.hoisted(() => ({ sendMock: vi.fn() }));

// Only the client is faked: the stores also use the real (pure)
// `buildUpdateExpression` helper from the same module.
vi.mock("../src/lib/dynamo.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/dynamo.js")>();
  return {
    buildUpdateExpression: actual.buildUpdateExpression,
    ddb: { send: sendMock },
    TABLE_CV: "CVs",
    TABLE_PROFILE: "Profiles",
  };
});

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

beforeEach(() => vi.clearAllMocks());

describe("cv-store", () => {
  it("getCV returns null when no item exists", async () => {
    sendMock.mockResolvedValueOnce({});
    expect(await getCV("user-1")).toBeNull();
  });

  it("getCV reads the user-scoped PK/SK and strips key attributes", async () => {
    sendMock.mockResolvedValueOnce({ Item: { PK: "CV#user-1", SK: "v1", ...sampleCV } });

    const cv = await getCV("user-1");

    expect(cv).toEqual(sampleCV);
    expect(cv).not.toHaveProperty("PK");
    expect(cv).not.toHaveProperty("SK");
    const cmd = sendMock.mock.calls[0][0];
    expect(cmd.input).toMatchObject({
      TableName: "CVs",
      Key: { PK: "CV#user-1", SK: "v1" },
    });
  });

  // Final review M10: the tailor and render-cv CLIs read the CV the user may have just saved.
  it("getCV reads with a strongly consistent read only when asked to", async () => {
    sendMock.mockResolvedValue({ Item: { PK: "CV#user-1", SK: "v1", ...sampleCV } });

    await getCV("user-1");
    await getCV("user-1", { consistent: false });
    await getCV("user-1", { consistent: true });

    const [byDefault, notConsistent, consistent] = sendMock.mock.calls.map(([cmd]) => cmd.input);
    expect(byDefault).not.toHaveProperty("ConsistentRead");
    expect(notConsistent).not.toHaveProperty("ConsistentRead");
    expect(consistent.ConsistentRead).toBe(true);
    expect(consistent.Key).toEqual({ PK: "CV#user-1", SK: "v1" });
  });

  it("getCV throws an actionable error when the table is missing", async () => {
    sendMock.mockRejectedValueOnce({ name: "ResourceNotFoundException" });
    await expect(getCV("user-1")).rejects.toThrow(/dynamo:init/);
  });

  it("getCV rethrows unexpected errors untouched", async () => {
    sendMock.mockRejectedValueOnce(new Error("network boom"));
    await expect(getCV("user-1")).rejects.toThrow("network boom");
  });

  it("putCV writes the full record under the user PK and stamps updatedAt", async () => {
    sendMock.mockResolvedValueOnce({});
    await putCV("user-7", sampleCV);

    const cmd = sendMock.mock.calls[0][0];
    expect(cmd.input.TableName).toBe("CVs");
    expect(cmd.input.Item.PK).toBe("CV#user-7");
    expect(cmd.input.Item.SK).toBe("v1");
    expect(cmd.input.Item.summary).toBe("Engineer");
    expect(typeof cmd.input.Item.updatedAt).toBe("string");
  });

  it("patchCV builds a SET expression for only the provided fields", async () => {
    sendMock.mockResolvedValueOnce({});
    await patchCV("user-1", { summary: "New summary" });

    const cmd = sendMock.mock.calls[0][0];
    expect(cmd.input.Key).toEqual({ PK: "CV#user-1", SK: "v1" });
    expect(cmd.input.UpdateExpression).toContain("#f0 = :v0");
    expect(cmd.input.UpdateExpression).toContain("updatedAt = :ts");
    expect(cmd.input.ExpressionAttributeNames).toEqual({ "#f0": "summary" });
    expect(cmd.input.ExpressionAttributeValues[":v0"]).toBe("New summary");
    expect(typeof cmd.input.ExpressionAttributeValues[":ts"]).toBe("string");
  });

  it("patchCV is a no-op when no fields are supplied", async () => {
    await patchCV("user-1", {});
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("deletes the user's CV item", async () => {
    sendMock.mockResolvedValueOnce({});
    await deleteCV("u1");
    expect(sendMock.mock.calls[0][0].input).toEqual({
      TableName: "CVs",
      Key: { PK: "CV#u1", SK: "v1" },
    });
  });
});

describe("profile-store", () => {
  it("getProfile returns null when no item exists", async () => {
    sendMock.mockResolvedValueOnce({});
    expect(await getProfile("user-1")).toBeNull();
  });

  it("getProfile reads the PROFILE# PK and strips key attributes", async () => {
    sendMock.mockResolvedValueOnce({
      Item: { PK: "PROFILE#user-1", SK: "v1", ...sampleProfile },
    });

    const profile = await getProfile("user-1");

    expect(profile).toEqual(sampleProfile);
    const cmd = sendMock.mock.calls[0][0];
    expect(cmd.input.TableName).toBe("Profiles");
    expect(cmd.input.Key).toEqual({ PK: "PROFILE#user-1", SK: "v1" });
  });

  it("getProfile leaves out the settings the app no longer asks for; getStoredProfile doesn't", async () => {
    const old = {
      ...sampleProfile,
      candidate: { ...sampleProfile.candidate, github: "g", twitter: "t" },
      narrative: { ...sampleProfile.narrative, superpowers: ["s"], proof_points: [] },
    };
    sendMock.mockResolvedValue({ Item: { PK: "PROFILE#user-1", SK: "v1", ...old } });

    expect(await getProfile("user-1")).toEqual(sampleProfile);
    expect(await getStoredProfile("user-1")).toEqual(old);
  });

  it("getProfile reads with a strongly consistent read only when asked to", async () => {
    sendMock.mockResolvedValue({ Item: { PK: "PROFILE#user-1", SK: "v1", ...sampleProfile } });

    await getProfile("user-1");
    await getProfile("user-1", { consistent: false });
    await getProfile("user-1", { consistent: true });

    const [byDefault, notConsistent, consistent] = sendMock.mock.calls.map(([cmd]) => cmd.input);
    expect(byDefault).not.toHaveProperty("ConsistentRead");
    expect(notConsistent).not.toHaveProperty("ConsistentRead");
    expect(consistent.ConsistentRead).toBe(true);
    expect(consistent.Key).toEqual({ PK: "PROFILE#user-1", SK: "v1" });
  });

  it("getProfile throws an actionable error when the table is missing", async () => {
    sendMock.mockRejectedValueOnce({ name: "ResourceNotFoundException" });
    await expect(getProfile("user-1")).rejects.toThrow(/dynamo:init/);
  });

  it("putProfile writes under the user PROFILE# PK", async () => {
    sendMock.mockResolvedValueOnce({});
    await putProfile("user-9", sampleProfile);

    const cmd = sendMock.mock.calls[0][0];
    expect(cmd.input.Item.PK).toBe("PROFILE#user-9");
    expect(cmd.input.Item.SK).toBe("v1");
    expect(cmd.input.Item.candidate.full_name).toBe("Ada");
  });

  it("patchProfile updates only the provided top-level fields", async () => {
    sendMock.mockResolvedValueOnce({});
    await patchProfile("user-1", { compensation: sampleProfile.compensation });

    const cmd = sendMock.mock.calls[0][0];
    expect(cmd.input.ExpressionAttributeNames).toEqual({ "#f0": "compensation" });
    expect(cmd.input.ExpressionAttributeValues[":v0"]).toEqual(sampleProfile.compensation);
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

    sendMock.mockResolvedValueOnce({});
    await patchProfile("user-1", cleanProfilePatch({ compensation: cleared.compensation }));

    const { input } = sendMock.mock.calls[0][0];
    // The field as a whole is set ("SET compensation = …"), not key by key.
    expect(input.UpdateExpression).toBe("SET #f0 = :v0, updatedAt = :ts");
    expect(input.ExpressionAttributeNames).toEqual({ "#f0": "compensation" });
    expect(input.ExpressionAttributeValues[":v0"]).toEqual({
      ...sampleProfile.compensation,
      currency: "USD",
    });
  });

  it("patchProfile is a no-op when no fields are supplied", async () => {
    await patchProfile("user-1", {});
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("deletes the user's profile item", async () => {
    sendMock.mockResolvedValueOnce({});
    await deleteProfile("u1");
    expect(sendMock.mock.calls[0][0].input).toEqual({
      TableName: "Profiles",
      Key: { PK: "PROFILE#u1", SK: "v1" },
    });
  });
});
