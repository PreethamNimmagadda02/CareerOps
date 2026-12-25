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
 * The profile page's section tabs. They wrap from `sm` up, where one row can't hold them all; on
 * a phone they stay in one row that scrolls sideways, with the open tab kept in view.
 */
export function ProfileNav({
  tabs,
  active,
  onSelect,
}: {
  tabs: ReadonlyArray<{ id: string; label: string; icon: React.ReactNode }>;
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
      className="sticky top-14 z-20 -mx-4 flex gap-1 overflow-x-auto border-b border-border bg-card/95 px-4 py-2 shadow-sm backdrop-blur-sm sm:-mx-0 sm:flex-wrap sm:rounded-lg sm:border sm:px-2"
    >
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          onClick={() => onSelect(tab.id)}
          aria-current={active === tab.id ? "true" : undefined}
          className={cn(
            "flex flex-1 shrink-0 justify-center whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium transition-colors sm:flex-none",
            active === tab.id
              ? "bg-primary text-primary-foreground shadow-md"
              : "text-muted-foreground hover:bg-accent hover:text-foreground",
          )}
        >
          <span className="flex items-center gap-1">
            {tab.icon}
            {tab.label}
          </span>
        </button>
      ))}
    </nav>
  );
}
