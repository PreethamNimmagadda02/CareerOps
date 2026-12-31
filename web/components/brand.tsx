import { useId } from "react";

import { cn } from "@/lib/utils";
import { BRAND } from "../../src/lib/brand";

export { BRAND };

/**
 * The mark, on a 32 grid: a briefcase, for the career, with an arrow cut out of it pointing up,
 * for where it is going. Solid shapes and one cut, so it still reads in a browser tab.
 *
 * The arrow is drawn in the tile's own gradient, on the tile's own scale, so it looks cut through
 * the case. `app/icon.svg` carries the same figures, which a test holds it to.
 */
export const LOGO_CASE = { x: 5.4, y: 11.1, width: 21.2, height: 14.3, rx: 3.4 } as const;
export const LOGO_HANDLE = "M12.1 11.6V9.9A2.3 2.3 0 0 1 14.4 7.6H17.6A2.3 2.3 0 0 1 19.9 9.9V11.6";
export const LOGO_ARROW = "M16 22.2V14.9M12.5 18.2L16 14.7L19.5 18.2";
export const LOGO_STROKES = { handle: 2.4, arrow: 2.4 } as const;

/** The tile: a square whose corners ease into the sides, where a plain rounded corner starts abruptly. */
export const LOGO_TILE =
  "M9 0H23C29.3 0 32 2.7 32 9V23C32 29.3 29.3 32 23 32H9C2.7 32 0 29.3 0 23V9C0 2.7 2.7 0 9 0Z";

/** The tile's colours, top to bottom: lit from above. A logo keeps its colours in both themes. */
export const LOGO_STOPS = ["#25AE9D", "#0F6F66"] as const;

/**
 * The logo mark. Beside the written name it is decoration, so pass `title={null}`; alone it is
 * an image named for the product.
 *
 * `animated` has the arrow rise into the case. For the one place the mark is met for the first
 * time (the sign-in page): everywhere else it is simply there.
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
        <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="32">
          <stop offset="0" stopColor={LOGO_STOPS[0]} />
          <stop offset="1" stopColor={LOGO_STOPS[1]} />
        </linearGradient>
      </defs>
      <path d={LOGO_TILE} fill={`url(#${gradient})`} />
      <rect {...LOGO_CASE} fill="#fff" />
      <path
        d={LOGO_HANDLE}
        fill="none"
        stroke="#fff"
        strokeWidth={LOGO_STROKES.handle}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d={LOGO_ARROW}
        fill="none"
        stroke={`url(#${gradient})`}
        strokeWidth={LOGO_STROKES.arrow}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={animated ? "logo-arrow" : undefined}
      />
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
  nameClassName,
  size = "md",
  subtitle,
  animated,
}: {
  className?: string;
  markClassName?: string;
  nameClassName?: string;
  size?: "sm" | "md" | "lg";
  subtitle?: string;
  animated?: boolean;
}) {
  const text = size === "lg" ? "text-2xl" : size === "sm" ? "text-base" : "text-xl";
  const mark = size === "lg" ? "h-9 w-9" : size === "sm" ? "h-6 w-6" : "h-8 w-8";
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <Logo title={null} animated={animated} className={cn(mark, markClassName)} />
      <div className={cn("leading-tight", nameClassName)}>
        <span className={cn("font-display font-semibold tracking-[-0.022em]", text)}>
          {BRAND.name}
        </span>
        {subtitle && <p className="text-xs text-muted-foreground">{subtitle}</p>}
      </div>
    </div>
  );
}
