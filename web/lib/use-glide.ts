"use client";

import * as React from "react";

import { placesIn, playGlides, type Place } from "./glide";
import { holdScroll } from "./keep-place";

/**
 * Lets the `data-glide` elements in `ref` glide to their new places. Call what it returns just
 * before the change that moves them, naming the ones the change is about: the next commit of this
 * component is played back from where everything was.
 */
export function useGlide(ref: React.RefObject<HTMLElement | null>): (...leads: string[]) => void {
  const pending = React.useRef<{
    before: Map<string, Place>;
    leads: string[];
    letGo: () => void;
  } | null>(null);
  React.useLayoutEffect(() => {
    const change = pending.current;
    pending.current = null;
    if (!change) return;
    if (ref.current) playGlides(ref.current, change.before, change.leads);
    change.letGo();
  });
  return React.useCallback(
    (...leads) => {
      const root = ref.current;
      if (root) pending.current = { before: placesIn(root), leads, letGo: holdScroll(root) };
    },
    [ref],
  );
}
