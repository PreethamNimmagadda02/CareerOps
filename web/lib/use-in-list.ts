"use client";

import * as React from "react";

import { inListAfter, type ListEvent } from "./live-scores";

/** Whether the pointer, a finger or the keyboard is in the element that `ref` is put on. */
export function useInList(): [ref: React.RefCallback<HTMLElement>, inList: boolean] {
  const [inList, setInList] = React.useState(false);
  const ref = React.useCallback((list: HTMLElement | null) => {
    if (!list) return;
    const heard = (event: ListEvent) => {
      const covered = document.querySelector('[aria-modal="true"]') !== null;
      setInList((before) => inListAfter(before, event, covered));
    };
    const inside = (target: EventTarget | null) => target instanceof Node && list.contains(target);
    const enter = (e: PointerEvent) => heard({ type: "enter", pointer: e.pointerType });
    const leave = (e: PointerEvent) => {
      // A menu that is open stays where it was opened, so its row must too.
      if (list.querySelector('[aria-haspopup][aria-expanded="true"]')) return;
      heard({ type: "leave", pointer: e.pointerType });
    };
    const down = (e: PointerEvent) => heard({ type: "down", inside: inside(e.target) });
    const focus = (e: FocusEvent) =>
      heard({
        type: "focus",
        inside: inside(e.target),
        visible: e.target instanceof Element && e.target.matches(":focus-visible"),
      });
    list.addEventListener("pointerenter", enter);
    list.addEventListener("pointerleave", leave);
    document.addEventListener("pointerdown", down);
    document.addEventListener("focusin", focus);
    return () => {
      list.removeEventListener("pointerenter", enter);
      list.removeEventListener("pointerleave", leave);
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("focusin", focus);
      setInList(false);
    };
  }, []);
  return [ref, inList];
}
