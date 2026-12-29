/**
 * How the time of `run` grows with its input, for "in linear time" tests. A limit in milliseconds
 * either fails on a slow, busy machine or is too loose to catch a quadratic pattern; the ratio of
 * two sizes run on the same machine is neither. Only this process's CPU time counts: on a busy
 * machine the longer run always waits for its turn, so by the clock even linear work looks slow.
 */

/** What `growth` stays under when the work is linear: linear gives about 8, quadratic about 64. */
export const LINEAR = 24;

/** The most times each size runs before a high ratio is believed. */
const ROUNDS = 10;

/** Runs shorter than this many milliseconds count as this long: too short to compare. */
const SHORTEST_MS = 0.5;

/** A run over this many milliseconds isn't tried again: no pause of the machine is that long. */
const HOPELESS_MS = 2_000;

function timed(run: (size: number) => unknown, size: number): number {
  const start = process.cpuUsage();
  run(size);
  const { user, system } = process.cpuUsage(start);
  return (user + system) / 1000;
}

/**
 * The CPU time `run` takes for `8 * size` over its time for `size`, best of a few runs of each, so a
 * pause of the machine doesn't count. The larger size runs once when that already looks linear.
 */
export function growth(run: (size: number) => unknown, size: number): number {
  let small = Math.min(timed(run, size), timed(run, size));
  let large = Number.POSITIVE_INFINITY;
  for (let round = 0; round < ROUNDS && !(large / small < LINEAR); round += 1) {
    small = Math.max(SHORTEST_MS, Math.min(small, timed(run, size)));
    const again = timed(run, 8 * size);
    large = Math.min(large, again);
    if (again > HOPELESS_MS) break;
  }
  return large / small;
}
