import { beforeEach, describe, expect, it, vi } from "vitest";

const { create } = vi.hoisted(() => ({ create: vi.fn() }));

vi.mock("openai", () => ({
  default: vi.fn().mockImplementation(() => ({ chat: { completions: { create } } })),
}));
vi.mock("../src/lib/logger.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import OpenAI from "openai";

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

const NEMOTRON = "nvidia/nemotron-3.5-super-vl-120b-a12b";

// 2027-01-01: with its thinking off, Nemotron sent a résumé's lines back word for word whatever
// the prompt said; with it on, and told to, it reworded them, in about a minute.
describe("callLLM and the model's thinking", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    create.mockResolvedValue(answer("ok", "stop"));
  });

  const body = () => create.mock.calls[0]![0] as Record<string, unknown>;

  it("switches Nemotron's thinking off unless the caller asks for it", async () => {
    await callLLM({ ...OPTS, model: NEMOTRON });

    expect(body().chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(body()).not.toHaveProperty("reasoning_budget");
  });

  it("leaves it on for a caller that asks, and keeps 4,000 tokens of the limit for the answer", async () => {
    await callLLM({ ...OPTS, model: NEMOTRON, thinking: true, maxTokens: 16_000 });

    expect(body().chat_template_kwargs).toEqual({ enable_thinking: true });
    expect(body().reasoning_budget).toBe(12_000);
    expect(body().max_tokens).toBe(16_000);
  });

  it("sends a model it knows no switch for nothing extra", async () => {
    await callLLM({ ...OPTS, thinking: true });

    expect(body()).not.toHaveProperty("chat_template_kwargs");
    expect(body()).not.toHaveProperty("reasoning_budget");
  });

  it("gives one attempt 120 seconds, or the time the caller names", async () => {
    await callLLM(OPTS);
    await callLLM({ ...OPTS, timeoutMs: 240_000 });

    const timeouts = vi.mocked(OpenAI).mock.calls.map(([options]) => options?.timeout);
    expect(timeouts).toEqual([120_000, 240_000]);
  });
});
