"use client";

import * as React from "react";

/**
 * A number that counts to its value: from `from` when it first shows, and from wherever it
 * stands when the value changes, so points just earned are seen being added. Screen readers
 * get the final value once, not every frame, and someone who asked for less motion gets it
 * at once.
 */
export function CountUp({
  value,
  from,
  decimals = 0,
  duration = 800,
  className,
}: {
  value: number;
  /** Where the first count starts. Leave out to show the value straight away. */
  from?: number;
  decimals?: number;
  duration?: number;
  className?: string;
}) {
  const [shown, setShown] = React.useState(from ?? value);
  const shownRef = React.useRef(from ?? value);

  React.useEffect(() => {
    const start = shownRef.current;
    if (start === value) return;
    const set = (next: number) => {
      shownRef.current = next;
      setShown(next);
    };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      set(value);
      return;
    }
    let frame = 0;
    let began: number | null = null;
    const tick = (time: number) => {
      began ??= time;
      const progress = Math.min(1, (time - began) / duration);
      // Quartic ease-out: quick off the mark, settling gently on the figure.
      set(progress < 1 ? start + (value - start) * (1 - Math.pow(1 - progress, 4)) : value);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration]);

  const format = (n: number) =>
    n.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

  return (
    <span className={className}>
      <span aria-hidden="true">{format(shown)}</span>
      <span className="sr-only">{format(value)}</span>
    </span>
  );
}
