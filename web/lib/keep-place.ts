/**
 * Browsers scroll along when what they hold on to changes place, and they hold on to the button
 * that has the focus. This keeps them from doing that for what is in `element`. Call it before the
 * change: React gives the focus back to a moved button before any effect runs. Call what it returns
 * after the change; the browser is free again once that is drawn.
 */
export function holdScroll(element: HTMLElement): () => void {
  element.style.overflowAnchor = "none";
  return () => {
    requestAnimationFrame(() => requestAnimationFrame(() => (element.style.overflowAnchor = "")));
  };
}

/**
 * Keeps `element` where it is on the screen while something above it goes: call what this returns
 * once the page has changed. It scrolls by what the element moved, as far as the page can.
 */
export function keepPlace(element: Element): () => void {
  const { top } = element.getBoundingClientRect();
  // The browser does the same by itself, and would do it a second time.
  const letGo = holdScroll(document.documentElement);
  return () => {
    letGo();
    window.scrollBy({ top: element.getBoundingClientRect().top - top, behavior: "instant" });
  };
}
