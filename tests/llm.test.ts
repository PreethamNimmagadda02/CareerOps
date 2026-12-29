import { beforeEach, describe, expect, it, vi } from "vitest";

const { create } = vi.hoisted(() => ({ create: vi.fn() }));

vi.mock("openai", () => ({
  default: vi.fn().mockImplementation(() => ({ chat: { completions: { create } } })),
}));
vi.mock("../src/lib/logger.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { callLLM } from "../src/lib/llm.js";
import { log } from "../src/lib/logger.js";

const OPTS = { prompt: "p", apiKey: "k", baseURL: "http://llm.local/v1", model: "m" };

const answer = (content: string, finish_reason: string) => ({
  choices: [{ message: { content }, finish_reason }],
});

// FR3-M16: a cut-off answer may have lost its last sections (the VERDICT line), so say so.
describe("callLLM", () => {
  beforeEach(() => vi.clearAllMocks());

  it("warns when the answer was cut off at the length limit, and still returns it", async () => {
    create.mockResolvedValue(answer("## ARCHETYPE\n...", "length"));

    await expect(callLLM(OPTS)).resolves.toBe("## ARCHETYPE\n...");

    expect(log.warn).toHaveBeenCalledOnce();
    expect(vi.mocked(log.warn).mock.calls[0]![0]).toMatch(/cut off/);
  });

  it("warns for a provider that reports max_tokens instead", async () => {
    create.mockResolvedValue(answer("partial", "max_tokens"));

    await callLLM(OPTS);

    expect(log.warn).toHaveBeenCalledOnce();
  });

  it("says nothing when the answer finished", async () => {
    create.mockResolvedValue(answer("VERDICT: SKIP — x", "stop"));

    await expect(callLLM(OPTS)).resolves.toBe("VERDICT: SKIP — x");

    expect(log.warn).not.toHaveBeenCalled();
  });
});
