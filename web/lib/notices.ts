/** `list` with `notice` in it: in the place of the one about the same thing, or else last. */
export function placeNotice<T extends { key?: string }>(list: readonly T[], notice: T): T[] {
  const same = notice.key === undefined ? -1 : list.findIndex(({ key }) => key === notice.key);
  return same < 0 ? [...list, notice] : list.with(same, notice);
}

/** At least this long after someone lets go of a notice (ms). */
const AT_LEAST_MS = 2_000;

/** How long a notice stays once it is let go: what was left of `left` when it was held. */
export function remainingAfter(left: number, ran: number): number {
  return Math.max(Math.min(left, AT_LEAST_MS), left - ran);
}
