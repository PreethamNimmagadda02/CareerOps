/**
 * Asking the AI many short questions at once, as a scoring run does.
 *
 * One caller of a busy service can wait and try again by itself. Three hundred can't: each would
 * wait for its own refusal, and come back at the same moment as the others. Here they share one
 * queue, so a refusal slows all of them down once, every answer speeds them up a little, and a
 * service that is gone ends the run in minutes instead of after every question has used up its tries.
 */
import { refusal, timedOut, worthAnotherTry } from "./llm.js";
import { log } from "./logger.js";

/**
 * Ask one question. `usable` says whether an answer is worth keeping: one that isn't (it was cut
 * off, say) is asked for again. Rejects with the last error once the tries are used up.
 */
export type Ask = (prompt: string, usable: (answer: string) => boolean) => Promise<string>;

export interface AskManyOptions {
  /** Makes one call, without tries of its own (`callLLM` with `onceWithinMs`). */
  send: (prompt: string) => Promise<string>;
  /** The most calls going at the same time. */
  atOnce: number;
  /**
   * How often a question is asked in all. Refusals don't count, nor do failures of the service
   * while it answers nobody.
   */
  tries?: number;
  /**
   * How long to wait after a failure, or a refusal that doesn't say. A service that is full lets some calls
   * through among those it refuses, so asking again soon gets more answers than a long wait.
   */
  refusedWaitMs?: number;
  /** How long to go on without one answer, and the longest wait a refusal may ask for. */
  giveUpMs?: number;
}

/** The service gave no answer for so long that nothing more was asked. */
export class NoAnswers extends Error {
  override name = "NoAnswers";
}

interface Question {
  /** Its place in the order the questions came in, kept when it is asked again. */
  place: number;
  prompt: string;
  usable: (answer: string) => boolean;
  triesLeft: number;
  /** The last call for it that the service failed. */
  failedCall?: number;
  resolve: (answer: string) => void;
  reject: (reason: unknown) => void;
}

export function askMany(opts: AskManyOptions): Ask {
  const { send, tries = 3, refusedWaitMs = 1_000, giveUpMs = 120_000 } = opts;
  const most = Math.max(1, opts.atOnce);
  /** How many calls may go now: halved by a refusal, one more with every answer. */
  let limit = most;
  /** Asked, and neither answered nor given up. */
  const open = new Set<Question>();
  /** Those of them that wait for a call, in order. */
  const queue: Question[] = [];
  /** Those the service failed, until it answers somebody or nothing else is left to ask. */
  const aside: Question[] = [];
  let asked = 0;
  let going = 0;
  let calls = 0;
  /** The newest call that was answered. */
  let answered = -1;
  /** Calls before this one say nothing new about the limit: it was halved after they left. */
  let halvedAt = 0;
  let pausedUntil = 0;
  let resume: NodeJS.Timeout | undefined;
  let patience: NodeJS.Timeout | undefined;
  let over: NoAnswers | null = null;

  function giveUp(why: string): void {
    over = new NoAnswers(why);
    clearTimeout(resume);
    clearTimeout(patience);
    queue.length = 0;
    for (const question of open) question.reject(over);
    open.clear();
  }

  /** Starts the wait for an answer anew, or ends it when no question is open. */
  function waitForAnswer(): void {
    clearTimeout(patience);
    if (over || open.size === 0) return;
    patience = setTimeout(
      () => giveUp(`The AI service gave no answer for ${Math.round(giveUpMs / 1000)} seconds.`),
      giveUpMs,
    );
  }

  function putBack(question: Question): void {
    const at = queue.findIndex(({ place }) => place > question.place);
    queue.splice(at === -1 ? queue.length : at, 0, question);
  }

  function bringBack(): void {
    for (const question of aside.splice(0)) putBack(question);
  }

  function settle(question: Question, finish: () => void): void {
    open.delete(question);
    finish();
    if (open.size === 0) waitForAnswer();
  }

  function slowDown(call: number, waitMs: number): void {
    if (waitMs > giveUpMs) {
      giveUp("The AI service asked to wait longer than a run can.");
      return;
    }
    pausedUntil = Math.max(pausedUntil, Date.now() + waitMs);
    if (call < halvedAt) return;
    halvedAt = calls;
    if (limit === 1) return;
    limit = Math.floor(limit / 2);
    log.warn(
      `⏳ The AI service is busy or down. Going on in ${Math.round(waitMs / 1000)} s, ${limit} at once.`,
    );
  }

  async function call(question: Question): Promise<void> {
    const number = calls++;
    going += 1;
    try {
      const answer = await send(question.prompt);
      if (over) return;
      waitForAnswer();
      answered = Math.max(answered, number);
      bringBack();
      if (number >= halvedAt) limit = Math.min(most, limit + 1);
      if (question.usable(answer)) settle(question, () => question.resolve(answer));
      else retry(question, new Error("The AI's answer couldn't be used."));
    } catch (err) {
      if (over) return;
      const refused = refusal(err);
      if (refused) {
        putBack(question);
        slowDown(number, refused.waitMs ?? refusedWaitMs);
      } else if (worthAnotherTry(err) && !timedOut(err)) failed(question, number, err);
      else if (worthAnotherTry(err)) retry(question, err);
      else settle(question, () => question.reject(err));
    } finally {
      going -= 1;
      fill();
    }
  }

  /**
   * The service failed at once. When a call sent later was answered, the trouble is this question's
   * own and costs it a try. Otherwise the service is down: 40 questions would use up their tries in
   * a second. So it stands aside, for the others to find out when the service is back.
   */
  function failed(question: Question, number: number, reason: unknown): void {
    const own = answered > (question.failedCall ?? number);
    question.failedCall = number;
    if (own) {
      retry(question, reason);
      return;
    }
    aside.push(question);
    slowDown(number, refusedWaitMs);
  }

  function retry(question: Question, reason: unknown): void {
    question.triesLeft -= 1;
    if (question.triesLeft > 0) putBack(question);
    else settle(question, () => question.reject(reason));
  }

  /** Starts as many calls as the limit allows, or comes back when the pause is over. */
  function fill(): void {
    if (queue.length === 0) bringBack();
    if (over || queue.length === 0) return;
    const pause = pausedUntil - Date.now();
    if (pause > 0) {
      clearTimeout(resume);
      resume = setTimeout(fill, pause);
      return;
    }
    while (going < limit) {
      const next = queue.shift();
      if (!next) return;
      void call(next);
    }
  }

  return (prompt, usable) =>
    new Promise((resolve, reject) => {
      if (over) {
        reject(over);
        return;
      }
      const question = { place: asked++, prompt, usable, triesLeft: tries, resolve, reject };
      open.add(question);
      queue.push(question);
      if (open.size === 1) waitForAnswer();
      fill();
    });
}
