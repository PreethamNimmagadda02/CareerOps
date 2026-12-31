/** Ends after `ms`, or once the tab is seen again when it is hidden by then. */
export function waitWhileSeen(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(() => {
      if (!document.hidden) resolve();
      else document.addEventListener("visibilitychange", () => resolve(), { once: true });
    }, ms);
  });
}
