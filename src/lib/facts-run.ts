/**
 * Reading job facts with the AI: one short call per description, and the answer stored with its
 * posting for everyone (src/lib/job-facts.ts says what is asked; src/lib/postings.ts stores it).
 *
 * The shared scan reads a capped number after it has read descriptions, and `npm run facts` works
 * through the postings that already had one. A run never fails its caller: a posting that can't be
 * read is marked tried and comes round again, and when the service stops answering, or the run's
 * time is up, the rest wait for the next run.
 */
import { askMany, NoAnswers } from "./ask-many.js";
import { mapLimit } from "./concurrency.js";
import { resolveEvaluateProvider } from "./evaluate-run.js";
import { checkJdReadable, MAX_JD_CHARS } from "./jd.js";
import { buildFactsPrompt, FACTS_MAX_TOKENS, parseFacts } from "./job-facts.js";
import { callLLM } from "./llm.js";
import { log } from "./logger.js";
import { markPostingFactsTried, type PostingToRead, setPostingFacts } from "./postings.js";

/** How many answers are asked for at once. Short calls: half of what a scoring run asks for. */
export const FACTS_AT_ONCE = 20;
/** The whole answer must be here after this long. It is eleven short lines. */
export const FACTS_WITHIN_MS = 30_000;
/** The most postings one shared scan reads facts for. The backlog drains across scans. */
export const FACTS_PER_SCAN = 2000;
/** A posting whose facts couldn't be read is asked again after this long. */
export const FACTS_RETRY_MS = 24 * 60 * 60 * 1000;
/**
 * How long the shared scan's step may go on starting calls. A service that refuses most calls and
 * answers a few never counts as gone, and every user's refresh waits behind the step. A healthy
 * service reads 2,000 in about half of this.
 */
export const FACTS_STEP_MS = 15 * 60 * 1000;

export interface FactsRunResult {
  /** Facts read and stored. */
  read: number;
  /** Postings whose answer couldn't be had or used; each is marked tried. */
  failed: number;
  /** The service stopped answering, or can't be asked at all: the rest wait, untouched. */
  stopped: boolean;
  /** The run's time was up before every posting was asked about: the rest wait, untouched. */
  outOfTime: boolean;
}

export interface FactsRunOptions {
  atOnce?: number;
  /** Makes one call, for tests. Without it the service scoring uses is asked. */
  send?: (prompt: string) => Promise<string>;
  /** The model's name to store with the facts, when `send` is given. */
  model?: string;
  /** How long to go on without one answer before the run stops. Default: `askMany`'s. */
  giveUpMs?: number;
  /**
   * No posting is asked about after this long. The calls already going are waited for. Default:
   * no limit.
   */
  withinMs?: number;
}

/** The one call and the model's name, or null when no service can be asked. */
function service(
  opts: FactsRunOptions,
): { send: (prompt: string) => Promise<string>; model: string } | null {
  if (opts.send) return { send: opts.send, model: opts.model ?? "" };
  try {
    const { provider, model, apiKey, missingKeyWarning } = resolveEvaluateProvider();
    if (missingKeyWarning) {
      for (const line of missingKeyWarning) log.warn(line);
      return null;
    }
    return {
      send: (prompt) =>
        callLLM({
          prompt,
          apiKey,
          baseURL: provider.baseURL,
          model,
          maxTokens: FACTS_MAX_TOKENS,
          onceWithinMs: FACTS_WITHIN_MS,
        }),
      model,
    };
  } catch (err) {
    log.warn(`⚠️  Job facts can't be read: ${(err as Error).message}`);
    return null;
  }
}

/** The service refused the key. That says nothing about the posting that was asked about. */
function keyRefused(err: unknown): boolean {
  const status = (err as { status?: unknown } | null)?.status;
  return status === 401 || status === 403;
}

type Outcome = "read" | "late" | "failed" | "stopped";

/** Read and store the facts of `postings`. Never rejects. */
export async function readFactsFor(
  postings: readonly PostingToRead[],
  opts: FactsRunOptions = {},
): Promise<FactsRunResult> {
  const result: FactsRunResult = { read: 0, failed: 0, stopped: false, outOfTime: false };
  if (postings.length === 0) return result;
  const ai = service(opts);
  if (!ai) return { ...result, stopped: true };

  // One queue for the run, so a busy service slows every call down together.
  const atOnce = opts.atOnce ?? FACTS_AT_ONCE;
  const ask = askMany({
    send: ai.send,
    atOnce,
    ...(opts.giveUpMs !== undefined && { giveUpMs: opts.giveUpMs }),
  });
  const end = opts.withinMs === undefined ? Infinity : Date.now() + opts.withinMs;
  const timeIsUp = (): boolean => Date.now() >= end;
  const tried = (url: string) => markPostingFactsTried(url).catch(() => {});

  const readOne = async (posting: PostingToRead): Promise<Outcome> => {
    // The prompt gets what a score's prompt would; a page that is no description gets no call.
    const jdText = posting.jd.slice(0, MAX_JD_CHARS);
    if (!checkJdReadable(jdText).ok) {
      await tried(posting.url);
      return "failed";
    }
    let answer: string;
    try {
      answer = await ask(
        buildFactsPrompt({ ...posting, jdText }),
        (text) => parseFacts(text, jdText, ai.model).facts !== null,
      );
    } catch (err) {
      if (err instanceof NoAnswers || keyRefused(err)) return "stopped";
      await tried(posting.url);
      return "failed";
    }
    const { facts, eligibility } = parseFacts(answer, jdText, ai.model);
    if (!facts) return "failed";
    // Judged against the whole stored text: an answer for a description since replaced isn't kept.
    return (await setPostingFacts(posting.url, posting.jd, facts, eligibility)) ? "read" : "late";
  };

  // As many postings in hand as calls may go at once, so one that hasn't been asked about yet can
  // still be left alone: once the service is gone or the key refused, and once the time is up.
  await mapLimit([...postings], atOnce, async (posting) => {
    if (result.stopped) return;
    if (timeIsUp()) {
      result.outOfTime = true;
      return;
    }
    const outcome = await readOne(posting).catch((err: unknown): Outcome => {
      log.warn(`⚠️  Couldn't store the facts of ${posting.url}: ${(err as Error).message}`);
      return "failed";
    });
    if (outcome === "read") result.read += 1;
    else if (outcome === "failed") result.failed += 1;
    else if (outcome === "stopped") result.stopped = true;
  });
  return result;
}
