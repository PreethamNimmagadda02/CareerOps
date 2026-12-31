/**
 * Keeps `element` where it is on the screen while something above it goes: call what this returns
 * once the page has changed. It scrolls by what the element moved, as far as the page can.
 */
export function keepPlace(element: Element): () => void {
  const { top } = element.getBoundingClientRect();
  const page = document.documentElement;
  // Chrome does the same by itself, and would do it a second time.
  page.style.overflowAnchor = "none";
  return () => {
    window.scrollBy({ top: element.getBoundingClientRect().top - top, behavior: "instant" });
    requestAnimationFrame(() => requestAnimationFrame(() => (page.style.overflowAnchor = "")));
  };
}
