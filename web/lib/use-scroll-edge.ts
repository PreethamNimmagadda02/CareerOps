"use client";

import * as React from "react";

/**
 * Whether something has scrolled under a sticky bar, so the bar shows its edge only then: at
 * rest it is part of the page, and it frosts over once content is beneath it.
 *
 * With no `ref` it answers for a bar at the top of the window: true once the page has moved.
 * With a `ref` it answers for a bar that sticks below the header: true once the bar has
 * reached `top`, the place where it sticks.
 */
export function useScrollEdge(ref?: React.RefObject<HTMLElement | null>, top = 0): boolean {
  const [edge, setEdge] = React.useState(false);

  React.useEffect(() => {
    let frame = 0;
    const read = () => {
      frame = 0;
      const bar = ref?.current;
      // Half a pixel of slack: a sticky bar's place is not always a whole number.
      setEdge(bar ? bar.getBoundingClientRect().top <= top + 0.5 && window.scrollY > 0 : window.scrollY > 1);
    };
    // Once a frame at most, however often the page reports a scroll.
    const onScroll = () => {
      if (frame === 0) frame = requestAnimationFrame(read);
    };
    read();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [ref, top]);

  return edge;
}
