import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { waitWhileSeen } from "../web/lib/wait-while-seen.ts";

/** The browser's page, as far as whether it is seen goes. */
class Page extends EventTarget {
  hidden = false;
  turn(hidden: boolean) {
    this.hidden = hidden;
    this.dispatchEvent(new Event("visibilitychange"));
  }
}
let page: Page;

beforeEach(() => {
  vi.useFakeTimers();
  page = new Page();
  vi.stubGlobal("document", page);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const start = () => {
  const over = vi.fn();
  void waitWhileSeen(2000).then(over);
  return over;
};

it("is over after the time given", async () => {
  const over = start();
  await vi.advanceTimersByTimeAsync(1999);
  expect(over).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(over).toHaveBeenCalled();
});

it("waits on while the tab is hidden, and is over at once when it is seen again", async () => {
  const over = start();
  page.turn(true);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(over).not.toHaveBeenCalled();
  page.turn(false);
  await vi.advanceTimersByTimeAsync(0);
  expect(over).toHaveBeenCalledTimes(1);
});

it("doesn't end early when the tab was hidden for a moment", async () => {
  const over = start();
  page.turn(true);
  page.turn(false);
  await vi.advanceTimersByTimeAsync(1000);
  expect(over).not.toHaveBeenCalled();
});
