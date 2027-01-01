import OpenAI from "openai";

import type { ProviderConfig } from "../types.js";
import { log } from "./logger.js";

// Adding a provider here? Name it in AI_PROVIDERS in web/lib/privacy.ts; tests/privacy.test.ts checks.
const BUILTIN_PROVIDERS: Record<string, ProviderConfig> = {
  zen: {
    baseURL: "https://opencode.ai/zen/v1",
    defaultModel: "deepseek-v4-flash-free",
    authEnvVar: "OPENCODE_API_KEY",
  },
  nvidia: {
    baseURL: "https://integrate.api.nvidia.com/v1",
    // NVIDIA retired nemotron-3-super-120b-a12b (requests now get HTTP 410);
    // this is its successor, same size.
    defaultModel: "nvidia/nemotron-3.5-super-vl-120b-a12b",
    authEnvVar: "NVIDIA_API_KEY",
  },
};

/** The ids of the built-in providers; the privacy notice names each one. */
export const BUILTIN_PROVIDER_IDS: readonly string[] = Object.keys(BUILTIN_PROVIDERS);

/**
 * Extra request-body fields a specific model needs, keyed by model id.
 *
 * Nemotron Super reasons by default, and reasoning tokens count against
 * `max_tokens`: on the résumé prompt Nemotron 3 Super spent 5,962 of 6,000
 * thinking and the JSON answer was cut off after 111 characters. With thinking
 * off the same request finishes in ~10s. Nemotron 3.5 Super VL accepts the same
 * switch (checked 2026-12-21: no reasoning returned, about half the latency).
 * Keyed by model rather than provider because other NVIDIA-hosted models
 * aren't known to accept this flag. The retired model's entry stays for anyone
 * pinning it with CAREER_OPS_MODEL until NVIDIA's 410 makes them move.
 */
const THINKING_OFF = { chat_template_kwargs: { enable_thinking: false } };
const MODEL_EXTRA_BODY: Record<string, Record<string, unknown>> = {
  "nvidia/nemotron-3.5-super-vl-120b-a12b": THINKING_OFF,
  "nvidia/nemotron-3-super-120b-a12b": THINKING_OFF,
};

/** What a thinking model's limit keeps for the answer itself. */
const ANSWER_TOKENS = 4000;

/**
 * The extra fields for a caller that wants the model to think (`thinking: true`), for the models
 * that have the switch above; nothing for any other model.
 *
 * Fast is not always enough. With its thinking off, Nemotron 3.5 Super VL sent a résumé's lines
 * back word for word, whatever the prompt said (2027-01-01: the same reply from 7 different
 * prompts). With it on, and told to reword, it did, in 50 to 105 seconds, after 5,000 to 10,500
 * tokens of thinking.
 *
 * Thinking counts against `max_tokens`, so `reasoning_budget` ends it while ANSWER_TOKENS are
 * left: without that, long thinking cuts the answer off. NVIDIA keeps to the budget to the token
 * (asked for 3,000, it used 2,999).
 */
function thinkingBody(model: string, maxTokens: number): Record<string, unknown> {
  if (!(model in MODEL_EXTRA_BODY)) return {};
  return {
    chat_template_kwargs: { enable_thinking: true },
    reasoning_budget: Math.max(1, maxTokens - ANSWER_TOKENS),
  };
}

/** Resolve a provider by name. Throws if the provider is unknown. */
export function resolveProvider(providerArg: string): ProviderConfig {
  const provider = BUILTIN_PROVIDERS[providerArg];
  if (provider) return provider;
  throw new Error(
    `Unknown provider "${providerArg}". Available: ${BUILTIN_PROVIDER_IDS.join(", ")}`,
  );
}

const MAX_WAIT_SECONDS = 60;

/** How long an answer's `Retry-After` asks to wait, given in seconds or as a date; null without one. */
function waitAskedFor(headers: Headers): number | null {
  const after = headers.get("retry-after");
  if (!after) return null;
  const ms = Number.isNaN(Number(after)) ? Date.parse(after) - Date.now() : Number(after) * 1000;
  return Number.isNaN(ms) ? null : Math.max(0, ms);
}

