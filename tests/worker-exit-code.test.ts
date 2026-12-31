import { describe, expect, it } from "vitest";

import { exitCodeOf } from "../src/worker/exit-code.js";

describe("exitCodeOf", () => {
  it("is the code the process ended with", () => {
    expect(exitCodeOf(0, null)).toBe(0);
    expect(exitCodeOf(3, null)).toBe(3);
  });

  it("is never success for a process that was killed", () => {
    // Out of memory, say. The numbers are the ones a shell gives.
    expect(exitCodeOf(null, "SIGKILL")).toBe(137);
    expect(exitCodeOf(null, "SIGTERM")).toBe(143);
    expect(exitCodeOf(null, null)).toBe(1);
  });
});
