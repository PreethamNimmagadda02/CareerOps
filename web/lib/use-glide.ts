"use client";

import * as React from "react";

import { placesIn, playGlides, type Place } from "./glide";

/**
 * Lets the `data-glide` elements in `ref` glide to their new places. Call what it returns just
 * before the change that moves them, naming the ones the change is about: the next commit of this
 * component is played back from where everything was.
 */
export function useGlide(ref: React.RefObject<Element | null>): (...leads: string[]) => void {
  const pending = React.useRef<{ before: Map<string, Place>; leads: string[] } | null>(null);
  React.useLayoutEffect(() => {
    const change = pending.current;
    pending.current = null;
    if (change && ref.current) playGlides(ref.current, change.before, change.leads);
  });
  return React.useCallback(
    (...leads) => {
      if (ref.current) pending.current = { before: placesIn(ref.current), leads };
    },
    [ref],
  );
}