/**
 * `fetch`, marking an answer not to be retried when it asks for a longer wait than
 * MAX_WAIT_SECONDS. The client waits as long as it is told, and a spent daily quota
 * can say "tomorrow": the run would hang until then instead of failing.
 */
async function fetchWithShortWaits(...request: Parameters<typeof fetch>): Promise<Response> {
  const res = await fetch(...request);
  if ((waitAskedFor(res.headers) ?? 0) <= MAX_WAIT_SECONDS * 1000) return res;
  const headers = new Headers(res.headers);
  headers.set("x-should-retry", "false");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** What the client's errors say about the answer; an error without a status had none. */
const answerOf = (err: unknown) => err as { status?: number; headers?: Headers } | null | undefined;

/** The service refused the call for being one too many. `waitMs` is the wait it asked for, if any. */
export function refusal(err: unknown): { waitMs: number | null } | null {
  const { status, headers } = answerOf(err) ?? {};
  if (status !== 429) return null;
  return { waitMs: headers ? waitAskedFor(headers) : null };
}

/** The call can work when it is made again: no answer came, or the service itself failed. */
export function worthAnotherTry(err: unknown): boolean {
  const { status } = answerOf(err) ?? {};
  return status === undefined || status === 408 || status === 409 || status >= 500;
}

/** The answer didn't come in the time the call had. */
export function timedOut(err: unknown): boolean {
  return (
    err instanceof OpenAI.APIUserAbortError ||
    err instanceof OpenAI.APIConnectionTimeoutError ||
    // While the answer's text is read, the time limit fails by its own name.
    ["AbortError", "TimeoutError"].includes((err as Error | null)?.name ?? "")
  );
}

/**
 * Send a single-turn chat completion and return the message content.
 *
 * The client retries transient failures (429 rate limits, 5xx, timeouts,
 * connection resets) with a growing wait, or the provider's `Retry-After` up to
 * a minute.
 * This matters at scale: many workers share one provider quota, so rate limits
 * are the common case, not the exception.
 */
export async function callLLM(opts: {
  prompt: string;
  apiKey: string;
  baseURL: string;
  model: string;
  temperature?: number;
  maxTokens?: number;
  /**
   * Ask only once, and fail when the whole answer isn't here after this long. For a caller that
   * tries again itself (`askMany`). The client's own timeout ends with the headers.
   */
  onceWithinMs?: number;
  /**
   * Let the model think before it answers, if it has the switch (see `thinkingBody`). Slower by
   * about a minute, and the thinking counts against `maxTokens`: give it room.
   */
  thinking?: boolean;
  /** How long one attempt may take. 120 seconds unless given; a thinking call needs more. */
  timeoutMs?: number;
}): Promise<string> {
  const maxTokens = opts.maxTokens ?? 4096;
  const client = new OpenAI({
    apiKey: opts.apiKey,
    baseURL: opts.baseURL,
    maxRetries: opts.onceWithinMs === undefined ? 4 : 0,
    // A full evaluation on Nemotron 3.5 Super takes ~40-50s with nothing else
    // running (6-8k chars of output); 60s cut slower answers off under load.
    timeout: opts.timeoutMs ?? 120_000,
    fetch: fetchWithShortWaits,
  });

  const resp = await client.chat.completions.create(
    {
      model: opts.model,
      messages: [{ role: "user", content: opts.prompt }],
      temperature: opts.temperature ?? 0.3,
      max_tokens: maxTokens,
      ...(opts.thinking ? thinkingBody(opts.model, maxTokens) : MODEL_EXTRA_BODY[opts.model]),
    },
    opts.onceWithinMs === undefined
      ? undefined
      : { signal: AbortSignal.timeout(opts.onceWithinMs) },
  );
  const choice = resp.choices[0];
  // OpenAI-style APIs say "length"; some compatible providers say "max_tokens".
  const finish: string | null | undefined = choice?.finish_reason;
  if (finish === "length" || finish === "max_tokens") {
    log.warn(
      `⚠️  The model's answer was cut off at the ${maxTokens}-token limit; its last sections may be missing.`,
    );
  }
  return choice?.message?.content || "";
}
