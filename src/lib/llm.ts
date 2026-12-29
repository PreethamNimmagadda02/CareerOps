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

/** Resolve a provider by name. Throws if the provider is unknown. */
export function resolveProvider(providerArg: string): ProviderConfig {
  const provider = BUILTIN_PROVIDERS[providerArg];
  if (provider) return provider;
  throw new Error(
    `Unknown provider "${providerArg}". Available: ${BUILTIN_PROVIDER_IDS.join(", ")}`,
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Transient failures worth retrying: rate limits, timeouts, 5xx, network. */
function isRetryable(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  if (status === 408 || status === 409 || status === 429) return true;
  if (typeof status === "number" && status >= 500) return true;
  // Network-level errors from the SDK / undici (no HTTP status).
  const name = (err as { name?: string })?.name ?? "";
  const code = (err as { code?: string })?.code ?? "";
  if (/APIConnection|Timeout/i.test(name)) return true;
  if (/ECONNRESET|ETIMEDOUT|ECONNREFUSED|EPIPE|EAI_AGAIN/.test(code)) return true;
  return false;
}

/** Honor a provider `Retry-After` (seconds or HTTP-date) when present. */
function retryAfterMs(err: unknown): number | null {
  const headers = (err as { headers?: Record<string, string> })?.headers;
  const raw = headers?.["retry-after"];
  if (!raw) return null;
  const secs = Number(raw);
  if (Number.isFinite(secs)) return secs * 1000;
  const date = Date.parse(raw);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null;
}

/**
 * Send a single-turn chat completion and return the message content.
 *
 * Retries transient failures (429 rate limits, 5xx, timeouts, connection
 * resets) with exponential backoff + jitter, honoring a `Retry-After` header
 * when the provider sends one. This matters at scale: many workers share one
 * provider quota, so rate limits are the common case, not the exception.
 * Tunable via CAREER_OPS_LLM_MAX_RETRIES / CAREER_OPS_LLM_TIMEOUT_MS.
 */
export async function callLLM(opts: {
  prompt: string;
  apiKey: string;
  baseURL: string;
  model: string;
  temperature?: number;
  maxTokens?: number;
}): Promise<string> {
  const maxRetries = Number(process.env.CAREER_OPS_LLM_MAX_RETRIES ?? 4);
  const maxTokens = opts.maxTokens ?? 4096;
  // A full evaluation on Nemotron 3.5 Super takes ~40-50s with nothing else
  // running (6-8k chars of output); 60s cut slower answers off under load.
  const timeout = Number(process.env.CAREER_OPS_LLM_TIMEOUT_MS ?? 120_000);
  // We manage retries ourselves (maxRetries: 0) so backoff is explicit + logged.
  const client = new OpenAI({ apiKey: opts.apiKey, baseURL: opts.baseURL, maxRetries: 0, timeout });

  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const resp = await client.chat.completions.create({
        model: opts.model,
        messages: [{ role: "user", content: opts.prompt }],
        temperature: opts.temperature ?? 0.3,
        max_tokens: maxTokens,
        ...MODEL_EXTRA_BODY[opts.model],
      });
      const choice = resp.choices[0];
      // OpenAI-style APIs say "length"; some compatible providers say "max_tokens".
      const finish: string | null | undefined = choice?.finish_reason;
      if (finish === "length" || finish === "max_tokens") {
        log.warn(
          `⚠️  The model's answer was cut off at the ${maxTokens}-token limit; its last sections may be missing.`,
        );
      }
      return choice?.message?.content || "";
    } catch (err) {
      lastErr = err;
      if (attempt === maxRetries || !isRetryable(err)) break;
      // Prefer the server's Retry-After; else exponential backoff (cap 30s) + jitter.
      const backoff = retryAfterMs(err) ?? Math.min(30_000, 500 * 2 ** attempt);
      await sleep(backoff + Math.floor(Math.random() * 250));
    }
  }
  throw lastErr;
}
