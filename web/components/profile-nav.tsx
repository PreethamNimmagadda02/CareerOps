"use client";

import * as React from "react";

import { useScrollEdge } from "../lib/use-scroll-edge";
import { cn } from "@/lib/utils";

/** Where the bar sticks: just under the header, in pixels (`top-[3.75rem]`). */
const STICKS_AT = 60;

/**
 * Scrolls `bar` sideways so `tab` sits in its middle, or as near as the ends allow. Only the bar
 * moves: `scrollIntoView` could move the page too. `bar` must be positioned, as `offsetLeft`
 * counts from the nearest positioned element.
 */
export function showTab(bar: HTMLElement, tab: HTMLElement, behavior: ScrollBehavior): void {
  bar.scrollTo({ left: tab.offsetLeft - (bar.clientWidth - tab.offsetWidth) / 2, behavior });
}

/**
 * The profile page's section tabs: a quiet row of names under the header, the open one a filled
 * capsule. They wrap from `sm` up, where one row can't hold them all; on a phone they stay in
 * one row that scrolls sideways, with the open tab kept in view. The row is part of the page
 * until it sticks under the header; from there it floats over what scrolls beneath it, as a
 * frosted bar of its own.
 */
export function ProfileNav({
  tabs,
  active,
  onSelect,
}: {
  /** `icon` is accepted for callers that have one, and not drawn: the row is names only. */
  tabs: ReadonlyArray<{ id: string; label: string; icon?: React.ReactNode }>;
  /** The open section's id. */
  active: string;
  onSelect: (id: string) => void;
}) {
  const barRef = React.useRef<HTMLElement>(null);
  const shown = React.useRef(false);
  const stuck = useScrollEdge(barRef, STICKS_AT);

  React.useEffect(() => {
    const bar = barRef.current;
    const tab = bar?.querySelector<HTMLElement>('[aria-current="true"]');
    // A link can open the page on any tab, so the bar starts there and only slides afterwards.
    if (bar && tab) showTab(bar, tab, shown.current ? "smooth" : "auto");
    shown.current = true;
  }, [active]);

  return (
    <nav
      aria-label="Profile sections"
      ref={barRef}
      data-edge={stuck}
      // -mx-1.5 undoes the bar's own padding, so at rest the first tab lines up with the page.
      className="float-bar sticky top-[3.75rem] z-20 -mx-1.5 flex gap-1 overflow-x-auto rounded-[1.375rem] p-1.5 [scrollbar-width:none] sm:flex-wrap [&::-webkit-scrollbar]:hidden"
    >
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          onClick={() => onSelect(tab.id)}
          aria-current={active === tab.id ? "true" : undefined}
          className={cn(
            // A finger needs 44px to land on: the capsule's reach is taller than it looks.
            "relative flex h-9 shrink-0 items-center whitespace-nowrap rounded-full px-3.5 text-[0.8125rem] font-medium transition-[background-color,color,transform] duration-150 ease-out before:absolute before:-inset-y-1 before:inset-x-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97]",
            // The open tab is filled, as the header marks the open page.
            active === tab.id
              ? "bg-foreground text-background"
              : "text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground",
          )}
        >
          {tab.label}
        </button>
      ))}
    </nav>
  );
}
