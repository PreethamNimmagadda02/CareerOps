"use client";

import * as React from "react";
import { flushSync } from "react-dom";

import { isCalm, shiftOf } from "./motion";
import {
  pullOrScroll,
  release,
  springPath,
  stretch,
  velocity,
  type Sample,
  type SpringPath,
} from "./sheet-drag";

/** Where a window is a sheet: the same line as `.window` in globals.css. */
const PHONE = "(max-width: 639.98px)";
/** How long it fades for someone who asked for less motion. */
const CALM_MS = 180;

/** Whether anything from `target` up to `panel` can still scroll up. */
function isScrolled(target: EventTarget | null, panel: HTMLElement): boolean {
  let at = target instanceof Element ? target : null;
  while (at && at !== panel) {
    if (at.scrollTop > 0) return true;
    at = at.parentElement;
  }
  return false;
}

/**
 * Lets a finger pull a window down on a phone, and throw it off the screen. The window follows the
 * finger, can be caught while it moves, and goes on at the finger's speed when it is let go.
 *
 * Returns how long the window takes to leave after a throw (ms), or null when it leaves by itself.
 */
export function useSheetDrag({
  panel: panelRef,
  scrim: scrimRef,
  open,
  onClose,
}: {
  panel: React.RefObject<HTMLElement | null>;
  scrim: React.RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
}): React.RefObject<number | null> {
  const thrown = React.useRef<number | null>(null);
  const latest = React.useRef({ open, onClose });
  React.useLayoutEffect(() => {
    latest.current = { open, onClose };
  });

  React.useLayoutEffect(() => {
    const panel = panelRef.current;
    const scrim = scrimRef.current;
    if (!open || !panel || !scrim) return;
    thrown.current = null;

    let finger: "none" | "waiting" | "pulling" = "none";
    let touched: EventTarget | null = null;
    let start = { x: 0, y: 0, onHead: false, scrolled: false };
    /** Where the window is, and what of it the finger has to make up for. */
    let y = 0;
    let grabbedAt = 0;
    let samples: Sample[] = [];

    const place = (at: number) => {
      y = at;
      panel.style.transition = scrim.style.transition = "none";
      panel.style.transform = `translateY(${at}px)`;
      scrim.style.opacity = String(Math.min(1, Math.max(0, 1 - at / panel.offsetHeight)));
    };
    const settle = () => {
      y = 0;
      for (const part of [panel, scrim]) {
        part.style.transform = part.style.opacity = "";
        // The style above must be in place before transitions count again.
        void part.offsetHeight;
        part.style.transition = "";
      }
    };
    const stop = () => {
      for (const part of [panel, scrim]) for (const run of part.getAnimations()) run.cancel();
    };
    /** Leaves the rest of the way to the page's own styles, from where the window is. */
    const handOver = () => {
      const now = shiftOf(panel);
      stop();
      place(now);
      void panel.offsetHeight;
      for (const part of [panel, scrim]) {
        part.style.transition = part.style.transform = part.style.opacity = "";
      }
    };
    // Opened again before it was out of the page.
    if (panel.style.transform) handOver();
    const play = ({ at, duration }: SpringPath, done: () => void) => {
      const { offsetHeight } = panel;
      scrim.animate(
        { opacity: at.map((to) => Math.min(1, Math.max(0, 1 - to / offsetHeight))) },
        { duration },
      );
      const run = panel.animate({ transform: at.map((to) => `translateY(${to}px)`) }, { duration });
      run.onfinish = done;
    };

    /** `liftedAt` is null when the finger was lost: that never closes the window. */
    const letGo = (liftedAt: number | null) => {
      const wasPulling = finger === "pulling";
      finger = "none";
      if (!wasPulling) return;
      const height = panel.offsetHeight;
      const v = liftedAt === null ? 0 : velocity(samples, liftedAt);
      if (liftedAt !== null && release({ y, v, height }) === "close") {
        // It aims past the edge, so that it doesn't slow down on the way out.
        const path = springPath({ from: y, to: 1.25 * height, velocity: v, until: height });
        const calm = isCalm();
        thrown.current = calm ? CALM_MS : path.duration;
        // At once, not after the way out: the page is free again, and what closes may ask first.
        flushSync(() => latest.current.onClose());
        if (!latest.current.open) {
          if (calm) {
            // It fades where it is.
            panel.style.transition = scrim.style.transition = scrim.style.opacity = "";
            return;
          }
          play(path, () => {});
          place(height);
          return;
        }
        thrown.current = null;
      }
      if (isCalm()) return settle();
      // `place` has written where it is; the animation is drawn over that until it is done.
      play(springPath({ from: y, to: 0, velocity: v }), settle);
    };

    const onStart = (e: TouchEvent) => {
      listenTo(e.target);
      if (e.touches.length > 1) return letGo(null);
      if (!window.matchMedia(PHONE).matches) return;
      const [touch] = e.touches;
      if (!touch) return;
      start = {
        x: touch.clientX,
        y: touch.clientY,
        onHead: e.target instanceof Element && e.target.closest("[data-sheet-head]") !== null,
        scrolled: isScrolled(e.target, panel),
      };
      samples = [{ y: touch.clientY, at: e.timeStamp }];
      finger = "waiting";
      const now = shiftOf(panel);
      if (Math.abs(now) < 1) return;
      // Caught on its way: it stays under the finger from here.
      stop();
      place(now);
      grabbedAt = now;
      finger = "pulling";
    };
    const onMove = (e: TouchEvent) => {
      const [touch] = e.touches;
      if (finger === "none" || !touch) return;
      const hold = () => e.cancelable && e.preventDefault();
      if (finger === "waiting") {
        const dx = touch.clientX - start.x;
        const dy = touch.clientY - start.y;
        const wants = pullOrScroll({ dx, dy, onHead: start.onHead, scrolled: start.scrolled });
        if (wants === "scroll") {
          finger = "none";
          return;
        }
        // Once the page scrolls it can't be stopped, so it is held from the first px.
        if (start.onHead || (dy > 0 && !start.scrolled)) hold();
        if (wants === "wait") return;
        finger = "pulling";
        // From here, so that the first 10 px don't make it jump.
        start = { ...start, y: touch.clientY };
        grabbedAt = 0;
      }
      hold();
      samples = [...samples.slice(-11), { y: touch.clientY, at: e.timeStamp }];
      const at = grabbedAt + touch.clientY - start.y;
      place(at < 0 ? -stretch(-at, panel.offsetHeight) : at);
    };
    const onEnd = (e: TouchEvent) => letGo(e.timeStamp);
    const onLost = () => letGo(null);

    /** What the finger touched can leave the page under it. Then only that still hears of it. */
    const onTouched = (e: TouchEvent) => {
      if (panel.contains(e.currentTarget as Node)) return;
      if (e.type === "touchmove") onMove(e);
      else if (e.type === "touchend") onEnd(e);
      else onLost();
    };
    const listenTo = (next: EventTarget | null) => {
      for (const type of ["touchmove", "touchend", "touchcancel"]) {
        touched?.removeEventListener(type, onTouched as EventListener);
        next?.addEventListener(type, onTouched as EventListener, { passive: false });
      }
      touched = next;
    };

    panel.addEventListener("touchstart", onStart, { passive: true });
    panel.addEventListener("touchmove", onMove, { passive: false });
    panel.addEventListener("touchend", onEnd);
    panel.addEventListener("touchcancel", onLost);
    window.addEventListener("resize", onLost);
    return () => {
      listenTo(null);
      panel.removeEventListener("touchstart", onStart);
      panel.removeEventListener("touchmove", onMove);
      panel.removeEventListener("touchend", onEnd);
      panel.removeEventListener("touchcancel", onLost);
      window.removeEventListener("resize", onLost);
      // Closed by a button while it was still springing back.
      if (thrown.current === null && panel.style.transform) handOver();
    };
  }, [open, panelRef, scrimRef]);

  return thrown;
}
