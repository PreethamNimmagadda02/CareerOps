import { constants } from "node:os";

/**
 * The exit code of a child process from what its "close" event says. A process that was killed,
 * for want of memory say, has a signal and no code: that is 128 and the signal's number, as in a
 * shell, and never 0, which would pass for a run that finished.
 */
export function exitCodeOf(code: number | null, signal: NodeJS.Signals | null): number {
  if (code !== null) return code;
  return signal === null ? 1 : 128 + constants.signals[signal];
}
