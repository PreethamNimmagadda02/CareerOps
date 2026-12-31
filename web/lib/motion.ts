/** Whether the person asked their device for less motion. Read when it is needed: it can change. */
export const isCalm = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The page's spring (`--spring` in globals.css), as `Element.animate` wants its easing. */
export const springCurve = (): string =>
  getComputedStyle(document.documentElement).getPropertyValue("--spring").trim() || "ease-out";

/** How far below its own place an element is drawn now (px), while something moves it. */
export function shiftOf(element: Element): number {
  const { transform } = getComputedStyle(element);
  return transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42;
}
