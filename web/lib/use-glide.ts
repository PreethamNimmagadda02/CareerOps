"use client";

import * as React from "react";

import { placesIn, playGlides, type Place } from "./glide";
import { holdScroll } from "./keep-place";

/** A change that was to follow at once and didn't: by now the page may have been scrolled. */
const STALE_MS = 500;

/**
 * Lets the `data-glide` elements in `ref` glide to their new places. Call what it returns just
 * before the change that moves them, naming the ones the change is about: the next commit of this
 * component is played back from where everything was.
 */
export function useGlide(ref: React.RefObject<HTMLElement | null>): (...leads: string[]) => void {
  const pending = React.useRef<{
    before: Map<string, Place>;
    at: number;
    leads: string[];
    letGo: () => void;
  } | null>(null);
  React.useLayoutEffect(() => {
    const change = pending.current;
    pending.current = null;
    if (!change) return;
    const isStale = performance.now() - change.at > STALE_MS;
    if (ref.current && !isStale) playGlides(ref.current, change.before, change.leads);
    change.letGo();
  });
  return React.useCallback(
    (...leads) => {
      const root = ref.current;
      if (!root) return;
      const before = placesIn(root);
      pending.current = { before, at: performance.now(), leads, letGo: holdScroll(root) };
    },
    [ref],
  );
}
