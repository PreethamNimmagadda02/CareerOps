import { beforeEach, describe, expect, it, vi } from "vitest";

// Nothing here reaches Postgres: the session and the tracker are stand-ins.
vi.mock("@/lib/session", () => ({ requireUserId: vi.fn() }));
vi.mock("@/lib/tracker", () => ({ readApplicationDetails: vi.fn() }));

import { requireUserId } from "@/lib/session";
import { readApplicationDetails } from "@/lib/tracker";
import { GET } from "../web/app/api/applications/[id]/route.ts";

const USER = "user-1";
const ID = "3f2b8c1e-1d2a-4c5b-9e8f-0a1b2c3d4e5f";
const DETAILS = { tldr: "Builds the payments platform.", dimensions: [], gaps: [] };

const get = (id: string): Promise<Response> =>
  GET(new Request(`http://localhost/api/applications/${id}`), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(requireUserId).mockResolvedValue(USER);
  vi.mocked(readApplicationDetails).mockResolvedValue(DETAILS as never);
});

describe("GET /api/applications/[id]", () => {
  it("gives the details of the signed-in user's job", async () => {
    const res = await get(ID);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ details: DETAILS });
    expect(readApplicationDetails).toHaveBeenCalledWith(USER, ID);
  });

  it("refuses a visitor who isn't signed in, reading nothing", async () => {
    vi.mocked(requireUserId).mockResolvedValue(null);
    expect((await get(ID)).status).toBe(401);
    expect(readApplicationDetails).not.toHaveBeenCalled();
  });

  it("says a job wasn't found, whether it is missing, another user's or no id at all", async () => {
    vi.mocked(readApplicationDetails).mockResolvedValue(null);
    expect((await get(ID)).status).toBe(404);
    expect((await get("not-an-id")).status).toBe(404);
    expect(readApplicationDetails).toHaveBeenCalledTimes(1);
  });

  it("keeps the reason of a failed read out of the answer", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(readApplicationDetails).mockRejectedValue(new Error("connect 10.0.0.5:5432"));
    const res = await get(ID);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("10.0.0.5");
    expect(logged).toHaveBeenCalledTimes(1);
  });
});
