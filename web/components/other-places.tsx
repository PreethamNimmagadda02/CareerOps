"use client";

import * as React from "react";
import { ArrowUpRight } from "lucide-react";

import type { OtherPlace } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Shown before "Show all": two lines or so on a phone. */
const FIRST = 8;

/** "+3 more places", beside a job's own location. */
export function morePlacesLabel(count: number): string {
  return `+${count.toLocaleString("en-US")} more ${count === 1 ? "place" : "places"}`;
}

/**
 * The other places the same job is open in, each opening that place's own posting. The scan keeps
 * one card per job, so this is where its copies went.
 */
export function OtherPlaces({ places }: { places: OtherPlace[] }) {
  const [all, setAll] = React.useState(false);
  const firstExtra = React.useRef<HTMLAnchorElement>(null);
  const headingId = React.useId();
  // The button that was pressed goes away, so the first place it revealed takes the focus.
  React.useEffect(() => {
    if (all) firstExtra.current?.focus();
  }, [all]);
  if (places.length === 0) return null;

  const shown = all ? places : places.slice(0, FIRST);
  const hidden = places.length - shown.length;
  return (
    <section aria-labelledby={headingId} className="mt-5">
      <h3 id={headingId} className="text-xs font-medium text-muted-foreground">
        The same job is also open in {places.length.toLocaleString("en-US")}{" "}
        {places.length === 1 ? "place" : "places"}
      </h3>
      <ul className={cn("mt-2 flex flex-wrap gap-1.5", all && "max-h-96 overflow-y-auto pb-1")}>
        {shown.map(({ url, place }, i) => (
          <li key={url} className="max-w-full">
            <a
              ref={i === FIRST ? firstExtra : undefined}
              href={url}
              target="_blank"
              rel="noreferrer"
              title={place}
              className="group inline-flex h-8 max-w-full items-center gap-1 rounded-full bg-foreground/[0.06] px-3 text-[0.8125rem] transition-[background-color,transform] duration-150 ease-out hover:bg-foreground/[0.1] active:scale-[0.97]"
            >
              <span dir="auto" className="truncate">
                {place}
              </span>
              <ArrowUpRight
                aria-hidden="true"
                className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-colors duration-150 group-hover:text-foreground"
              />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          </li>
        ))}
        {hidden > 0 && (
          <li>
            <button
              type="button"
              onClick={() => setAll(true)}
              className="inline-flex h-8 items-center rounded-full px-3 text-[0.8125rem] font-medium text-primary transition-[background-color,transform] duration-150 ease-out hover:bg-primary/10 active:scale-[0.97]"
            >
              Show all {places.length.toLocaleString("en-US")}
            </button>
          </li>
        )}
      </ul>
    </section>
  );
}
