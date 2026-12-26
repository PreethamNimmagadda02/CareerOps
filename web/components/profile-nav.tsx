"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * Scrolls `bar` sideways so `tab` sits in its middle, or as near as the ends allow. Only the bar
 * moves: `scrollIntoView` could move the page too. `bar` must be positioned, as `offsetLeft`
 * counts from the nearest positioned element.
 */
export function showTab(bar: HTMLElement, tab: HTMLElement, behavior: ScrollBehavior): void {
  bar.scrollTo({ left: tab.offsetLeft - (bar.clientWidth - tab.offsetWidth) / 2, behavior });
}

/**
 * The profile page's section tabs: a quiet row of names under the header, the open one
 * underlined. They wrap from `sm` up, where one row can't hold them all; on a phone they stay in
 * one row that scrolls sideways, with the open tab kept in view.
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
      className="sticky top-14 z-20 -mx-4 flex overflow-x-auto border-b border-border/70 bg-background/85 px-1.5 backdrop-blur-md [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0 [&::-webkit-scrollbar]:hidden"
    >
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          onClick={() => onSelect(tab.id)}
          aria-current={active === tab.id ? "true" : undefined}
          className={cn(
            "relative flex h-11 shrink-0 items-center whitespace-nowrap rounded-lg px-2.5 text-[0.8125rem] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            // The open tab is underlined on the row's own edge, as the header marks the page.
            "after:absolute after:inset-x-2.5 after:bottom-0 after:h-[2px] after:origin-left after:rounded-full after:bg-primary after:transition-transform after:duration-300 after:ease-out",
            active === tab.id
              ? "text-foreground after:scale-x-100"
              : "text-muted-foreground after:scale-x-0 hover:text-foreground",
          )}
        >
          {tab.label}
        </button>
      ))}
    </nav>
  );
}
