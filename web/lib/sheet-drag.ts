/**
 * The rules of pulling a window down on a phone. Places are px from where the window rests, down
 * being positive; speeds are px per ms.
 */

/** How far a finger goes before it means something. */
const SLOP = 10;

/**
 * What a finger that went `dx`, `dy` wants: the window, or the page's own scrolling. `scrolled`:
 * the content under it can still scroll up. `onHead`: it is on the handle or the title.
 */
export function pullOrScroll({
  dx,
  dy,
  onHead,
  scrolled,
}: {
  dx: number;
  dy: number;
  onHead: boolean;
  scrolled: boolean;
}): "pull" | "scroll" | "wait" {
  if (Math.max(Math.abs(dx), Math.abs(dy)) <= SLOP) return "wait";
  if (Math.abs(dx) >= Math.abs(dy)) return "scroll";
  return onHead || (dy > 0 && !scrolled) ? "pull" : "scroll";
}

export interface Sample {
  y: number;
  at: number;
}

/** A finger that moved less long ago than this was still moving when it was lifted. */
const RESTED_MS = 50;

/**
 * How fast the finger went in the last tenth of a second before it was lifted at `liftedAt`, in px
 * per ms. Screens tell of a lifted finger a frame or two after its last move: that is no rest.
 */
export function velocity(samples: readonly Sample[], liftedAt: number): number {
  const last = samples.at(-1);
  if (!last) return 0;
  const end = liftedAt - last.at > RESTED_MS ? liftedAt : last.at;
  const first = samples.find(({ at }) => end - at <= 100);
  return first && end > first.at ? (last.y - first.y) / (end - first.at) : 0;
}

/** Where something let go at `y` with speed `v` would come to rest, as scrolling does on iOS. */
export function restsAt(y: number, v: number): number {
  const slowing = 0.998;
  return y + (v * slowing) / (1 - slowing);
}

/** What a window does when it is let go. A finger that is going back up always keeps it. */
export function release({
  y,
  v,
  height,
}: {
  y: number;
  v: number;
  height: number;
}): "close" | "open" {
  return v > -0.05 && restsAt(y, v) > height / 2 ? "close" : "open";
}

/** How far a window gives when it is pulled `over` its place: less and less. */
export function stretch(over: number, height: number): number {
  return (over * height * 0.55) / (height + 0.55 * over);
}

export interface SpringPath {
  /** Where it is at each step, evenly spaced in time. */
  at: number[];
  /** ms */
  duration: number;
}

const STEP_MS = 1000 / 60;

/**
 * The way of a spring that doesn't bounce, from `from` at `velocity` to `to`. `response` is about
 * the time it seems to take (ms). It ends early at `until`, if it gets there.
 */
export function springPath({
  from,
  to,
  velocity: speed,
  response = 300,
  until,
}: {
  from: number;
  to: number;
  velocity: number;
  response?: number;
  until?: number;
}): SpringPath {
  const pull = (2 * Math.PI) / response;
  const away = from - to;
  const drift = speed + pull * away;
  const at = [from];
  for (let t = STEP_MS; t < 5 * response; t += STEP_MS) {
    const y = to + (away + drift * t) * Math.exp(-pull * t);
    if (until !== undefined && y >= until) {
      at.push(until);
      return { at, duration: (at.length - 1) * STEP_MS };
    }
    if (Math.abs(y - to) < 0.5) break;
    at.push(y);
  }
  at.push(to);
  return { at, duration: (at.length - 1) * STEP_MS };
}
