import { isCalm, springCurve } from "./motion";

/** Where something is on the screen, in px from the top of the window. */
export interface Place {
  top: number;
  height: number;
}

/** How one element gets to its new place: moved by `from` at first, and by `to` at the end. */
export interface Glide {
  key: string;
  from: number;
  to: number;
  /** It wasn't there before: it fades in at its place. */
  fade: boolean;
}

/**
 * What has to move when the elements at `before` are at `after` now. Only what can be seen in
 * `view` moves, and nothing crosses more than the screen: what comes from far away starts just
 * past the edge, and what goes far away ends there. (Its real place is out of sight.)
 */
export function glides(
  before: ReadonlyMap<string, Place>,
  after: ReadonlyMap<string, Place>,
  view: { top: number; bottom: number },
): Glide[] {
  const seen = ({ top, height }: Place) => top < view.bottom && top + height > view.top;
  const nearest = ({ top, height }: Place) =>
    Math.min(Math.max(top, view.top - height), view.bottom);
  const moves: Glide[] = [];
  for (const [key, now] of after) {
    const was = before.get(key);
    if (!was) {
      if (seen(now)) moves.push({ key, from: 0, to: 0, fade: true });
    } else if (Math.abs(was.top - now.top) >= 1 && (seen(was) || seen(now))) {
      moves.push({ key, from: nearest(was) - now.top, to: nearest(now) - now.top, fade: false });
    }
  }
  return moves;
}

export const GLIDE_MS = 400;
const FADE_MS = 200;
/** The name of our animations, so that no other is stopped with them. */
const NAME = "glide";

const parts = (root: Element) => root.querySelectorAll<HTMLElement>("[data-glide]");

/** Where each `data-glide` element in `root` is now, also in the middle of a glide. */
export function placesIn(root: Element): Map<string, Place> {
  const places = new Map<string, Place>();
  for (const part of parts(root)) {
    const { top, height } = part.getBoundingClientRect();
    places.set(part.dataset.glide ?? "", { top, height });
  }
  return places;
}

/**
 * Plays the way from `before` to where things are now. `leads` are drawn above the others. Someone
 * who asked for less motion sees those fade in at their new place, and nothing move.
 */
export function playGlides(
  root: Element,
  before: ReadonlyMap<string, Place>,
  leads: readonly string[],
): void {
  if (typeof root.animate !== "function") return;
  // Asked of all at once: one by one takes longer than everything else here.
  for (const run of root.getAnimations({ subtree: true })) if (run.id === NAME) run.cancel();
  const byKey = new Map<string, HTMLElement>();
  for (const part of parts(root)) {
    byKey.set(part.dataset.glide ?? "", part);
    if (part.dataset.lead !== undefined) delete part.dataset.lead;
  }
  const calm = isCalm();
  const easing = springCurve();
  const view = { top: 0, bottom: window.innerHeight };
  for (const { key, from, to, fade } of glides(before, placesIn(root), view)) {
    const part = byKey.get(key);
    const lead = leads.includes(key);
    if (!part || (calm && !fade && !lead)) continue;
    if (fade || calm) {
      part.animate({ opacity: [0, 1] }, { id: NAME, duration: FADE_MS, easing: "ease-out" });
      continue;
    }
    const glide = part.animate(
      { transform: [`translateY(${from}px)`, `translateY(${to}px)`] },
      { id: NAME, duration: GLIDE_MS, easing },
    );
    if (!lead) continue;
    part.dataset.lead = "";
    glide.onfinish = () => delete part.dataset.lead;
  }
}
