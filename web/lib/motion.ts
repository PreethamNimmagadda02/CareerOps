/** Whether the person asked their device for less motion. Read when it is needed: it can change. */
export const isCalm = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The page's spring (`--spring` in globals.css), as `Element.animate` wants its easing. */
export const springCurve = (): string =>
  getComputedStyle(document.documentElement).getPropertyValue("--spring").trim() || "ease-out";
