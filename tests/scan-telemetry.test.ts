import { describe, expect, it } from "vitest";

import { parseScanTelemetry } from "../web/lib/scan-telemetry.js";

describe("parseScanTelemetry", () => {
  it("counts scored roles from Score lines in a short log", () => {
    const log = [
      "#1 📊 Score: 4.1/5",
      "📊 Progress: 1/3 roles evaluated",
      "#2 📊 Score: 3.2/5",
    ].join("\n");
    const t = parseScanTelemetry(log);
    expect(t.scored).toBe(2);
    expect(t.topScore).toBe(4.1);
  });

  it("ignores progress lines from other phases (e.g. the link check)", () => {
    const log = "📊 Progress: 40/69 openings checked";
    expect(parseScanTelemetry(log).scored).toBe(0);
  });

  it("reads what the scoring run's last line says", () => {
    const t = parseScanTelemetry("📊 41 evaluated  0 skipped  3 unreadable  48 errors");
    expect(t).toMatchObject({ evaluated: 41, errors: 48 });
    expect(parseScanTelemetry("📊 Progress: 1/3 roles evaluated").errors).toBeNull();
  });
});
