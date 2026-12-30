import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Next runs `register` once when a server starts, and gives it a copy of each module it imports
// that isn't the routes' copy. So what it builds has to be found from another copy.
import { register } from "../web/instrumentation.ts";

type Places = typeof import("../web/lib/options/places.ts");
const freshCopy = async (): Promise<Places> => {
  vi.resetModules();
  return import("../web/lib/options/places.ts");
};

beforeEach(() => {
  delete (globalThis as { careerOpsPlaces?: unknown }).careerOpsPlaces;
});
afterEach(() => vi.unstubAllEnvs());

describe("what a starting server prepares", () => {
  it("builds the places once, for every copy of the module", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    await register();
    const built = (globalThis as { careerOpsPlaces?: unknown }).careerOpsPlaces;
    expect(built).toBeDefined();
    expect((await freshCopy()).allPlaces()).toBe(built);
    expect((await freshCopy()).allPlaces()).toBe(built);
  });

  it("does nothing where the middleware runs, which suggests no places", async () => {
    vi.stubEnv("NEXT_RUNTIME", "edge");
    await register();
    expect(globalThis).not.toHaveProperty("careerOpsPlaces");
  });
});
