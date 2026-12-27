import { useId, type CSSProperties } from "react";

import { cn } from "@/lib/utils";
import { BRAND } from "../../src/lib/brand";

export { BRAND };

/**
 * The mark, on a 32 grid: three points on one rising line, each larger than the last. A sightline
 * is what you get when things line up: where you stand, what you can take, and the role itself,
 * growing as it comes into view. The line is never drawn; the alignment says it.
 *
 * The radii grow by about one and a half each step and so do the gaps between the edges, as they
 * would for equal things seen down a line. `app/icon.svg` carries the same figures, which a test
 * holds it to.
 */
export const LOGO_POINTS = [
  { cx: 7.67, cy: 24.33, r: 2.1 },
  { cx: 13.26, cy: 18.74, r: 3.2 },
  { cx: 21.53, cy: 10.47, r: 4.9 },
] as const;

/** The tile: a square whose corners ease into the sides, where a plain rounded corner starts abruptly. */
export const LOGO_TILE =
  "M9 0H23C29.3 0 32 2.7 32 9V23C32 29.3 29.3 32 23 32H9C2.7 32 0 29.3 0 23V9C0 2.7 2.7 0 9 0Z";

/** The tile's colours, top to bottom: lit from above. A logo keeps its colours in both themes. */
export const LOGO_STOPS = ["#25AE9D", "#0F6F66"] as const;

/**
 * The logo mark. Beside the written name it is decoration, so pass `title={null}`; alone it is
 * an image named for the product.
 *
 * `animated` brings the points in one after another along their line. For the one place the mark
 * is met for the first time (the sign-in page): everywhere else it is simply there.
 */
export function Logo({
  className,
  title = BRAND.name,
  animated = false,
}: {
  className?: string;
  title?: string | null;
  animated?: boolean;
}) {
  // Several marks can share a page; each needs its own gradient, or hiding one would blank the rest.
  const gradient = `logo-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <svg
      viewBox="0 0 32 32"
      {...(title ? { role: "img", "aria-label": title } : { "aria-hidden": true })}
      className={cn("h-8 w-8 shrink-0", className)}
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={LOGO_STOPS[0]} />
          <stop offset="1" stopColor={LOGO_STOPS[1]} />
        </linearGradient>
      </defs>
      <path d={LOGO_TILE} fill={`url(#${gradient})`} />
      {LOGO_POINTS.map((point, i) => (
        <circle
          key={point.r}
          cx={point.cx}
          cy={point.cy}
          r={point.r}
          fill="#fff"
          className={animated ? "logo-point" : undefined}
          style={animated ? ({ "--i": i } as CSSProperties) : undefined}
        />
      ))}
    </svg>
  );
}

/**
 * The mark beside the name, set in the display face in one colour, with an optional line under
 * it. The name is read from the text, so the mark here is decoration.
 */
export function Wordmark({
  className,
  markClassName,
  size = "md",
  subtitle,
  animated,
}: {
  className?: string;
  markClassName?: string;
  size?: "sm" | "md" | "lg";
  subtitle?: string;
  animated?: boolean;
}) {
  const text = size === "lg" ? "text-2xl" : size === "sm" ? "text-base" : "text-xl";
  const mark = size === "lg" ? "h-9 w-9" : size === "sm" ? "h-6 w-6" : "h-8 w-8";
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <Logo title={null} animated={animated} className={cn(mark, markClassName)} />
      <div className="leading-tight">
        <span className={cn("font-display font-semibold tracking-[-0.022em]", text)}>
          {BRAND.name}
        </span>
        {subtitle && <p className="text-xs text-muted-foreground">{subtitle}</p>}
      </div>
    </div>
  );
}
