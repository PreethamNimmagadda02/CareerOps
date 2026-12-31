"use client";

import * as React from "react";

import { isCalm } from "@/lib/motion";

interface Count {
  /** Where the first count starts. Leave out to show the value straight away. */
  from?: number;
  /** ms */
  duration?: number;
  /** ms before it starts. */
  delay?: number;
}

/**
 * `value`, counted up to: from `from` at first, and from wherever it stands when the value
 * changes. Someone who asked for less motion gets it at once.
 */
export function useCountUp(value: number, { from, duration = 800, delay = 0 }: Count = {}): number {
  const [shown, setShown] = React.useState(from ?? value);
  const shownRef = React.useRef(from ?? value);

  React.useEffect(() => {
    const start = shownRef.current;
    if (start === value) return;
    const set = (next: number) => {
      shownRef.current = next;
      setShown(next);
    };
    if (isCalm()) {
      set(value);
      return;
    }
    let frame = 0;
    let began: number | null = null;
    const tick = (time: number) => {
      began ??= time + delay;
      const progress = Math.min(1, Math.max(0, time - began) / duration);
      // Quartic ease-out: quick off the mark, settling gently on the figure.
      set(progress < 1 ? start + (value - start) * (1 - Math.pow(1 - progress, 4)) : value);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, duration, delay]);

  return shown;
}

/**
 * A number that counts to its value, so points just earned are seen being added. Screen readers
 * get the final value once, not every frame.
 */
export function CountUp({
  value,
  decimals = 0,
  className,
  ...count
}: Count & { value: number; decimals?: number; className?: string }) {
  const shown = useCountUp(value, count);
  const format = (n: number) =>
    n.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

  return (
    <span className={className}>
      <span aria-hidden="true">{format(shown)}</span>
      <span className="sr-only">{format(value)}</span>
    </span>
  );
}
